import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * onda3 R15-008 — CHI GUARDA SENZA ACCOUNT NON FA, A OGNI SCHEDA, UNA RICHIESTA RIFIUTATA ALLA VISTA DEI NOMI.
 *
 * Dopo la 164 la vista `nomi_pubblici` si dà solo a chi ha l'account. Ogni scheda prodotto e ogni
 * vetrina con domande o recensioni chiedeva lo stesso i nomi per il visitatore: 401/42501 a ogni pagina e
 * «[nomi] vista nomi_pubblici non letta» nei registri, come fosse un guasto. Prima della 164 invece il
 * ripiego su `profiles` dà ancora ai visitatori il nome di chi ha il profilo pubblico: quello deve restare.
 *
 * Ogni prova ricarica il modulo: quello che la funzione impara vale per il processo (la scheda del browser).
 */

const avvisi = vi.hoisted(() => [] as Array<{ messaggio: string }>);
vi.mock('@/lib/logger', () => ({
  logger: {
    warn: (messaggio: string) => { avvisi.push({ messaggio }); },
    error: (messaggio: string) => { avvisi.push({ messaggio }); },
    info: () => undefined,
    debug: () => undefined,
  },
}));

const VISTA_NEGATA = { code: '42501', message: 'permission denied for view nomi_pubblici' };
const TABELLA_NEGATA = { code: '42501', message: 'permission denied for table profiles' };
const VISTA_ASSENTE = { code: 'PGRST205', message: "Could not find the table 'public.nomi_pubblici' in the schema cache" };

const ANNA = 'u-anna';
const BEPPE = 'u-beppe';
const PROFILI = [
  { id: ANNA, full_name: 'Anna Verdi', public_profile_enabled: true },
  { id: BEPPE, full_name: 'Beppe Neri', public_profile_enabled: false },
];

/**
 * - `dopo-la-164`: 161, 164 e 541 applicate (la vista solo a chi ha l'account, `profiles` chiusa ai visitatori);
 * - `dopo-la-164-prima-della-541`: `profiles` si legge ancora ma la 161 non dà righe di altri ai visitatori;
 * - `prima-della-164`: la vista non c'è, `profiles` dà ai visitatori chi ha il profilo pubblico;
 * - `prima-della-164-dopo-la-541`: la vista non c'è e `profiles` è chiusa ai visitatori.
 */
type Mondo = 'dopo-la-164' | 'dopo-la-164-prima-della-541' | 'prima-della-164' | 'prima-della-164-dopo-la-541';

/** Il database coi permessi veri delle migrazioni, per chi ha l'account e per chi no. */
function database(mondo: Mondo) {
  let sessione: { access_token: string } | null = null;
  const richieste: string[] = [];
  const from = (tabella: string) => {
    let ids: string[] = [];
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.in = (_c: string, v: string[]) => { ids = v; return q; };
    q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => {
      richieste.push(tabella);
      let r: { data: unknown; error: unknown } = { data: [], error: null };
      if (tabella === 'nomi_pubblici') {
        if (!mondo.startsWith('dopo-la-164')) r = { data: null, error: VISTA_ASSENTE };
        else if (!sessione) r = { data: null, error: VISTA_NEGATA };
        else r = { data: PROFILI.filter((p) => ids.includes(p.id)).map((p) => ({ id: p.id, nome: p.full_name })), error: null };
      } else if (tabella === 'profiles') {
        if (!sessione && (mondo === 'dopo-la-164' || mondo === 'prima-della-164-dopo-la-541')) r = { data: null, error: TABELLA_NEGATA };
        else if (!sessione && mondo === 'dopo-la-164-prima-della-541') r = { data: [], error: null };
        else r = { data: PROFILI.filter((p) => ids.includes(p.id) && p.public_profile_enabled).map(({ id, full_name }) => ({ id, full_name })), error: null };
      }
      return Promise.resolve(r).then(ok, ko);
    };
    return q;
  };
  return {
    client: { from, auth: { getSession: async () => ({ data: { session: sessione }, error: null }) } },
    richieste,
    entra: () => { sessione = { access_token: 'maria' }; },
  };
}

async function funzione() {
  vi.resetModules();
  return (await import('@/lib/queries/seller-public-profiles')).fetchNomiPubblici;
}

beforeEach(() => { avvisi.length = 0; });

describe('onda3 R15-008 · i nomi pubblici e chi guarda senza account', () => {
  it('IL CASO CHE ROMPEVA — dopo la 164 il visitatore non scrive guasti e dalla seconda scheda non chiede più', async () => {
    const fetchNomiPubblici = await funzione();
    const db = database('dopo-la-164');
    const prima = await fetchNomiPubblici(db.client, [ANNA, BEPPE]);
    expect(prima.size).toBe(0);
    expect(avvisi, 'il rifiuto della vista a un visitatore è la regola, non un guasto da scrivere').toEqual([]);
    const dopoLaPrima = db.richieste.length;
    await fetchNomiPubblici(db.client, [ANNA]);
    await fetchNomiPubblici(db.client, [BEPPE]);
    expect(db.richieste.filter((t) => t === 'nomi_pubblici'), 'una richiesta rifiutata a ogni scheda').toHaveLength(1);
    expect(db.richieste.length, 'dalla seconda scheda nessuna richiesta').toBe(dopoLaPrima);
    expect(avvisi).toEqual([]);
  });

  it('IL CASO CHE ROMPEVA — dopo la 164 e prima della 541: la vista non si richiede, e non si scrive nessun guasto', async () => {
    const fetchNomiPubblici = await funzione();
    const db = database('dopo-la-164-prima-della-541');
    await fetchNomiPubblici(db.client, [ANNA, BEPPE]);
    await fetchNomiPubblici(db.client, [ANNA, BEPPE]);
    expect(db.richieste.filter((t) => t === 'nomi_pubblici')).toHaveLength(1);
    expect(avvisi).toEqual([]);
  });

  it('IL CASO CHE ROMPEVA — prima della 164 ma dopo la 541: il ripiego rifiutato al visitatore non è un guasto e non si ripete', async () => {
    const fetchNomiPubblici = await funzione();
    const db = database('prima-della-164-dopo-la-541');
    expect((await fetchNomiPubblici(db.client, [ANNA])).size).toBe(0);
    expect(avvisi.filter((a) => /nemmeno da profiles/.test(a.messaggio))).toEqual([]);
    const dopoLaPrima = db.richieste.length;
    await fetchNomiPubblici(db.client, [ANNA]);
    expect(db.richieste.length).toBe(dopoLaPrima);
  });

  it('controprova: prima della 164 il visitatore legge ancora il nome di chi ha il profilo pubblico, a ogni scheda', async () => {
    const fetchNomiPubblici = await funzione();
    const db = database('prima-della-164');
    expect([...(await fetchNomiPubblici(db.client, [ANNA, BEPPE])).entries()]).toEqual([[ANNA, 'Anna']]);
    expect([...(await fetchNomiPubblici(db.client, [ANNA, BEPPE])).entries()]).toEqual([[ANNA, 'Anna']]);
  });

  it('controprova: il visitatore che entra col suo account chiede di nuovo e legge i nomi', async () => {
    const fetchNomiPubblici = await funzione();
    const db = database('dopo-la-164');
    await fetchNomiPubblici(db.client, [ANNA, BEPPE]);
    db.entra();
    expect([...(await fetchNomiPubblici(db.client, [ANNA, BEPPE])).entries()]).toEqual([[ANNA, 'Anna'], [BEPPE, 'Beppe']]);
  });

  it('controprova: a chi ha l account la vista rifiutata resta un guasto scritto nei registri', async () => {
    const fetchNomiPubblici = await funzione();
    const db = database('dopo-la-164');
    db.entra();
    const rotto = { ...db.client, from: (t: string) => (t === 'nomi_pubblici' ? database('dopo-la-164').client.from(t) : db.client.from(t)) };
    expect((await fetchNomiPubblici(rotto, [ANNA])).size).toBe(0);
    expect(avvisi.some((a) => /vista nomi_pubblici non letta/.test(a.messaggio))).toBe(true);
  });
});
