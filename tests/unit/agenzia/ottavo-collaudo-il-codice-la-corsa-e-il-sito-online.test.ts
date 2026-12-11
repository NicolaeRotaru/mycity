import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import type { DbFinto } from './_supabase-finto';

/**
 * OTTAVO COLLAUDO DEL PULSANTE «GENERA IL MIO SITO» — LE PROVE LATO SERVER (10/12/2026).
 *
 * Le prove del collaudatore 7-A (zz-c7a-server.test.ts) portate nel repo, più quelle delle cure di questo giro. Ognuna
 * delle «[DIFETTO]» è rossa su 387052b:
 *  · A2: «sito online» aveva due definizioni (il preventivo contava la riga piena, il riquadro e /sito le pagine);
 *  · A3: il codice della corsa solo nelle note per il team (che /sito non mostra) faceva scartare un sito buono;
 *  · A4: il codice scritto senza trattini, con gli spazi, col trattino U+2011 o con uno spazio invisibile andava online;
 *  · B m-3: il sito scartato per il codice diceva al negozio «un prezzo, un telefono… non li pubblichiamo», e il
 *    negozio poteva togliere dati buoni dalla vetrina;
 *  · A5: due pressioni insieme sulla prima corsa: la seconda rispondeva «già in corso» con lo stato «nessuno»;
 *  · M-B (misura di Google): «Analizza il mio sito» misurava il sito scritto da noi.
 */
const stato = vi.hoisted(() => ({
  db: null as unknown as DbFinto,
  utente: '',
  archiviata: false as boolean | null,
  risposta: null as null | { data: unknown; error: unknown },
  usati: 0,
  oggi: 0,
  oggiNegozio: 0 as number | undefined,
  chiamate: [] as { nome: string; a: Record<string, unknown> }[],
  corpi: [] as Record<string, unknown>[],
  lavori: {} as Record<string, unknown>,
  guasti: {} as Record<string, number>,
}));
const log = vi.hoisted(() => ({ warn: [] as unknown[][] }));
const CODICE = 'abcdefab-cdef-4abc-afed-abcdefabcdef';
vi.mock('node:crypto', async (orig) => ({ ...(await orig<typeof import('node:crypto')>()), randomUUID: () => 'abcdefab-cdef-4abc-afed-abcdefabcdef' }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn((...a: unknown[]) => { log.warn.push(a); }), info: vi.fn(), debug: vi.fn() } }));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://www.mycity-marketplace.com' } }));
vi.mock('@/lib/agenti/n8n', async () => {
  const vero = await vi.importActual<typeof import('@/lib/agenti/n8n')>('@/lib/agenti/n8n');
  return {
    ...vero,
    adCollegato: () => true,
    avviaLavoro: vi.fn(async (lavoro: string, venditore: string, nome: string, prima: unknown, job: Parameters<typeof vero.avviaLavoro>[4]) => {
      stato.corpi.push(JSON.parse(JSON.stringify(vero.corpoLavoro(lavoro, venditore, nome, prima, job))));
      return { ok: true };
    }),
    leggiLavoro: vi.fn(async (lavoro: string) => stato.lavori[lavoro] ?? { stato: 'in_corso' }),
  };
});
vi.mock('@/lib/supabase/server', async () => {
  const { adminFinto } = await import('@/tests/unit/agenzia/_sito-dal-pulsante-finto');
  return { getAdminSupabase: () => adminFinto(stato), getCurrentUser: async () => null, getServerSupabase: async () => ({}) };
});

const { generaIlSito, statoPerIlNegozio, contieneIlCodiceDellaCorsa, VENDITORE_DEL_PULSANTE } = await import('@/lib/agenzia/sito-dal-pulsante');
const { haIlSitoDelPulsante, haLePagine } = await import('@/lib/agenzia/sito-del-pulsante-conta');
const { leggiPreventivo } = await import('@/lib/agenzia/leggi-preventivo');
const { analizzaSitoConGoogle } = await import('@/lib/agenzia/sito-pagespeed');
const { NEGOZIO, preparaDb, sitoBuono, adminFinto } = await import('@/tests/unit/agenzia/_sito-dal-pulsante-finto');
const { valoreDi } = await import('@/tests/unit/agenzia/_supabase-finto');
const { MOTIVI } = await import('@/lib/agenzia/sito-dal-pulsante-pagina');

beforeEach(() => {
  stato.db = preparaDb();
  stato.db.tabelle.site_settings = [];
  stato.db.tabelle.analisi_negozi = [];
  stato.utente = NEGOZIO;
  stato.archiviata = false;
  stato.risposta = null;
  stato.usati = 0; stato.oggi = 0; stato.oggiNegozio = 0;
  stato.chiamate = []; stato.corpi = []; stato.lavori = {}; stato.guasti = {};
  log.warn = [];
});
const riga = () => (stato.db.tabelle.siti_dal_pulsante as Record<string, unknown>[])[0];
const admin = () => adminFinto(stato as never) as never;
const rigaCol = (sito: unknown) => ({ seller_id: NEGOZIO, nome_attivita: 'Forno di Prova', nome_richiesto: null, fascia: 'business', sito, sito_stato: 'pronto', lavoro_sito: null, sito_errore: null, sito_il: '2026-12-10T09:00:00Z', aggiornato_il: '2026-12-10T09:00:00Z' });

/** La tabella dei casi di «sito online», la stessa che il banco SQL prova sul database (il-sito-online-ha-una-definizione-sola.test.sql). */
const CASI = JSON.parse(readFileSync('tests/fixtures/sito-online-casi.json', 'utf8')) as Array<{ caso: string; sito: unknown; online: boolean }>;

describe('ottavo collaudo (A2): «sito online» ha una definizione sola', () => {
  it('[DIFETTO, dal collaudo 7-A] un sito senza pagine nella riga: il preventivo e il riquadro dicono la stessa cosa', async () => {
    stato.db.tabelle.siti_dal_pulsante = [rigaCol({ pagine: [] })];
    const conta = await haIlSitoDelPulsante(admin(), NEGOZIO);
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(s, 'controprova: lo stato si legge').not.toBeNull();
    expect(conta, `le due risposte sul «sito online» non coincidono (preventivo ${conta}, riquadro ${s?.online})`).toBe(s?.online);
  });

  it.each(CASI.map((c) => [c.caso, c] as const))('%s: la funzione, il filtro del database e il riquadro dicono come la tabella', async (_c, c) => {
    expect(haLePagine(c.sito), 'la funzione').toBe(c.online);
    // Lo stesso filtro che usa haIlSitoDelPulsante, letto come lo legge PostgREST (e come lo prova il banco SQL).
    expect(valoreDi({ sito: c.sito }, 'sito->pagine->0->>percorso') !== null, 'il filtro').toBe(c.online);
    stato.db.tabelle.siti_dal_pulsante = c.sito === null ? [rigaCol(null)] : [rigaCol(c.sito)];
    expect(await haIlSitoDelPulsante(admin(), NEGOZIO), 'il preventivo').toBe(c.online);
    expect((await statoPerIlNegozio(NEGOZIO))?.online, 'il riquadro').toBe(c.online);
  });

  it('il filtro di haIlSitoDelPulsante è quello che il banco SQL prova sul database vero', async () => {
    const chiamate: unknown[][] = [];
    const registra: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'not']) registra[m] = (...a: unknown[]) => { chiamate.push([m, ...a]); return registra; };
    registra.maybeSingle = async () => ({ data: { seller_id: NEGOZIO }, error: null });
    await haIlSitoDelPulsante({ from: () => registra } as never, NEGOZIO);
    const filtro = chiamate.find((c) => c[0] === 'not');
    expect(filtro).toEqual(['not', 'sito->pagine->0->>percorso', 'is', null]);
    // La stessa espressione, scritta in SQL, è quella del banco.
    const sql = readFileSync('tests/sql/rls/il-sito-online-ha-una-definizione-sola.test.sql', 'utf8');
    expect(sql).toContain("online := (c->'sito'->'pagine'->0->>'percorso') IS NOT NULL;");
  });

  it('una lettura caduta per un motivo che non è «tabella mancante» finisce nel log; la tabella mancante no', async () => {
    const finto = (error: unknown) => ({ from: () => ({ select: () => ({ eq: () => ({ not: () => ({ maybeSingle: async () => ({ data: null, error }) }) }) }) }) });
    // Decimo collaudo (B m-3): la lettura caduta è «non lo so» (null), non «no»; il preventivo non risponde.
    expect(await haIlSitoDelPulsante(finto({ code: 'PGRST100', message: 'failed to parse filter' }) as never, NEGOZIO)).toBeNull();
    expect(log.warn.length, 'un filtro rifiutato si vede nel log').toBe(1);
    expect(await haIlSitoDelPulsante(finto({ code: '42P01', message: 'relation "siti_dal_pulsante" does not exist' }) as never, NEGOZIO)).toBe(false);
    expect(log.warn.length, 'prima della 999zt la tabella manca: niente log a ogni preventivo').toBe(1);
  });

  it('[REGGE, dal collaudo 7-A] la tabella che non c’è: haIlSitoDelPulsante dice no, la dashboard e il link pubblico si leggono', async () => {
    stato.db.tabelleMancanti = ['siti_dal_pulsante'];
    expect(await haIlSitoDelPulsante(admin(), NEGOZIO)).toBe(false);
    const dash = (await leggiPreventivo(NEGOZIO)).preventivo;
    const pub = (await leggiPreventivo(NEGOZIO, undefined, { pubblico: true })).preventivo;
    expect(dash.sitoDelPulsante).toBe(false);
    expect(pub.sitoDelPulsante).toBe(false);
    expect(dash.giaAPosto).not.toContain('sito_web');
    expect(dash.offerta?.proposte.some((x) => x.id === 'sito-nuovo')).toBe(true);
  });
});

describe('ottavo collaudo (A3, A4, B m-3): il codice della corsa nel sito', () => {
  async function corsaConSito(risultato: unknown) {
    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
    stato.lavori[CODICE] = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato };
    return statoPerIlNegozio(NEGOZIO);
  }
  const soloHex = (t: string) => t.toLowerCase().replace(/[^0-9a-f]/g, '');
  it.each([
    ['senza trattini', CODICE.replace(/-/g, '')],
    ['con gli spazi al posto dei trattini', CODICE.replace(/-/g, ' ')],
    ['col trattino non separabile (U+2011)', CODICE.replace(/-/g, '‑')],
    ['con uno spazio a larghezza zero dentro', CODICE.slice(0, 10) + '​' + CODICE.slice(10)],
    ['in maiuscolo, a pezzi di quattro', CODICE.replace(/-/g, '').toUpperCase().replace(/(.{4})/g, '$1 ')],
  ])('[DIFETTO, dal collaudo 7-A] il codice scritto %s non va online', async (_c, scritto) => {
    const s = await corsaConSito(sitoBuono({ come_arrivare: `Siamo in Via Roma, in centro. Richiesta ${scritto}.` }));
    const online = JSON.stringify(riga().sito ?? null);
    expect(s?.online === true && soloHex(online).includes(soloHex(CODICE)), 'il sito online contiene il codice della corsa').toBe(false);
    expect(s?.motivo).toBe(MOTIVI.codiceInterno);
  });
  it('[DIFETTO, dal collaudo 7-A] il codice solo nelle note per il team (che /sito non mostra): il sito va online', async () => {
    const r = sitoBuono() as Record<string, unknown>;
    r.note = [`Richiesta ${CODICE}: dati della vetrina scarsi.`];
    const s = await corsaConSito(r);
    expect(s?.motivo, 'un sito che non mostra il codice a nessuno viene scartato').not.toBe(MOTIVI.codiceInterno);
    expect(s?.online).toBe(true);
  });
  it('il codice solo fra le cose da confermare o fra le fonti: il sito va online', async () => {
    const r = sitoBuono() as Record<string, unknown>;
    r.da_confermare = [{ voce: 'Orari', perche: `chiesti nella richiesta ${CODICE}` }];
    const s = await corsaConSito(r);
    expect(s?.online).toBe(true);
  });
  it('[REGGE, dal collaudo 7-A] controprova: il codice nel testo pubblico si scarta, e torna solo la pressione del mese', async () => {
    const s = await corsaConSito(sitoBuono({ come_arrivare: `Siamo in Via Roma. Codice ${CODICE.toUpperCase()}.` }));
    expect(s?.online).toBe(false);
    expect(stato.usati, 'la pressione del mese torna').toBe(0);
    expect(stato.oggiNegozio, 'i 3 del negozio di oggi no').toBe(1);
    expect(stato.oggi, 'il posto del giorno di tutti resta usato').toBe(1);
  });
  it('B m-3: il motivo del codice non dà la colpa ai dati della vetrina', async () => {
    const s = await corsaConSito(sitoBuono({ come_arrivare: `Siamo in Via Roma. Codice ${CODICE}.` }));
    expect(s?.motivo).toBe(MOTIVI.codiceInterno);
    expect(s?.motivo).not.toMatch(/prezzo|telefono|orario|nome di una persona/);
    expect(s?.motivo).toContain('Non dipende dai dati della tua vetrina');
    expect(riga().sito_errore, 'il motivo resta nella riga, entro i 400 caratteri della 999zt').toBe(MOTIVI.codiceInterno);
    expect(MOTIVI.codiceInterno.length).toBeLessThanOrEqual(400);
  });
  it('B m-3: un sito che non regge i controlli (un prezzo) tiene il motivo dei controlli', async () => {
    const s = await corsaConSito(sitoBuono({ come_arrivare: 'Siamo in Via Roma. Il pane costa 3,50 € al chilo.' }));
    expect(s?.online).toBe(false);
    expect(s?.motivo).toBe(MOTIVI.nonAmmesso);
  });
});

describe('ottavo collaudo (A4): niente falsi allarmi sui testi normali', () => {
  const sito = (testo: string) => ({ origine: 'ad', fascia: 'business', sottotitolo: 'Il forno', pagine: [{ titolo: 'Home', percorso: '/', sezioni: [{ titolo: 'Chi siamo', testo, stato: 'da_confermare' }] }], daConfermare: [], fonti: [], note: [], pubblicata: false }) as never;
  it.each([
    ['un testo lungo con tante lettere a–f', 'Abbiamo deciso di cuocere il pane fatto a mano: biscotti, focacce, dolci della casa, caffè e cappuccino. '.repeat(40)],
    ['numeri e date', 'Dal 1987 in Via Roma 12, 29121 Piacenza. Aperti dalle 7 alle 19, chiusi il 25/12 e il 1/1.'],
    ['un altro codice esadecimale lungo', 'Ordine 0123456789abcdef0123456789abcdef pronto.'],
    ['il codice con una cifra sbagliata', CODICE.replace(/f$/, 'e')],
  ])('%s: il sito non si scarta', (_c, testo) => {
    expect(contieneIlCodiceDellaCorsa(sito(testo), CODICE)).toBe(false);
  });
  it('un codice che non ha 32 cifre non cerca niente', () => {
    expect(contieneIlCodiceDellaCorsa(sito('abc'), 'abc')).toBe(false);
  });
});

describe('ottavo collaudo (A5): la risposta «già in corso» entra nella memoria del riquadro', () => {
  it('[DIFETTO, dal collaudo 7-A] due pressioni insieme sulla prima corsa: la seconda dice «in corso», non «nessuno»', async () => {
    // La lettura della riga arriva prima che l'altra pressione la scriva (nessuna riga), poi il database risponde «in_corso».
    stato.risposta = { data: { usati: 1, tetto: 10, oggi: 1, tetto_giorno: 10, oggi_negozio: 1, tetto_negozio_giorno: 3, esito: 'in_corso' }, error: null };
    const r = await generaIlSito(NEGOZIO);
    expect(r.esito).toBe('gia_in_corso');
    const s = 'stato' in r ? r.stato : null;
    expect(s?.stato, 'la risposta «già in corso» dice al riquadro che non c’è nessuna corsa').toBe('in_corso');
    expect(s?.online, 'nessun sito online: è la prima corsa').toBe(false);
    expect(s?.conto?.usati, 'il conto è quello del database').toBe(1);
  });
  it('con la riga già scritta (un sito online di prima) la risposta tiene il sito online e dice «in corso»', async () => {
    stato.db.tabelle.siti_dal_pulsante = [rigaCol({ pagine: [{ titolo: 'Home', percorso: '/', sezioni: [] }] })];
    stato.risposta = { data: { usati: 2, tetto: 10, oggi: 2, tetto_giorno: 10, oggi_negozio: 2, tetto_negozio_giorno: 3, esito: 'in_corso' }, error: null };
    const r = await generaIlSito(NEGOZIO);
    const s = 'stato' in r ? r.stato : null;
    expect(s?.stato).toBe('in_corso');
    expect(s?.online).toBe(true);
  });
});

describe('ottavo collaudo (M-B): la misura di Google non parte su un sito fatto da noi', () => {
  it.each([
    'https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e',
    // Decimo collaudo (A D1): un'anteprima vera ha il nome della squadra (mycity-git-<ramo>-nicolaerotarus-projects).
    'https://mycity-git-anteprima-nicolaerotarus-projects.vercel.app/sito/forno-di-prova-0de1905e/menu',
    // Nono collaudo (M-3): la vetrina del negozio su MyCity non è un sito suo. (B m-2): nemmeno un /sito/ a metà.
    'https://www.mycity-marketplace.com/store/0de1905e-7000-4000-8000-0000000000bb',
    'https://www.mycity-marketplace.com/sito/',
    'https://www.mycity-marketplace.com/sito/forno-di-prova',
  ])('%s: nessuna lettura, nessun tentativo del giorno consumato, nessuna chiamata a Google', async (indirizzo) => {
    const letture: string[] = [];
    const finto = { from: (t: string) => { letture.push(t); throw new Error('non doveva leggere'); }, rpc: () => { throw new Error('non doveva scrivere'); } };
    const google = vi.fn(async () => new Response('{}'));
    const e = await analizzaSitoConGoogle(finto as never, NEGOZIO, indirizzo, { fetchFn: google as never });
    expect(e).toEqual({ ok: false, motivo: 'sito-nostro' });
    expect(letture).toEqual([]);
    expect(google).not.toHaveBeenCalled();
  });
  it('controprova: un sito suo fatto da altri si misura (la lettura del giorno parte)', async () => {
    const letture: string[] = [];
    const finto = { from: (t: string) => { letture.push(t); throw new Error('lettura finta'); }, rpc: () => { throw new Error('scrittura finta'); } };
    await analizzaSitoConGoogle(finto as never, NEGOZIO, 'https://www.fornodiprova.it', { fetchFn: vi.fn(async () => new Response('{}')) as never }).catch(() => null);
    expect(letture).toEqual(['analisi_negozi']);
  });
});
