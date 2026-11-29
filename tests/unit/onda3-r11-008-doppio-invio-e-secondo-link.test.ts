import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * ONDA 3 · R11-008 — IL DOPPIO INVIO DELLA CONFERMA, E UN SECONDO LINK CHIESTO A SUPABASE POCHI SECONDI DOPO.
 *
 * Due cose lette nel codice di lib/agenzia/preventivo-col-codice.ts e mai provate:
 *  1. due conferme insieme (doppio clic, due schede): il preventivo si prende con una scrittura condizionata
 *     («solo se è ancora aperto»), quindi una sola passa. L'altra risponde «già accettato» e non tocca niente:
 *     una sola email sull'utente, un solo sblocco, un solo avviso a Nicola, un solo ordine a SDG, nessun link
 *     di Supabase chiesto due volte;
 *  2. il gettone per entrare subito e, pochi secondi dopo, il link dell'email: se Supabase rifiuta il secondo
 *     (limite di frequenza), l'accettazione resta valida e il titolare è già dentro; nessun passo si disfa.
 *     Se invece il titolare non è entrato e l'email non parte, la pagina gli dice «ti scriviamo noi a breve»:
 *     ora Nicola riceve l'avviso che glielo ricorda (prima non lo sapeva nessuno).
 * Se Supabase limiti davvero due generateLink ravvicinati si vede solo sul server vero: qui non si può provare.
 */

type Preventivo = { seller_id: string; codice: string; stato: string; fascia_scelta: string | null };

const db = vi.hoisted(() => ({
  preventivo: null as null | Preventivo,
  utente: [] as Array<Record<string, unknown>>,
  link: [] as Array<Record<string, unknown>>,
  /** Come risponde Supabase al link numero n (1 = gettone, 2 = link dell'email). */
  rispostaLink: null as null | ((n: number) => { data: unknown; error: unknown }),
  posta: [] as Array<Record<string, unknown>>,
  sblocchi: [] as string[],
  avvisi: [] as string[],
  testi: [] as string[],
  ordini: [] as string[],
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://www.mycity-marketplace.com' } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async (m: Record<string, unknown>) => { db.posta.push(m); return { ok: true }; }) }));
vi.mock('@/lib/email/templates', () => ({ accessoDopoIlPreventivoTemplate: () => ({ subject: 'Entra', html: '<p>Entra</p>' }) }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: vi.fn(async (titolo: string, testo: string) => { db.avvisi.push(titolo); db.testi.push(testo); }) }));
vi.mock('@/lib/agenzia/pagamento-servizi', async (originale) => ({
  ...(await originale<typeof import('@/lib/agenzia/pagamento-servizi')>()),
  pagamentoOnlineAttivo: () => false,
}));
vi.mock('@/lib/agenzia/scheda-dopo-abbonamento', () => ({ leggiSchedaEPagellaAperte: async () => false, schedaPerIlSito: () => null }));
vi.mock('@/lib/agenzia/scheda-cliente', () => ({ campiPerIlProfilo: () => ({}), leggiSchedaSalvata: () => null }));
vi.mock('@/lib/agenzia/ordine-sdg', () => ({ creaOrdineSdg: vi.fn(async (o: { sellerId: string }) => { db.ordini.push(o.sellerId); }) }));
vi.mock('@/lib/agenzia/abbonamento-contanti', () => ({
  sbloccaInContanti: vi.fn(async (_a: unknown, _id: string, fascia: string) => { db.sblocchi.push(fascia); return { esito: 'sbloccata', fascia }; }),
  sbloccoRiuscito: (e: { esito: string }) => e.esito !== 'guasto',
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      if (tabella === 'preventivi_con_codice') {
        return {
          update: (valori: Record<string, unknown>) => {
            const filtri: Record<string, unknown> = {};
            // Come PostgreSQL: la condizione e la scrittura sono un passo solo, nel momento in cui arriva.
            const esegui = () => {
              const p = db.preventivo;
              const prende = p && p.codice === filtri.codice && (filtri.stato === undefined || p.stato === filtri.stato);
              if (prende) Object.assign(p, valori);
              return { data: prende ? [{ seller_id: p.seller_id }] : [], error: null };
            };
            const catena = {
              eq: (c: string, v: unknown) => { filtri[c] = v; return catena; },
              select: async () => esegui(),
              then: (ok: (v: unknown) => unknown) => Promise.resolve(esegui()).then(ok),
            };
            return catena;
          },
        };
      }
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'in', 'limit', 'update']) q[m] = () => q;
      q.maybeSingle = async () => ({ data: null, error: null });
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok);
      return q;
    },
    auth: {
      admin: {
        updateUserById: async (id: string, v: Record<string, unknown>) => { db.utente.push({ id, ...v }); return { data: { user: { id } }, error: null }; },
        generateLink: async (a: Record<string, unknown>) => {
          db.link.push(a);
          const n = db.link.length;
          if (db.rispostaLink) return db.rispostaLink(n);
          return { data: { properties: { action_link: `https://supabase.test/verify?token=t${n}`, hashed_token: `hash-${n}` } }, error: null };
        },
      },
    },
  }),
}));

const { accettaPreventivoColCodice } = await import('@/lib/agenzia/preventivo-col-codice');

const CODICE = 'e'.repeat(64);
const NEGOZIO = '0de1905e-7000-4000-8000-0000000000bb';
/** Il preventivo come lo legge chi chiama, PRIMA di accettare: per tutte e due le conferme è ancora aperto. */
const letto = () => ({ sellerId: NEGOZIO, stato: 'aperto' as const, fasciaScelta: 'business' as const, nomeAttivita: 'Grida Caffè' });
const conferma = (entraSubito?: (g: string) => Promise<boolean>) =>
  accettaPreventivoColCodice({ preventivo: letto(), codice: CODICE, email: 'titolare@grida.it', fascia: 'premium', entraSubito });

/** Il limite di frequenza di Supabase sul secondo link (forma di GoTrue). */
const LIMITE = { message: 'For security purposes, you can only request this after 58 seconds.', status: 429, code: 'over_email_send_rate_limit' };

beforeEach(() => {
  db.preventivo = { seller_id: NEGOZIO, codice: CODICE, stato: 'aperto', fascia_scelta: 'business' };
  db.utente = [];
  db.link = [];
  db.rispostaLink = null;
  db.posta = [];
  db.sblocchi = [];
  db.avvisi = [];
  db.testi = [];
  db.ordini = [];
});

describe('R11-008 — due conferme insieme', () => {
  it('ne passa una sola, e l altra non tocca niente', async () => {
    const entra = vi.fn(async () => true);
    const [a, b] = await Promise.all([conferma(entra), conferma(entra)]);
    const riuscite = [a, b].filter((e) => e.ok);
    const respinte = [a, b].filter((e) => !e.ok);
    expect(riuscite).toHaveLength(1);
    expect(respinte).toEqual([expect.objectContaining({ ok: false, motivo: 'GIA_ACCETTATO' })]);
    expect(db.preventivo).toMatchObject({ stato: 'accettato', fascia_scelta: 'premium' });
    expect(db.utente).toHaveLength(1);
    expect(db.sblocchi).toEqual(['premium']);
    expect(db.avvisi.filter((t) => t.includes('ha accettato il preventivo'))).toHaveLength(1);
    expect(db.ordini).toEqual([NEGOZIO]);
    // Il gettone e il link dell'email, una volta sola: niente richieste doppie a Supabase.
    expect(db.link).toHaveLength(2);
    expect(entra).toHaveBeenCalledTimes(1);
  });
});

describe('R11-008 — il secondo link rifiutato da Supabase', () => {
  it('se il titolare è già dentro, l accettazione resta e non si disfa niente', async () => {
    db.rispostaLink = (n) => (n === 1
      ? { data: { properties: { hashed_token: 'hash-1', action_link: 'https://supabase.test/verify?token=t1' } }, error: null }
      : { data: { properties: {} }, error: LIMITE });
    const esito = await conferma(async (g) => g === 'hash-1');
    expect(esito).toEqual({ ok: true, sellerId: NEGOZIO, accessoInviato: false, entrato: true });
    expect(db.preventivo?.stato).toBe('accettato');
    expect(db.utente).toEqual([{ id: NEGOZIO, email: 'titolare@grida.it', email_confirm: true, ban_duration: 'none' }]);
    expect(db.posta).toEqual([]);
    // È dentro: nessun avviso «scrivigli tu».
    expect(db.avvisi.some((t) => t.includes('non ha ricevuto l\'email'))).toBe(false);
  });

  it('se non è entrato e l email non parte, Nicola riceve l avviso: la pagina gli ha promesso che gli scriviamo', async () => {
    db.rispostaLink = (n) => (n === 1
      ? { data: { properties: { hashed_token: 'hash-1' } }, error: null }
      : { data: { properties: {} }, error: LIMITE });
    const esito = await conferma(async () => false);
    expect(esito).toEqual({ ok: true, sellerId: NEGOZIO, accessoInviato: false, entrato: false });
    expect(db.preventivo?.stato).toBe('accettato');
    const i = db.avvisi.findIndex((t) => t.includes('non ha ricevuto l\'email per entrare'));
    expect(i).toBeGreaterThanOrEqual(0);
    expect(db.testi[i]).toContain('titolare@grida.it');
    expect(db.testi[i]).toContain('scrivigli tu');
  });

  it('con l email partita, nessun avviso in più', async () => {
    const esito = await conferma(async () => false);
    expect(esito).toMatchObject({ ok: true, accessoInviato: true, entrato: false });
    expect(db.avvisi.some((t) => t.includes('non ha ricevuto l\'email'))).toBe(false);
  });
});
