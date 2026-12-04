import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FORMATO_PORTATORE,
  PORTATORI,
  indirizzoAccessoPerVendere,
  indirizzoVendi,
  nomeDelPortatore,
  portatoreValido,
} from '@/lib/portatori';
import { safeInternalPath } from '@/lib/safe-redirect';

/**
 * 4/12/2026 — IL PORTATORE: CHI HA MANDATO UN NEGOZIO A ISCRIVERSI.
 *
 * Associazioni e fornitori scrivono ai soci `/entra?da=<portatore>`. Qui si prova il lato che
 * non deve mai sbagliare:
 *  · uno slug scritto male non arriva mai al database (e non fa fallire l'iscrizione);
 *  · uno slug scritto bene si salva, ma solo la prima volta;
 *  · se la colonna non c'è ancora (migrazione 999zp non applicata) ci si iscrive lo stesso;
 *  · il nome leggibile esce solo per chi sta nell'elenco fisso;
 *  · il formato del codice e quello del vincolo del database sono lo stesso.
 */

const stato = vi.hoisted(() => ({
  profilo: { role: 'buyer', approval_status: 'pending', portatore: null } as Record<string, unknown>,
  /** Ogni UPDATE: i valori scritti e i filtri messi dopo. */
  scritture: [] as Array<{ valori: Record<string, unknown>; filtri: Array<[string, unknown[]]> }>,
  /** 'assente' = la colonna non esiste (PGRST204); 'lancia' = la chiamata va in eccezione. */
  portatore: 'ok' as 'ok' | 'assente' | 'lancia',
}));

vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit: (_o: unknown, gestore: (ctx: Record<string, unknown>) => unknown) =>
    (req: Request) => gestore({ user: { id: 'utente-1', email: 'forno@esempio.it' }, profile: {}, req, params: {} }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: async () => 'scritto' }));
vi.mock('@/lib/agenzia/nuovo-cliente-n8n', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  inviaNuovaAttivitaAlFlusso: async () => undefined,
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => {
      let valori: Record<string, unknown> | null = null;
      const filtri: Array<[string, unknown[]]> = [];
      const c: Record<string, unknown> = {};
      const filtro = (nome: string) => (...a: unknown[]) => { if (valori) filtri.push([nome, a]); return c; };
      c.select = () => c;
      c.eq = filtro('eq');
      c.in = filtro('in');
      c.or = filtro('or');
      c.is = filtro('is');
      c.insert = async () => ({ error: null });
      c.maybeSingle = async () => ({ data: stato.profilo, error: null });
      c.update = (v: Record<string, unknown>) => { valori = v; stato.scritture.push({ valori: v, filtri }); return c; };
      (c as { then: unknown }).then = (ok: (v: unknown) => void, no: (e: unknown) => void) => {
        if (!valori) return ok({ data: null, error: null });
        // Qualunque scrittura che nomina `portatore` cade, anche dentro la richiesta: come col database vero.
        if ('portatore' in valori) {
          if (stato.portatore === 'lancia') return no(new Error('rete caduta'));
          if (stato.portatore === 'assente') {
            return ok({ data: null, error: { code: 'PGRST204', message: "Could not find the 'portatore' column of 'profiles' in the schema cache" } });
          }
          // Come Postgres: `.is('portatore', null)` scrive solo se la colonna è ancora vuota.
          const soloSeVuoto = filtri.some(([n, a]) => n === 'is' && a[0] === 'portatore' && a[1] === null);
          if (!soloSeVuoto || stato.profilo.portatore == null) stato.profilo.portatore = valori.portatore;
        }
        return ok({ data: [{ id: 'utente-1' }], error: null });
      };
      return c;
    },
  }),
}));

const { POST } = await import('@/app/api/seller/apply/route');

const modulo = {
  businessType: 'bar',
  contactPhone: '3331234567',
  businessVatNumber: '01234567897',
  storeName: 'Bar Roma',
  storeAddress: 'Via Roma 1, Piacenza',
  storeLat: 45.05,
  storeLng: 9.69,
  acceptTos: true,
  acceptPrivacy: true,
  acceptAccuracy: true,
};

const invia = (corpo: unknown) =>
  (POST as unknown as (r: Request) => Promise<Response>)(
    new Request('http://localhost/api/seller/apply', { method: 'POST', body: JSON.stringify(corpo) }),
  );

const scrittureDelPortatore = () => stato.scritture.filter((s) => 'portatore' in s.valori);

beforeEach(() => {
  stato.profilo = { role: 'buyer', approval_status: 'pending', portatore: null };
  stato.scritture = [];
  stato.portatore = 'ok';
});

describe('lo slug: formato e pulizia', () => {
  it.each([
    ['con spazi dentro', 'vita in centro'],
    ['con una barra', 'a/b'],
    ['che risale le cartelle', '../etc/passwd'],
    ['con un apice', "x'; drop table profiles;--"],
    ['con un trattino basso', 'vita_in_centro'],
    ['che comincia col trattino', '-vita'],
    ['lungo 41 caratteri', 'a'.repeat(41)],
    ['con un accento', 'caffè'],
    ['vuoto', ''],
    ['di soli spazi', '   '],
  ])('%s non è un portatore', (_nome, slug) => {
    expect(portatoreValido(slug)).toBeNull();
  });

  it.each([null, undefined, 42, true, {}, ['x'], ['vita-in-centro']])('un valore che non è testo (%j) non è un portatore', (v) => {
    expect(portatoreValido(v)).toBeNull();
  });

  it('uno slug lungo esattamente 40 caratteri è valido, 41 no', () => {
    expect(portatoreValido('a'.repeat(40))).toBe('a'.repeat(40));
    expect(portatoreValido('a'.repeat(41))).toBeNull();
  });

  it('maiuscole e spazi ai bordi si sistemano, il resto resta com\'è', () => {
    expect(portatoreValido('  Vita-In-Centro ')).toBe('vita-in-centro');
    expect(portatoreValido('agente-7')).toBe('agente-7');
  });

  it('il nome leggibile esce solo per gli slug dell\'elenco, non per quelli sconosciuti', () => {
    const [slugNoto] = Object.keys(PORTATORI);
    expect(nomeDelPortatore(slugNoto)).toBe(PORTATORI[slugNoto]);
    expect(nomeDelPortatore('sconosciuto-ma-valido')).toBeNull();
    // Hanno il formato di uno slug ma non sono nell'elenco: non devono pescare dal prototipo dell'oggetto.
    expect(nomeDelPortatore('constructor')).toBeNull();
    expect(nomeDelPortatore('tostring')).toBeNull();
    expect(nomeDelPortatore('hasownproperty')).toBeNull();
  });

  it('l\'elenco fisso ha solo slug validi e nessun nome di associazione o negozio reale', () => {
    for (const [slug, nome] of Object.entries(PORTATORI)) {
      expect(portatoreValido(slug), slug).toBe(slug);
      expect(nome.length).toBeGreaterThan(3);
      expect(slug, 'le voci vere le aggiunge Nicola quando firmano').toMatch(/^esempio-/);
    }
  });
});

describe('il database e il codice dicono lo stesso formato', () => {
  it('il vincolo della migrazione ha la stessa espressione di FORMATO_PORTATORE', () => {
    const cartella = join(process.cwd(), 'migrations');
    const file = readdirSync(cartella).filter((f) => f.endsWith('.sql') && /portatore/i.test(readFileSync(join(cartella, f), 'utf8')) && /ADD COLUMN[^;]*portatore/i.test(readFileSync(join(cartella, f), 'utf8')));
    expect(file, 'nessuna migrazione aggiunge la colonna portatore').toHaveLength(1);
    const sql = readFileSync(join(cartella, file[0]), 'utf8');
    const espressione = /portatore ~ '([^']+)'/.exec(sql)?.[1];
    expect(espressione, 'il CHECK sul formato non c\'è').toBeDefined();
    expect(espressione).toBe(FORMATO_PORTATORE.source);
    // E non tocca il database da solo: niente cancellazioni.
    expect(sql).not.toMatch(/\bDROP\s+(TABLE|COLUMN)\b|\bDELETE\s+FROM\b|\bTRUNCATE\b/i);
  });
});

describe('/api/seller/apply salva il portatore, ma mai a costo dell\'iscrizione', () => {
  it('uno slug scritto bene si salva, in un aggiornamento a parte', async () => {
    const r = await invia({ ...modulo, portatore: 'vita-in-centro' });
    expect(r.status).toBe(200);
    expect(scrittureDelPortatore()).toHaveLength(1);
    expect(scrittureDelPortatore()[0].valori).toEqual({ portatore: 'vita-in-centro' });
    expect(stato.profilo.portatore).toBe('vita-in-centro');
    // La richiesta vera non porta il portatore dentro: se la colonna manca, non deve cadere con lui.
    const richiesta = stato.scritture.find((s) => s.valori.role === 'seller');
    expect(richiesta, 'la richiesta di negozio non è stata scritta').toBeDefined();
    expect('portatore' in richiesta!.valori).toBe(false);
  });

  it.each(['vita in centro', '../x', "a'b", 'A'.repeat(41), '', 123, ['x'], { da: 'x' }])(
    'uno slug non valido (%j) non viene salvato e l\'iscrizione va a buon fine',
    async (cattivo) => {
      const r = await invia({ ...modulo, portatore: cattivo });
      expect(r.status).toBe(200);
      expect(scrittureDelPortatore()).toHaveLength(0);
      expect(stato.profilo.portatore).toBeNull();
      expect(stato.scritture.some((s) => s.valori.role === 'seller')).toBe(true);
    },
  );

  it('senza portatore non scrive niente in più', async () => {
    expect((await invia(modulo)).status).toBe(200);
    expect(scrittureDelPortatore()).toHaveLength(0);
  });

  it('si scrive solo la prima volta: un portatore già presente non si sovrascrive', async () => {
    stato.profilo.portatore = 'primo-portatore';
    const r = await invia({ ...modulo, portatore: 'secondo-portatore' });
    expect(r.status).toBe(200);
    expect(stato.profilo.portatore).toBe('primo-portatore');
    const filtri = scrittureDelPortatore()[0].filtri;
    expect(filtri.some(([n, a]) => n === 'is' && a[0] === 'portatore' && a[1] === null)).toBe(true);
  });

  it('prima della migrazione (colonna assente) ci si iscrive lo stesso', async () => {
    stato.portatore = 'assente';
    const r = await invia({ ...modulo, portatore: 'vita-in-centro' });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(stato.scritture.some((s) => s.valori.role === 'seller' && s.valori.approval_status === 'pending')).toBe(true);
  });

  it('se anche la chiamata va in eccezione, ci si iscrive lo stesso', async () => {
    stato.portatore = 'lancia';
    const r = await invia({ ...modulo, portatore: 'vita-in-centro' });
    expect(r.status).toBe(200);
    expect(stato.scritture.some((s) => s.valori.role === 'seller')).toBe(true);
  });
});

describe('gli indirizzi che portano il portatore', () => {
  it('il bottone verso «Vendi» porta lo slug valido, anche se sconosciuto; senza, resta /sell', () => {
    expect(indirizzoVendi('sconosciuto-ma-valido')).toBe('/sell?da=sconosciuto-ma-valido');
    expect(indirizzoVendi('storto!!')).toBe('/sell');
    expect(indirizzoVendi(null)).toBe('/sell');
  });

  it('dopo l\'accesso si torna a /sell CON la query: returnTo passa da safeInternalPath senza perdere il portatore', () => {
    for (const pagina of ['sign-in', 'sign-up'] as const) {
      const href = indirizzoAccessoPerVendere('vita-in-centro', pagina);
      expect(href.startsWith(`/${pagina}?`)).toBe(true);
      const ritorno = new URL(href, 'https://esempio.test').searchParams.get('returnTo');
      expect(safeInternalPath(ritorno, '/')).toBe('/sell?da=vita-in-centro');
    }
  });

  it('senza portatore l\'accesso riporta a /sell come prima', () => {
    const ritorno = new URL(indirizzoAccessoPerVendere(null), 'https://esempio.test').searchParams.get('returnTo');
    expect(safeInternalPath(ritorno, '/')).toBe('/sell');
  });
});
