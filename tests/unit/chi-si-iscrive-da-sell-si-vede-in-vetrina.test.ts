import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 4/12/2026 — CHI SI ISCRIVE DA /sell E VIENE APPROVATO SI VEDE SUL MARKETPLACE.
 *
 * La vetrina (`negozio_in_vetrina`, migrazione 999zm) mostra un negozio approvato solo se ha `su_mycity` vero,
 * `visibile_senza_abbonamento` vero o un abbonamento in corso. /api/seller/apply non scriveva niente di questo, e
 * nemmeno l'approvazione: il negozio approvato restava nascosto e in cruscotto leggeva «Scegli un abbonamento».
 * MyCity è gratis (lib/agenzia/solo-mycity.ts): chi chiede di vendere da /sell ha scelto MyCity.
 *
 * Qui si prova che:
 *  · con `su_mycity` vuoto si scrive SOLO `{ su_mycity: true }`, con o senza abbonamento: basta alla vetrina;
 *  · mai `visibile_senza_abbonamento`, che aprirebbe scheda, rapporto e pagella a pagamento già in attesa
 *    (collaudo del 4/12), e niente lettura degli abbonamenti, che non serve più;
 *  · un sì o un no già scritti non si toccano mai, e nemmeno quando la scelta non si riesce a leggere;
 *  · niente di tutto questo fa fallire l'iscrizione, e non si scrive niente se la richiesta non è entrata;
 *  · senza la colonna della 999zm non si scrive niente, e il log lo dice.
 */

type Filtro = [string, unknown[]];

const stato = vi.hoisted(() => ({
  profilo: {} as Record<string, unknown>,
  abbonamenti: [] as Array<Record<string, unknown>>,
  /** Ogni UPDATE, con la tabella, i valori e i filtri. */
  scritture: [] as Array<{ tabella: string; valori: Record<string, unknown>; filtri: Filtro[] }>,
  /** Le tabelle toccate, in ordine. */
  tabelle: [] as string[],
  /** 'assente' = la migrazione 999zm non è applicata: chi nomina `su_mycity` riceve «colonna sconosciuta». */
  colonna: 'presente' as 'presente' | 'assente',
  /** La lettura della scelta su MyCity cade per un motivo che non è la colonna (es. timeout). */
  letturaScelta: 'ok' as 'ok' | 'cade',
  scritturaScelta: 'ok' as 'ok' | 'errore' | 'lancia',
  richiesta: 'ok' as 'ok' | 'errore',
  /** `segnaSuMyCity` oggi non lancia mai: qui si finge che un domani lo faccia, per provare la rete della rotta. */
  aiutanteLancia: false,
}));

const log = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }));

vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit: (_o: unknown, gestore: (ctx: Record<string, unknown>) => unknown) =>
    (req: Request) => gestore({ user: { id: 'utente-1', email: 'forno@esempio.it' }, profile: {}, req, params: {} }),
}));
vi.mock('@/lib/logger', () => ({ logger: log }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: async () => 'scritto' }));
vi.mock('@/lib/agenzia/solo-mycity', async (orig) => {
  const vero = await orig<typeof import('@/lib/agenzia/solo-mycity')>();
  return {
    ...vero,
    segnaSuMyCity: (...a: Parameters<typeof vero.segnaSuMyCity>) =>
      stato.aiutanteLancia ? Promise.reject(new Error('aiutante caduto')) : vero.segnaSuMyCity(...a),
  };
});
vi.mock('@/lib/agenzia/nuovo-cliente-n8n', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  inviaNuovaAttivitaAlFlusso: async () => undefined,
}));

/** Come Postgres: una riga passa se rispetta ogni `eq`, `in` e `is` (gli `or` della richiesta non contano qui). */
const passa = (riga: Record<string, unknown>, filtri: Filtro[]) =>
  filtri.every(([nome, [colonna, valore]]) => {
    if (nome === 'eq') return riga[colonna as string] === valore;
    if (nome === 'in') return (valore as unknown[]).includes(riga[colonna as string]);
    if (nome === 'is') return valore === null ? riga[colonna as string] == null : riga[colonna as string] === valore;
    return true;
  });

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      stato.tabelle.push(tabella);
      let valori: Record<string, unknown> | null = null;
      let colonne = '';
      const filtri: Filtro[] = [];
      const c: Record<string, unknown> = {};
      const filtro = (nome: string) => (...a: unknown[]) => { filtri.push([nome, a]); return c; };
      c.select = (col?: string) => { colonne = String(col ?? '*'); return c; };
      c.eq = filtro('eq');
      c.in = filtro('in');
      c.or = filtro('or');
      c.is = filtro('is');
      c.limit = () => c;
      c.insert = async () => ({ error: null });
      c.maybeSingle = async () => {
        if (tabella !== 'profiles') return { data: null, error: null };
        if (/su_mycity/.test(colonne)) {
          if (stato.colonna === 'assente') return { data: null, error: { code: '42703', message: 'column profiles.su_mycity does not exist' } };
          if (stato.letturaScelta === 'cade') return { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
        }
        return { data: { ...stato.profilo }, error: null };
      };
      c.update = (v: Record<string, unknown>) => { valori = v; stato.scritture.push({ tabella, valori: v, filtri }); return c; };
      (c as { then: unknown }).then = (ok: (v: unknown) => void, no: (e: unknown) => void) => {
        if (!valori) {
          if (tabella !== 'abbonamenti_servizi') return ok({ data: null, error: null });
          return ok({ data: stato.abbonamenti.filter((r) => passa(r, filtri)), error: null });
        }
        if ('su_mycity' in valori || 'visibile_senza_abbonamento' in valori) {
          if (stato.scritturaScelta === 'lancia') return no(new Error('rete caduta'));
          if (stato.scritturaScelta === 'errore') return ok({ data: null, error: { code: '57014', message: 'timeout' } });
          if (stato.colonna === 'assente' && 'su_mycity' in valori) {
            return ok({ data: null, error: { code: 'PGRST204', message: "Could not find the 'su_mycity' column of 'profiles' in the schema cache" } });
          }
          if (passa(stato.profilo, filtri)) Object.assign(stato.profilo, valori);
          return ok({ data: null, error: null });
        }
        if (valori.role === 'seller') {
          if (stato.richiesta === 'errore') return ok({ data: null, error: { code: '57014', message: 'timeout' } });
          return ok({ data: [{ id: 'utente-1' }], error: null });
        }
        return ok({ data: null, error: null });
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

const invia = () =>
  (POST as unknown as (r: Request) => Promise<Response>)(
    new Request('http://localhost/api/seller/apply', { method: 'POST', body: JSON.stringify(modulo) }),
  );

const scrittureDellaScelta = () =>
  stato.scritture.filter((s) => s.tabella === 'profiles' && ('su_mycity' in s.valori || 'visibile_senza_abbonamento' in s.valori));

/** Nessuna scrittura, in nessun caso, nomina `visibile_senza_abbonamento`: aprirebbe scheda, rapporto e pagella. */
const nessunaSchedaAperta = () => {
  expect(stato.scritture.filter((s) => 'visibile_senza_abbonamento' in s.valori)).toEqual([]);
  expect(stato.profilo.visibile_senza_abbonamento).toBe(false);
};

const avvisoSuMyCity = () => log.warn.mock.calls.some(([m]) => String(m).includes('su MyCity'));

const abbonamento = (statoAbbonamento: string) => ({ id: 'abb-1', seller_id: 'utente-1', stato: statoAbbonamento });

beforeEach(() => {
  stato.profilo = {
    id: 'utente-1', role: 'buyer', approval_status: 'pending', approval_requested_at: null,
    su_mycity: null, visibile_senza_abbonamento: false,
  };
  stato.abbonamenti = [];
  stato.scritture = [];
  stato.tabelle = [];
  stato.colonna = 'presente';
  stato.letturaScelta = 'ok';
  stato.scritturaScelta = 'ok';
  stato.richiesta = 'ok';
  stato.aiutanteLancia = false;
  log.error.mockClear();
  log.warn.mockClear();
});

describe('/api/seller/apply: chi chiede di vendere ha scelto MyCity', () => {
  it('su_mycity vuoto e nessun abbonamento: si scrive solo { su_mycity: true }, dopo la richiesta', async () => {
    const r = await invia();
    expect(r.status).toBe(200);
    expect(stato.profilo.su_mycity).toBe(true);
    expect(scrittureDellaScelta().map((s) => s.valori)).toEqual([{ su_mycity: true }]);
    nessunaSchedaAperta();
    // Dopo la richiesta, non dentro: se la colonna manca, la richiesta non deve cadere con lei.
    const richiesta = stato.scritture.findIndex((s) => s.valori.role === 'seller');
    const scelta = stato.scritture.findIndex((s) => 'su_mycity' in s.valori);
    expect(richiesta).toBeGreaterThanOrEqual(0);
    expect(scelta).toBeGreaterThan(richiesta);
    expect('su_mycity' in stato.scritture[richiesta].valori).toBe(false);
  });

  it.each(['active', 'past_due', 'canceled'])('con un abbonamento %s è lo stesso: solo { su_mycity: true }', async (s) => {
    stato.abbonamenti = [abbonamento(s)];
    expect((await invia()).status).toBe(200);
    expect(scrittureDellaScelta().map((x) => x.valori)).toEqual([{ su_mycity: true }]);
    nessunaSchedaAperta();
  });

  it('non legge gli abbonamenti: per la vetrina non servono', async () => {
    expect((await invia()).status).toBe(200);
    expect(stato.tabelle).not.toContain('abbonamenti_servizi');
  });
});

describe('una scelta già fatta non si sovrascrive', () => {
  it('un «no, solo i servizi» già scritto resta no', async () => {
    stato.profilo.su_mycity = false;
    expect((await invia()).status).toBe(200);
    expect(stato.profilo.su_mycity).toBe(false);
    expect(scrittureDellaScelta()).toHaveLength(0);
    nessunaSchedaAperta();
  });

  it('un sì già scritto non si riscrive', async () => {
    stato.profilo.su_mycity = true;
    expect((await invia()).status).toBe(200);
    expect(stato.profilo.su_mycity).toBe(true);
    expect(scrittureDellaScelta()).toHaveLength(0);
    nessunaSchedaAperta();
  });

  it('se la scelta non si riesce a leggere non si scrive niente: potrebbe esserci un no', async () => {
    stato.letturaScelta = 'cade';
    const r = await invia();
    expect(r.status).toBe(200);
    expect(scrittureDellaScelta()).toHaveLength(0);
    expect(log.warn).toHaveBeenCalled();
  });

  it('due invii di fila: il secondo trova il sì e non riscrive', async () => {
    expect((await invia()).status).toBe(200);
    expect(scrittureDellaScelta()).toHaveLength(1);
    stato.profilo.role = 'seller';
    stato.profilo.approval_requested_at = '2026-12-04T10:00:00.000Z';
    expect((await invia()).status).toBe(200);
    expect(scrittureDellaScelta()).toHaveLength(1);
  });
});

describe('niente di questo fa fallire l\'iscrizione', () => {
  it.each(['errore', 'lancia'] as const)('se la scrittura del sì va in %s, ci si iscrive lo stesso e il log lo dice', async (modo) => {
    stato.scritturaScelta = modo;
    const r = await invia();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(stato.scritture.some((s) => s.valori.role === 'seller' && s.valori.approval_status === 'pending')).toBe(true);
    expect(avvisoSuMyCity()).toBe(true);
  });

  it('anche se un domani segnaSuMyCity lanciasse, la rotta risponde come prima', async () => {
    stato.aiutanteLancia = true;
    const r = await invia();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(avvisoSuMyCity()).toBe(true);
  });

  it('se la richiesta non si salva, MyCity non si segna', async () => {
    stato.richiesta = 'errore';
    const r = await invia();
    expect(r.status).toBe(500);
    expect(scrittureDellaScelta()).toHaveLength(0);
  });
});

describe('senza la colonna della 999zm', () => {
  it.each([[[]], [[abbonamento('active')]]])('non si scrive niente (abbonamenti: %j), ci si iscrive, e il log nomina la 999zm', async (righe) => {
    stato.colonna = 'assente';
    stato.abbonamenti = righe;
    const r = await invia();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(scrittureDellaScelta()).toHaveLength(0);
    nessunaSchedaAperta();
    expect(log.warn.mock.calls.some(([m]) => /999zm/.test(String(m)))).toBe(true);
  });
});
