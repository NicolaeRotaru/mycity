import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 9/12/2026 — LE RICHIESTE DEI NEGOZI ALL'AD (lib/ad/richieste-dei-negozi.ts). Il giro: il negozio scrive cosa gli
 * serve → l'AD prepara il lavoro → Nicola lo approva in Admin → le modifiche entrano nella vetrina.
 * Casi (dato → atteso):
 *
 * IL NEGOZIO (/api/seller/scrivi-all-ad)
 *  · «metti la focaccia a 4 euro» → una richiesta «da_fare» del negozio collegato;
 *  · un corpo che porta anche `seller_id` di un altro → 400, nessuna richiesta;
 *  · cinque richieste aperte → la sesta 409, nessuna richiesta nuova;
 *  · la tabella non c'è (999zs non applicata) → POST 503 e GET «non attiva»;
 *  · GET → solo le richieste sue; il messaggio dell'AD solo dopo il sì di Nicola, la nota di Nicola solo se scartata.
 *
 * L'AD (/api/agenzia/richieste-negozi, porta col segreto delle schede)
 *  · chiave non configurata → 503; chiave sbagliata → 401; la chiave giusta in x-mycity-secret → entra;
 *  · GET → solo le «da_fare», coi prodotti di QUEL negozio (non degli altri) e i suoi numeri di 30 giorni;
 *  · POST col prezzo da 3,50 a 4 → «in_attesa» con la fotografia del prezzo di partenza; il PRODOTTO NON CAMBIA;
 *  · POST su un prodotto di un altro negozio → 400 e la richiesta resta «da_fare»;
 *  · POST col prezzo da 3,50 a 6 (oltre il 30%) → 400 col motivo, resta «da_fare»;
 *  · POST con gli allergeni dentro → 400 (campo che non esiste per l'AD);
 *  · POST con una modifica che non cambia niente → 400;
 *  · POST su una richiesta già preparata → 409;
 *  · POST con la sola risposta (una domanda sui numeri) → «in_attesa», niente da cambiare in vetrina.
 *
 * NICOLA (/api/admin/richieste-negozi)
 *  · GET → la richiesta con il prima → dopo leggibile («3,50 €» → «4,00 €») e il messaggio per il negozio;
 *  · «approva» → la focaccia costa 4, la richiesta è «approvata» con l'esito, il negozio riceve il messaggio dell'AD;
 *  · due «approva» di fila → il secondo 409, il prodotto cambia una volta sola;
 *  · il negozio ha cambiato il prezzo dopo la proposta → 409, la richiesta torna «in_attesa», il prodotto resta suo;
 *  · il negozio salva proprio fra la lettura e la scrittura → 409, niente scritto, torna «in_attesa»;
 *  · «scarta» con una nota → «scartata», il negozio riceve la nota, la vetrina non cambia;
 *  · «rimanda» senza nota → 400; con la nota → torna «da_fare» e l'AD la vede con la proposta di prima;
 *  · la descrizione del negozio riscritta → entra nel profilo;
 *  · la sola risposta → «approvata», il negozio riceve il messaggio, nessun prodotto cambia.
 */

type Riga = Record<string, unknown>;

const stato = vi.hoisted(() => ({
  tabelle: {} as Record<string, Record<string, unknown>[]>,
  mancanti: [] as string[],
  utente: 'negozio-1',
  sequenza: 0,
  /** Una cosa che succede proprio prima di una scrittura su quella tabella (una volta sola): la corsa col negozio. */
  primaDiScrivere: {} as Record<string, () => void>,
  /** Un grilletto del database finto, per tabella: riceve la riga e i valori nuovi, torna un errore o null. */
  grilletto: null as null | ((tabella: string, riga: Record<string, unknown>, valori: Record<string, unknown>) => { code: string; message: string } | null),
  /** Gli argomenti dell'ultima chiamata alla funzione del database. */
  ultimaRpc: null as null | Record<string, unknown>,
  /** La risposta della funzione che si perde per strada: «prima» che il database scriva, o «dopo». */
  rispostaPersa: null as null | 'prima' | 'dopo',
  /** Tabelle su cui le letture (non le scritture) falliscono: un database che non risponde. */
  letturaCheFallisce: [] as string[],
}));

const FOCACCIA = '11111111-2222-4333-8444-555555555555';
const PANE = '11111111-2222-4333-8444-666666666666';
const ALTRUI = '11111111-2222-4333-8444-777777777777';
const RICHIESTA = '99999999-2222-4333-8444-555555555555';
const SEGRETO = 'segreto-di-prova-abbastanza-lungo';

/**
 * La funzione del database `applica_richiesta_negozio` (migrazione 999zs), finta ma con le stesse regole: tutto o
 * niente, la guardia «ancora come letto» su ogni colonna cambiata (liste vuote come nessun valore, numeri per valore),
 * le colonne ammesse, i grilletti. La vera la prova tests/sql/rls/richieste-negozi-l-approva-e-tutto-o-niente.test.sql.
 */
const AMMESSE = ['name', 'description', 'price', 'unit', 'stock', 'category_id', 'tags', 'status'];
function applicaFinta(args: Record<string, unknown>): { data: unknown; error: unknown } {
  stato.ultimaRpc = structuredClone(args);
  // La corsa col negozio: il suo salvataggio arriva fra la lettura della rotta e la transazione, ed è suo, fuori da
  // questa transazione: un rifiuto qui non lo annulla. Per questo succede prima della copia.
  for (const tabella of ['products', 'profiles']) {
    const evento = stato.primaDiScrivere[tabella];
    if (evento) { delete stato.primaDiScrivere[tabella]; evento(); }
  }
  const copia = structuredClone(stato.tabelle);
  const rifiuta = (message: string, details: string | null = null, hint: string | null = null, code = 'P0001') => {
    stato.tabelle = copia;
    return { data: null, error: { code, message, details, hint } };
  };
  const vuoto = (v: unknown) => (v === null || v === undefined || (Array.isArray(v) && v.length === 0) ? null : v);
  const uguale = (a: unknown, b: unknown) => {
    const x = vuoto(a);
    const y = vuoto(b);
    if (typeof x === 'number' || typeof y === 'number') return x !== null && y !== null && Number(x) === Number(y);
    return JSON.stringify(x) === JSON.stringify(y);
  };
  const esito = args.p_esito;
  if (!esito || typeof esito !== 'object' || Array.isArray(esito)) return rifiuta('RN_FORMA', 'esito');
  const richiesta = (stato.tabelle.richieste_negozi ?? []).find((r) => r.id === args.p_richiesta && r.stato === 'approvata' && r.esito == null);
  if (!richiesta) return rifiuta('RN_NON_PRESA');
  const voci = [...((args.p_prodotti as Array<{ id: string; cambi: Riga; attesi: Riga }>) ?? [])].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  let scritti = 0;
  for (const v of voci) {
    for (const chiave of new Set([...Object.keys(v.cambi), ...Object.keys(v.attesi)])) {
      if (!AMMESSE.includes(chiave)) return rifiuta('RN_COLONNA', `prodotto:${v.id}`, chiave);
    }
    for (const chiave of Object.keys(v.cambi)) if (!(chiave in v.attesi)) return rifiuta('RN_SENZA_PRIMA', `prodotto:${v.id}`, chiave);
    const riga = (stato.tabelle.products ?? []).find((p) => p.id === v.id && p.seller_id === richiesta.seller_id);
    if (!riga) return rifiuta('RN_SPARITO', `prodotto:${v.id}`);
    for (const [chiave, atteso] of Object.entries(v.attesi)) {
      if (!uguale(riga[chiave], atteso)) return rifiuta('RN_CAMBIATO', `prodotto:${v.id}`, chiave);
    }
    if (Object.keys(v.cambi).length === 0) continue;
    const err = stato.grilletto?.('products', riga, v.cambi);
    if (err) return rifiuta(err.message, `prodotto:${v.id}`, null, err.code);
    Object.assign(riga, structuredClone(v.cambi));
    scritti++;
  }
  const negozio = args.p_negozio as { cambi: Riga; attesi: Riga } | null;
  if (negozio) {
    const profilo = (stato.tabelle.profiles ?? []).find((p) => p.id === richiesta.seller_id);
    if (!profilo) return rifiuta('RN_SPARITO', 'negozio');
    if ((profilo.store_description ?? null) !== (negozio.attesi.store_description ?? null)) return rifiuta('RN_CAMBIATO', 'negozio', 'store_description');
    profilo.store_description = negozio.cambi.store_description;
  }
  richiesta.esito = structuredClone(esito);
  return { data: { prodotti: scritti, negozio: Boolean(negozio) }, error: null };
}

/** Un PostgREST finto, piccolo: filtri eq/in/is/gte veri, letture e scritture sulle righe in memoria. */
function client() {
  return {
    rpc(nome: string, args: Record<string, unknown>) {
      if (nome !== 'applica_richiesta_negozio' || stato.mancanti.includes(nome)) {
        return Promise.resolve({ data: null, error: { code: 'PGRST202', message: `Could not find the function public.${nome}` } });
      }
      const rete = { data: null, error: { code: '', message: 'TypeError: fetch failed', details: null, hint: null } };
      if (stato.rispostaPersa === 'prima') return Promise.resolve(rete);
      const fatto = applicaFinta(args);
      return Promise.resolve(stato.rispostaPersa === 'dopo' && !fatto.error ? rete : fatto);
    },
    from(tabella: string) {
      let filtri: Array<(r: Riga) => boolean> = [];
      let operazione: 'select' | 'update' | 'insert' = 'select';
      let valori: Riga | Riga[] = {};
      let conteggio = false;
      let contaAnche = false;
      let tetto: number | null = null;
      const righe = () => (stato.tabelle[tabella] ??= []);
      const mancante = () => stato.mancanti.includes(tabella);
      const errMancante = { code: 'PGRST205', message: `Could not find the table 'public.${tabella}' in the schema cache` };
      const esegui = (): { data: unknown; error: unknown; count?: number } => {
        // Come la libreria vera: un `head` su una tabella che non c'è torna SENZA errore.
        if (mancante() && operazione === 'select' && conteggio) return { data: null, error: null, count: undefined };
        if (mancante()) return { data: null, error: errMancante };
        if (operazione === 'select' && stato.letturaCheFallisce.includes(tabella)) {
          return { data: null, error: { code: '08006', message: 'connessione persa' } };
        }
        if (operazione === 'insert') {
          const nuove = (Array.isArray(valori) ? valori : [valori]).map((v) => {
            const riga: Riga = { id: `${tabella}-${++stato.sequenza}`, ...v };
            if (tabella === 'richieste_negozi') {
              riga.stato ??= 'da_fare';
              riga.creata_il ??= new Date(2026, 11, 9, 10, stato.sequenza).toISOString();
            }
            righe().push(riga);
            return riga;
          });
          return { data: nuove, error: null };
        }
        if (operazione === 'update' && stato.primaDiScrivere[tabella]) {
          const evento = stato.primaDiScrivere[tabella];
          delete stato.primaDiScrivere[tabella];
          evento();
        }
        let trovate = righe().filter((r) => filtri.every((f) => f(r)));
        if (operazione === 'update') {
          if (stato.grilletto) {
            for (const r of trovate) {
              const err = stato.grilletto(tabella, r, valori as Record<string, unknown>);
              if (err) return { data: null, error: err };
            }
          }
          for (const r of trovate) Object.assign(r, structuredClone(valori));
          return { data: trovate.map((r) => ({ ...r })), error: null };
        }
        const totale = trovate.length;
        if (tetto !== null) trovate = trovate.slice(0, tetto);
        if (conteggio) return { data: null, error: null, count: totale };
        return { data: trovate.map((r) => structuredClone(r)), error: null, ...(contaAnche ? { count: totale } : {}) };
      };
      const q = {
        select(_c = '*', opz?: { count?: string; head?: boolean }) {
          if (opz?.head) conteggio = true;
          else if (opz?.count) contaAnche = true;
          return q;
        },
        insert(v: Riga | Riga[]) { operazione = 'insert'; valori = v; return q; },
        update(v: Riga) { operazione = 'update'; valori = v; return q; },
        eq(col: string, val: unknown) { filtri = [...filtri, (r) => r[col] === val || (typeof r[col] === 'number' && Number(val) === r[col])]; return q; },
        in(col: string, vals: unknown[]) { filtri = [...filtri, (r) => vals.includes(r[col])]; return q; },
        is(col: string, val: null) { filtri = [...filtri, (r) => (val === null ? r[col] == null : r[col] === val)]; return q; },
        gte(col: string, val: string) { filtri = [...filtri, (r) => String(r[col] ?? '') >= val]; return q; },
        order() { return q; },
        limit(n: number) { tetto = n; return q; },
        single() {
          const e = esegui();
          if (e.error) return Promise.resolve(e);
          const lista = (e.data as Riga[]) ?? [];
          return Promise.resolve(lista.length === 1 ? { data: lista[0], error: null } : { data: null, error: { code: 'PGRST116', message: 'no rows' } });
        },
        maybeSingle() {
          const e = esegui();
          if (e.error) return Promise.resolve(e);
          return Promise.resolve({ data: ((e.data as Riga[]) ?? [])[0] ?? null, error: null });
        },
        then(ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) {
          return Promise.resolve(esegui()).then(ok, ko);
        },
      };
      return q;
    },
  };
}

vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => client() }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: vi.fn(async () => undefined) }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimitAsync: vi.fn(async () => ({ allowed: true, retryAfterSec: 0 })),
  getClientIp: () => '1.2.3.4',
}));
vi.mock('@/lib/api/middleware', () => {
  const avvolgi = (gestore: (ctx: Record<string, unknown>) => unknown) => (req: Request) =>
    gestore({ req, user: { id: stato.utente }, profile: { role: 'seller', is_approved: true } });
  return {
    withSellerAuth: avvolgi,
    withSellerAuthRateLimit: (_o: unknown, g: (ctx: Record<string, unknown>) => unknown) => avvolgi(g),
    withAdminAuth: avvolgi,
    withAdminAuthRateLimit: (_o: unknown, g: (ctx: Record<string, unknown>) => unknown) => avvolgi(g),
  };
});

import * as negozio from '@/app/api/seller/scrivi-all-ad/route';
import * as porta from '@/app/api/agenzia/richieste-negozi/route';
import * as pannello from '@/app/api/admin/richieste-negozi/route';

type Rotta = (req: Request) => Promise<Response>;
type Corpo = { ok: boolean; data?: Record<string, unknown> & { richieste?: Riga[] }; error?: { message: string } };

const chiama = async (rotta: unknown, url: string, corpo?: unknown, intestazioni: Record<string, string> = {}) => {
  const r = await (rotta as Rotta)(new Request(`https://mycity.example${url}`, {
    method: corpo === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-proto': 'https', ...intestazioni },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  }));
  return { status: r.status, corpo: (await r.json()) as Corpo };
};
const dalNegozio = (corpo?: unknown) => chiama(corpo === undefined ? negozio.GET : negozio.POST, '/api/seller/scrivi-all-ad', corpo);
const dallAd = (corpo?: unknown, intestazioni: Record<string, string> = { 'x-mycity-segreto': SEGRETO }) =>
  chiama(corpo === undefined ? porta.GET : porta.POST, '/api/agenzia/richieste-negozi', corpo, intestazioni);
const daNicola = (corpo?: unknown) => chiama(corpo === undefined ? pannello.GET : pannello.POST, '/api/admin/richieste-negozi', corpo);

const prodotto = (id: string, extra: Riga = {}): Riga => ({
  id, seller_id: 'negozio-1', name: 'Focaccia', description: 'Focaccia all\'olio, morbida dentro e croccante fuori.',
  price: 3.5, compare_at_price: null, unit: 'pezzo', condition: null, stock: 10, status: 'available', category_id: 'cat-botteghe',
  images: ['https://progetto.supabase.co/storage/v1/object/public/products/f.jpg'], attributes: {}, tags: [], has_variants: false,
  ...extra,
});

const PROPOSTA = {
  richiesta_id: RICHIESTA,
  riassunto: 'Porto la focaccia da 3,50 € a 4,00 €, come chiede il negozio.',
  messaggio: 'Fatto: la focaccia ora costa 4 euro. Se vuoi cambiare anche il pane, scrivimi.',
  prodotti: [{ product_id: FOCACCIA, cambia: { price: 4 } }],
};

const richiesta = (extra: Riga = {}): Riga => ({
  id: RICHIESTA, seller_id: 'negozio-1', testo: 'Metti la focaccia a 4 euro', stato: 'da_fare', proposta: null, prima: null,
  nota_ad: null, nota_nicola: null, esito: null, creata_il: '2026-12-09T09:00:00.000Z', proposta_il: null, decisa_il: null, decisa_da: null,
  ...extra,
});

/** La richiesta già preparata dall'AD, com'è salvata dalla porta. */
const inAttesa = (extra: Riga = {}) =>
  richiesta({
    stato: 'in_attesa',
    proposta: { riassunto: PROPOSTA.riassunto, messaggio: PROPOSTA.messaggio, prodotti: PROPOSTA.prodotti },
    prima: { prodotti: { [FOCACCIA]: { price: 3.5 } } },
    proposta_il: '2026-12-09T10:00:00.000Z',
    ...extra,
  });

const tab = (nome: string) => stato.tabelle[nome] ?? [];
const laFocaccia = () => tab('products').find((p) => p.id === FOCACCIA)!;
const laRichiesta = () => tab('richieste_negozi').find((r) => r.id === RICHIESTA)!;

beforeEach(() => {
  stato.tabelle = {
    products: [prodotto(FOCACCIA), prodotto(PANE, { name: 'Pane di semola', price: 2.8 }), prodotto(ALTRUI, { seller_id: 'negozio-2', name: 'Torta' })],
    profiles: [
      { id: 'negozio-1', store_name: 'Forno Bianchi', full_name: 'Mario Bianchi', store_description: 'Un forno di quartiere dal 1980.' },
      { id: 'negozio-2', store_name: 'Pasticceria Rossi', full_name: null, store_description: null },
    ],
    categories: [{ id: 'cat-botteghe', name: 'Botteghe', slug: 'botteghe', parent_id: null, richiede_dichiarazioni_alimentari: false }],
    orders: [
      { seller_id: 'negozio-1', total_price: 12, delivery_status: 'DELIVERED', created_at: new Date().toISOString() },
      { seller_id: 'negozio-1', total_price: 8.5, delivery_status: 'DELIVERED', created_at: new Date().toISOString() },
      { seller_id: 'negozio-1', total_price: 5, delivery_status: 'CANCELED', created_at: new Date().toISOString() },
      { seller_id: 'negozio-2', total_price: 99, delivery_status: 'DELIVERED', created_at: new Date().toISOString() },
    ],
    richieste_negozi: [],
    notifications: [],
  };
  stato.mancanti = [];
  stato.utente = 'negozio-1';
  stato.sequenza = 0;
  stato.primaDiScrivere = {};
  stato.grilletto = null;
  stato.ultimaRpc = null;
  stato.rispostaPersa = null;
  stato.letturaCheFallisce = [];
  vi.stubEnv('SCHEDE_DALLE_FOTO_SEGRETO', SEGRETO);
});

describe('il negozio scrive all\'AD', () => {
  it('nasce una richiesta «da_fare» del negozio collegato', async () => {
    const r = await dalNegozio({ testo: '  Metti la focaccia a 4 euro  ' });
    expect(r.status).toBe(201);
    expect(tab('richieste_negozi')).toHaveLength(1);
    expect(tab('richieste_negozi')[0]).toMatchObject({ seller_id: 'negozio-1', testo: 'Metti la focaccia a 4 euro', stato: 'da_fare' });
  });

  it('un corpo col negozio di un altro non passa', async () => {
    const r = await dalNegozio({ testo: 'Metti la torta a 1 euro', seller_id: 'negozio-2' });
    expect(r.status).toBe(400);
    expect(tab('richieste_negozi')).toHaveLength(0);
  });

  it('con cinque richieste aperte la sesta aspetta', async () => {
    stato.tabelle.richieste_negozi = [0, 1, 2, 3, 4].map((i) => richiesta({ id: `r-${i}`, stato: i % 2 ? 'in_attesa' : 'da_fare' }));
    const r = await dalNegozio({ testo: 'Un\'altra cosa ancora' });
    expect(r.status).toBe(409);
    expect(tab('richieste_negozi')).toHaveLength(5);
  });

  it('senza la migrazione la pagina dice «non attiva» e non parte niente', async () => {
    stato.mancanti = ['richieste_negozi'];
    expect((await dalNegozio({ testo: 'Metti la focaccia a 4 euro' })).status).toBe(503);
    const g = await dalNegozio();
    expect(g.status).toBe(200);
    expect(g.corpo.data?.attiva).toBe(false);
  });

  it('il negozio vede solo le sue, e il messaggio dell\'AD solo dopo il sì di Nicola', async () => {
    stato.tabelle.richieste_negozi = [
      inAttesa(),
      richiesta({ id: 'r-ok', stato: 'approvata', proposta: inAttesa().proposta, esito: { cambiati: ['Focaccia: prezzo 3,50 € → 4,00 €'], non_entrati: [] } }),
      richiesta({ id: 'r-no', stato: 'scartata', nota_nicola: 'Il prezzo lo cambi tu: è un aumento grande.' }),
      richiesta({ id: 'r-altro', seller_id: 'negozio-2' }),
    ];
    const g = await dalNegozio();
    const righe = g.corpo.data!.richieste!;
    expect(righe.map((r) => r.id)).toEqual([RICHIESTA, 'r-ok', 'r-no']);
    expect(righe[0]).toMatchObject({ stato: 'in_attesa', messaggio: null, cambiati: [] });
    expect(righe[1]).toMatchObject({ messaggio: PROPOSTA.messaggio, cambiati: ['Focaccia: prezzo 3,50 € → 4,00 €'] });
    expect(righe[2]).toMatchObject({ nota: 'Il prezzo lo cambi tu: è un aumento grande.' });
  });
});

describe('la porta dell\'AD', () => {
  it('è chiusa senza chiave, rifiuta la chiave sbagliata, entra con quella giusta anche dal proxy', async () => {
    vi.stubEnv('SCHEDE_DALLE_FOTO_SEGRETO', '');
    expect((await dallAd()).status).toBe(503);
    vi.stubEnv('SCHEDE_DALLE_FOTO_SEGRETO', SEGRETO);
    expect((await dallAd(undefined, { 'x-mycity-segreto': 'sbagliato-sbagliato-sbagliato' })).status).toBe(401);
    expect((await dallAd(undefined, { 'x-mycity-secret': SEGRETO })).status).toBe(200);
  });

  it('dà solo le richieste da fare, coi prodotti e i numeri di quel negozio', async () => {
    stato.tabelle.richieste_negozi = [richiesta(), inAttesa({ id: 'r-pronta' })];
    const g = await dallAd();
    expect(g.status).toBe(200);
    const richieste = g.corpo.data!.richieste as Array<Record<string, unknown>>;
    expect(richieste.map((r) => r.richiesta_id)).toEqual([RICHIESTA]);
    expect(richieste[0].negozio).toBe('Forno Bianchi');
    const prodotti = richieste[0].prodotti as Array<Record<string, unknown>>;
    expect(prodotti.map((p) => p.product_id).sort()).toEqual([FOCACCIA, PANE].sort());
    expect(richieste[0].numeri_ultimi_30_giorni).toMatchObject({ ordini: 3, consegnati: 2, annullati: 1, totale_consegnati_euro: 20.5 });
  });

  it('il lavoro valido passa «in_attesa» con la fotografia, e la vetrina non cambia', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd(PROPOSTA);
    expect(r.status).toBe(200);
    expect(laRichiesta()).toMatchObject({ stato: 'in_attesa', prima: { prodotti: { [FOCACCIA]: { price: 3.5 } } } });
    expect(laFocaccia().price).toBe(3.5);
  });

  it('un prodotto di un altro negozio torna all\'AD', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: ALTRUI, cambia: { price: 1 } }] });
    expect(r.status).toBe(400);
    expect(laRichiesta().stato).toBe('da_fare');
    expect(tab('products').find((p) => p.id === ALTRUI)!.price).toBe(3.5);
  });

  it('un prezzo che si sposta più del 30% torna all\'AD col motivo', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { price: 6 } }] });
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toMatch(/oltre il 30%/);
    expect(laRichiesta().stato).toBe('da_fare');
  });

  it('gli allergeni non sono un campo dell\'AD', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { attributes: { allergeni: 'glutine' } } }] });
    expect(r.status).toBe(400);
    expect(laRichiesta().stato).toBe('da_fare');
  });

  it('una modifica che non cambia niente torna all\'AD', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { price: 3.5 } }] });
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toMatch(/non cambia niente/);
  });

  it('una richiesta già preparata non si riscrive', async () => {
    stato.tabelle.richieste_negozi = [inAttesa()];
    expect((await dallAd(PROPOSTA)).status).toBe(409);
  });

  it('una domanda sui numeri passa con la sola risposta', async () => {
    stato.tabelle.richieste_negozi = [richiesta({ testo: 'Come sono andate le vendite?' })];
    const r = await dallAd({ richiesta_id: RICHIESTA, riassunto: 'Rispondo sui numeri del mese.', messaggio: 'Nel mese hai 2 ordini consegnati, per 20,50 €.' });
    expect(r.status).toBe(200);
    expect(r.corpo.data?.soloRisposta).toBe(true);
    expect(laRichiesta().stato).toBe('in_attesa');
  });
});

describe('Nicola decide', () => {
  it('vede cosa cambia, prima → dopo, e il messaggio per il negozio', async () => {
    stato.tabelle.richieste_negozi = [inAttesa()];
    const g = await daNicola();
    const r = (g.corpo.data!.richieste as Array<Record<string, unknown>>)[0];
    expect(r).toMatchObject({ negozio: 'Forno Bianchi', messaggio: PROPOSTA.messaggio, problemi: [], cambiatoNelFrattempo: [] });
    const cambi = (r.prodotti as Array<{ cambi: Array<Record<string, string>> }>)[0].cambi;
    expect(cambi).toHaveLength(1);
    expect(cambi[0].campo).toBe('Prezzo');
    expect(cambi[0].prima.replace(/\s/g, ' ')).toMatch(/3,50/);
    expect(cambi[0].dopo.replace(/\s/g, ' ')).toMatch(/4,00/);
  });

  it('«approva» mette il lavoro nella vetrina e manda il messaggio al negozio', async () => {
    stato.tabelle.richieste_negozi = [inAttesa()];
    const r = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(r.status).toBe(200);
    expect(laFocaccia().price).toBe(4);
    expect(laRichiesta()).toMatchObject({ stato: 'approvata', decisa_da: 'negozio-1' });
    expect((laRichiesta().esito as { cambiati: string[] }).cambiati[0]).toMatch(/^Focaccia: prezzo/);
    expect(tab('notifications')).toHaveLength(1);
    expect(tab('notifications')[0]).toMatchObject({ user_id: 'negozio-1', body: PROPOSTA.messaggio, link: '/seller/scrivi-all-ad' });
  });

  it('due «approva» di fila: il secondo trova la richiesta già decisa', async () => {
    stato.tabelle.richieste_negozi = [inAttesa()];
    expect((await daNicola({ id: RICHIESTA, azione: 'approva' })).status).toBe(200);
    expect((await daNicola({ id: RICHIESTA, azione: 'approva' })).status).toBe(409);
    expect(tab('notifications')).toHaveLength(1);
  });

  it('se il negozio ha cambiato il prezzo dopo la proposta, il lavoro non si scrive sopra', async () => {
    stato.tabelle.richieste_negozi = [inAttesa()];
    laFocaccia().price = 3.8;
    const r = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(r.status).toBe(409);
    expect(laFocaccia().price).toBe(3.8);
    expect(laRichiesta().stato).toBe('in_attesa');
  });

  it('se il negozio salva proprio fra la lettura e la scrittura, niente si scrive e la richiesta torna in attesa', async () => {
    stato.tabelle.richieste_negozi = [inAttesa()];
    stato.primaDiScrivere.products = () => { laFocaccia().price = 3.9; };
    const r = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(r.status).toBe(409);
    expect(laFocaccia().price).toBe(3.9);
    expect(laRichiesta().stato).toBe('in_attesa');
    expect(tab('notifications')).toHaveLength(0);
  });

  it('«scarta» con una nota: la vetrina non cambia e il negozio la legge', async () => {
    stato.tabelle.richieste_negozi = [inAttesa()];
    const r = await daNicola({ id: RICHIESTA, azione: 'scarta', nota: 'Il prezzo nuovo mettilo tu dalla scheda.' });
    expect(r.status).toBe(200);
    expect(laFocaccia().price).toBe(3.5);
    expect(laRichiesta()).toMatchObject({ stato: 'scartata', nota_nicola: 'Il prezzo nuovo mettilo tu dalla scheda.' });
    expect(String(tab('notifications')[0].body)).toContain('Il prezzo nuovo mettilo tu dalla scheda.');
  });

  it('«rimanda» vuole la nota, e l\'AD rivede la richiesta con la proposta di prima', async () => {
    stato.tabelle.richieste_negozi = [inAttesa()];
    expect((await daNicola({ id: RICHIESTA, azione: 'rimanda' })).status).toBe(400);
    expect(laRichiesta().stato).toBe('in_attesa');
    const r = await daNicola({ id: RICHIESTA, azione: 'rimanda', nota: 'Metti 3,90, non 4.' });
    expect(r.status).toBe(200);
    expect(laRichiesta()).toMatchObject({ stato: 'da_fare', nota_nicola: 'Metti 3,90, non 4.' });
    expect(laFocaccia().price).toBe(3.5);
    const g = await dallAd();
    const rivista = (g.corpo.data!.richieste as Array<Record<string, unknown>>)[0];
    expect(rivista).toMatchObject({ nota_di_nicola: 'Metti 3,90, non 4.' });
    expect((rivista.proposta_precedente as { riassunto: string }).riassunto).toBe(PROPOSTA.riassunto);
  });

  it('la descrizione del negozio riscritta entra nel profilo', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    const nuova = 'Forno di quartiere dal 1980: pane, focacce e dolci fatti ogni mattina.';
    expect((await dallAd({ ...PROPOSTA, prodotti: [], negozio: { store_description: nuova } })).status).toBe(200);
    expect((await daNicola({ id: RICHIESTA, azione: 'approva' })).status).toBe(200);
    expect(tab('profiles').find((p) => p.id === 'negozio-1')!.store_description).toBe(nuova);
  });

  it('la sola risposta: approvata, messaggio al negozio, nessun prodotto cambia', async () => {
    stato.tabelle.richieste_negozi = [richiesta({ testo: 'Come sono andate le vendite?' })];
    const messaggio = 'Nel mese hai 2 ordini consegnati, per 20,50 €.';
    await dallAd({ richiesta_id: RICHIESTA, riassunto: 'Rispondo sui numeri.', messaggio });
    const prima = structuredClone(tab('products'));
    const r = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(r.status).toBe(200);
    expect(tab('products')).toEqual(prima);
    expect(laRichiesta().stato).toBe('approvata');
    expect(tab('notifications')[0].body).toBe(messaggio);
    // Anche senza prodotti cambiati l'esito è scritto, e il negozio legge «Fatto» col messaggio dell'AD.
    stato.utente = 'negozio-1';
    const sua = ((await dalNegozio()).corpo.data as { richieste: Array<{ id: string; stato: string; messaggio: string | null; decisaIl: string | null }> })
      .richieste.find((x) => x.id === RICHIESTA)!;
    expect(sua).toMatchObject({ stato: 'approvata', messaggio });
    expect(sua.decisaIl).not.toBeNull();
  });
});

const R2 = '99999999-2222-4333-8444-666666666666';

describe('ogni campo chiesto entra, o il lavoro torna all\'AD', () => {
  it('prodotto a varianti con prezzo e disponibilità insieme: 400, non «fatto» per metà', async () => {
    laFocaccia().has_variants = true;
    stato.tabelle.richieste_negozi = [richiesta({ testo: 'Focaccia a 4 euro e ne ho 5' })];
    const r = await dallAd({ ...PROPOSTA, messaggio: 'Fatto: focaccia a 4 euro e 5 pezzi disponibili.', prodotti: [{ product_id: FOCACCIA, cambia: { price: 4, stock: 5 } }] });
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toMatch(/varianti/);
    expect(laRichiesta().stato).toBe('da_fare');
  });

  it('sottocategoria senza la sua categoria, insieme al prezzo: 400 col motivo', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { price: 4, subcategory_name: 'Focacce' } }] });
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toMatch(/categoria principale/);
    expect(laRichiesta().stato).toBe('da_fare');
  });

  it('un campo già uguale accanto a uno che cambia non è un problema', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { price: 4, name: laFocaccia().name as string } }] });
    expect(r.status).toBe(200);
  });

  it('un prezzo sopra il prezzo pieno barrato del negozio torna all\'AD, non cade all\'«Approva»', async () => {
    laFocaccia().compare_at_price = 4;
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { price: 4.2 } }] });
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toMatch(/prezzo pieno barrato/);
    expect(laRichiesta().stato).toBe('da_fare');
    expect((await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { price: 3.9 } }] })).status).toBe(200);
  });

  it('i numeri dei 30 giorni non contano un pagamento fallito, come la pagella', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    stato.tabelle.orders = [
      { id: 'o-1', seller_id: 'negozio-1', total_price: 10, delivery_status: 'DELIVERED', payment_status: 'PAID', created_at: new Date().toISOString() },
      { id: 'o-2', seller_id: 'negozio-1', total_price: 50, delivery_status: null, payment_status: 'FAILED', created_at: new Date().toISOString() },
    ];
    const rr = (await dallAd()).corpo.data!.richieste as Array<{ numeri_ultimi_30_giorni: { ordini: number; consegnati: number } }>;
    expect(rr[0].numeri_ultimi_30_giorni).toMatchObject({ ordini: 1, consegnati: 1 });
  });
});

describe('i casi del collaudo: ogni barriera ha la sua prova', () => {
  it('K7 prodotto di un altro negozio DENTRO la banda: la porta lo rifiuta', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: ALTRUI, cambia: { price: 3.6 } }] });
    expect(r.status).toBe(400);
    expect(laRichiesta().stato).toBe('da_fare');
  });

  it('K78 proposta salvata su un prodotto di un altro negozio: «approva» non lo scrive', async () => {
    stato.tabelle.richieste_negozi = [inAttesa({ proposta: { riassunto: 'x x x', messaggio: 'y y y', prodotti: [{ product_id: ALTRUI, cambia: { price: 3.6 } }] }, prima: { prodotti: { [ALTRUI]: { price: 3.5 } } } })];
    await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(tab('products').find((p) => p.id === ALTRUI)!.price).toBe(3.5);
  });

  it('K10 il prezzo pieno barrato (anche null, «togli lo sconto») non passa', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    laFocaccia().compare_at_price = 5;
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { price: 4, compare_at_price: null } }] });
    expect(r.status).toBe(400);
  });

  it('K11 una caratteristica qualsiasi non è un campo dell\'AD (insieme al prezzo)', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { price: 4, attributes: { allergeni: 'glutine' } } }] });
    expect(r.status).toBe(400);
  });

  it('K16 «available» su un prodotto senza foto torna all\'AD', async () => {
    laFocaccia().status = 'draft';
    laFocaccia().images = [];
    stato.tabelle.richieste_negozi = [richiesta()];
    expect((await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { status: 'available' } }] })).status).toBe(400);
  });

  it('K18 il negozio toglie la foto dopo la proposta «available»: approva non lo mette in vetrina', async () => {
    // Un oggetto, non un alimento: una «Focaccia» in «Botteghe» la ferma già il controllo della categoria (10/12).
    Object.assign(laFocaccia(), { status: 'draft', name: 'Tagliere di noce' });
    stato.tabelle.richieste_negozi = [richiesta()];
    expect((await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { status: 'available' } }] })).status).toBe(200);
    laFocaccia().images = [];
    const a = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(a.status).toBe(400);
    expect(laFocaccia().status).toBe('draft');
    expect(laRichiesta().stato).toBe('in_attesa');
  });

  it('K19 due giri dell\'AD in corsa sulla stessa richiesta: il secondo non riscrive la proposta', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    stato.primaDiScrivere.richieste_negozi = () => { Object.assign(laRichiesta(), { stato: 'in_attesa', proposta: { riassunto: 'primo giro', messaggio: 'm m m', prodotti: [] } }); };
    const r = await dallAd(PROPOSTA);
    expect(r.status).toBe(409);
    expect((laRichiesta().proposta as { riassunto: string }).riassunto).toBe('primo giro');
  });

  it('K21 campo uguale alla proposta quando l\'AD propone, cambiato dal negozio dopo: non si scrive sopra', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    expect((await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { price: 4, name: 'Focaccia' } }] })).status).toBe(200);
    laFocaccia().name = 'Focaccia genovese';
    const a = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(a.status).toBe(409);
    expect(laFocaccia().name).toBe('Focaccia genovese');
  });

  it('K23 la nota del «rimanda» non arriva al negozio', async () => {
    stato.tabelle.richieste_negozi = [inAttesa()];
    await daNicola({ id: RICHIESTA, azione: 'rimanda', nota: 'Nota interna per AD.' });
    expect(JSON.stringify((await dalNegozio()).corpo)).not.toContain('Nota interna');
  });

  it('K24 tabella mancante: Admin «non attiva», porta 503 col messaggio della migrazione', async () => {
    stato.mancanti = ['richieste_negozi'];
    expect((await daNicola()).corpo.data?.attiva).toBe(false);
    expect((await dallAd()).corpo.error?.message).toMatch(/999zs/);
  });

  it('K31 descrizione del negozio cambiata dal negozio dopo la proposta: non si scrive sopra', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    const nuova = 'Forno di quartiere dal 1980: pane, focacce e dolci fatti ogni mattina.';
    expect((await dallAd({ ...PROPOSTA, prodotti: [], negozio: { store_description: nuova } })).status).toBe(200);
    tab('profiles').find((p) => p.id === 'negozio-1')!.store_description = 'La scrive il negozio adesso.';
    const a = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(a.status).toBe(409);
    expect(tab('profiles').find((p) => p.id === 'negozio-1')!.store_description).toBe('La scrive il negozio adesso.');
  });

  it('K30 descrizione del negozio cambiata fra lettura e scrittura: non si scrive sopra', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    const nuova = 'Forno di quartiere dal 1980: pane, focacce e dolci fatti ogni mattina.';
    expect((await dallAd({ ...PROPOSTA, prodotti: [], negozio: { store_description: nuova } })).status).toBe(200);
    stato.primaDiScrivere.profiles = () => { tab('profiles').find((p) => p.id === 'negozio-1')!.store_description = 'Adesso.'; };
    await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(tab('profiles').find((p) => p.id === 'negozio-1')!.store_description).toBe('Adesso.');
  });

  it('K35 solo disponibilità su un prodotto a varianti: torna all\'AD col motivo giusto', async () => {
    laFocaccia().has_variants = true;
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { stock: 5 } }] });
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toMatch(/varianti/);
  });

  it('K6 porta GET con due negozi: nessun prodotto dell\'altro', async () => {
    stato.tabelle.richieste_negozi = [richiesta(), richiesta({ id: R2, seller_id: 'negozio-2', creata_il: '2026-12-09T09:30:00.000Z' })];
    const rr = (await dallAd()).corpo.data!.richieste as Array<Record<string, unknown>>;
    expect((rr[0].prodotti as Array<{ product_id: string }>).map((p) => p.product_id)).not.toContain(ALTRUI);
    expect((rr[1].prodotti as Array<{ product_id: string }>).map((p) => p.product_id)).toEqual([ALTRUI]);
  });

  it('K36 prezzo «3.50» dal database e proposta 3,50: non cambia niente', async () => {
    laFocaccia().price = '3.50';
    stato.tabelle.richieste_negozi = [richiesta()];
    expect((await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { price: 3.5 } }] })).status).toBe(400);
  });
});

// ─── I casi del ricollaudo: la categoria, le sorelle del campo che sparisce, la radice degli alimentari ───
const ALIM = { id: 'cat-alim', name: 'Alimentari', slug: 'alimentari', parent_id: null, richiede_dichiarazioni_alimentari: true };
const PANE_C = { id: 'cat-pane', name: 'Pane', slug: 'pane', parent_id: 'cat-alim', richiede_dichiarazioni_alimentari: null };
const CERAM = { id: 'cat-ceram', name: 'Ceramiche', slug: 'ceramiche', parent_id: 'cat-botteghe', richiede_dichiarazioni_alimentari: null };
const DICH = { allergeni: 'glutine', ingredienti: 'farina, acqua, olio' };
const conAlberi = () => { stato.tabelle.categories.push(ALIM, PANE_C, CERAM); };

/** Porta → (se 200) cosa vede Nicola → approva → cosa c'è in vetrina e cosa legge il negozio. */
async function giro(etichetta: string, cambia: Record<string, unknown>, messaggio = 'Fatto: come mi hai chiesto.') {
  stato.tabelle.richieste_negozi = [richiesta()];
  const r = await dallAd({ ...PROPOSTA, messaggio, prodotti: [{ product_id: FOCACCIA, cambia }] });
  const out: Record<string, unknown> = { etichetta, porta: r.status, portaMsg: r.corpo.error?.message ?? null };
  if (r.status === 200) {
    const g = await daNicola();
    const rr = (g.corpo.data?.richieste ?? []) as Array<Record<string, unknown>>;
    out.nicolaVede = rr[0]?.prodotti;
    out.nicolaProblemi = rr[0]?.problemi;
    const a = await daNicola({ id: RICHIESTA, azione: 'approva' });
    out.approva = a.status;
    out.approvaCorpo = a.corpo.data ?? a.corpo.error;
    const f = laFocaccia();
    out.vetrina = { price: f.price, stock: f.stock, status: f.status, category_id: f.category_id, tags: f.tags, unit: f.unit, name: f.name };
    out.notifica = tab('notifications')[0]?.body ?? null;
  }
  return out;
}

describe('ogni campo chiesto entra, o il lavoro torna all\'AD: le sorelle (ricollaudo)', () => {
  it('R1 varianti: prezzo + disponibilità → 400', async () => {
    laFocaccia().has_variants = true;
    const o = await giro('R1', { price: 4, stock: 5 }, 'Fatto: focaccia a 4 euro e 5 pezzi disponibili.');
    expect(o.porta).toBe(400);
  });
  it('R1b varianti: prezzo + disponibilità illimitata → 400', async () => {
    laFocaccia().has_variants = true;
    const o = await giro('R1b', { price: 4, unlimited_stock: true });
    expect(o.porta).toBe(400);
  });
  it('R1c varianti: esaurito → stock 5 + in vetrina → 400', async () => {
    laFocaccia().has_variants = true;
    laFocaccia().status = 'sold';
    laFocaccia().stock = 0;
    const o = await giro('R1c', { stock: 5, status: 'available' });
    expect(o.porta).toBe(400);
  });
  it('R2 sottocategoria senza categoria, insieme al prezzo → 400', async () => {
    const o = await giro('R2', { price: 4, subcategory_name: 'Focacce' });
    expect(o.porta).toBe(400);
  });
  it('R3 SORELLA: prodotto senza categoria, sottocategoria che non c\'è (botteghe) → 400 o Nicola la vede', async () => {
    conAlberi();
    Object.assign(laFocaccia(), { category_id: null, status: 'draft' });
    const o = await giro('R3', { category_slug: 'botteghe', subcategory_name: 'Ceramica' }, 'Fatto: la focaccia ora è in Botteghe › Ceramica.');
    expect(o.porta).toBe(400);
  });
  it('R3b SORELLA: come R3 ma insieme al prezzo', async () => {
    conAlberi();
    Object.assign(laFocaccia(), { category_id: null, status: 'draft' });
    const o = await giro('R3b', { price: 4, category_slug: 'botteghe', subcategory_name: 'Ceramica' }, 'Fatto: 4 euro e categoria Botteghe › Ceramica.');
    expect(o.porta).toBe(400);
  });
  it('R3c SORELLA: alimentari, sottocategoria sbagliata, prodotto senza categoria (bozza)', async () => {
    conAlberi();
    Object.assign(laFocaccia(), { category_id: null, status: 'draft', attributes: DICH });
    const o = await giro('R3c', { category_slug: 'alimentari', subcategory_name: 'Focacce' }, 'Fatto: messa in Alimentari › Focacce.');
    expect(o.porta).toBe(400);
  });
  it('R3d SORELLA: categoria che non esiste più fra le categorie (prodotto con category_id orfano)', async () => {
    conAlberi();
    Object.assign(laFocaccia(), { category_id: 'cat-cancellata', status: 'draft' });
    const o = await giro('R3d', { category_slug: 'botteghe', subcategory_name: 'Ceramica' });
    expect(o.porta).toBe(400);
  });
  it('R4 caso normale: categoria già quella (prodotto in Alimentari › Pane, slug alimentari) + prezzo → 200', async () => {
    conAlberi();
    Object.assign(laFocaccia(), { category_id: 'cat-pane', attributes: DICH });
    const o = await giro('R4', { price: 4, category_slug: 'alimentari' }, 'Fatto: focaccia a 4 euro.');
    expect(o.porta).toBe(200);
    expect(o.vetrina).toMatchObject({ price: 4, category_id: 'cat-pane' });
  });
  it('R4b sola categoria già quella → 400 con motivo «non cambia niente»', async () => {
    conAlberi();
    Object.assign(laFocaccia(), { category_id: 'cat-pane', attributes: DICH });
    const o = await giro('R4b', { category_slug: 'alimentari' });
    expect(o.porta).toBe(400);
    expect(String(o.portaMsg)).toMatch(/non cambia niente|già/);
  });
  it('R5a già illimitato + prezzo → 200', async () => {
    laFocaccia().stock = null;
    const o = await giro('R5a', { price: 4, unlimited_stock: true });
    expect(o.porta).toBe(200);
    expect(o.approva).toBe(200);
  });
  it('R5b stock uguale + prezzo → 200', async () => {
    const o = await giro('R5b', { price: 4, stock: 10 });
    expect(o.porta).toBe(200);
    expect(o.approva).toBe(200);
  });
  it('R5c stato uguale + prezzo → 200', async () => {
    const o = await giro('R5c', { price: 4, status: 'available' });
    expect(o.porta).toBe(200);
  });
  it('R5d unità uguale + prezzo → 200', async () => {
    const o = await giro('R5d', { price: 4, unit: 'pezzo' });
    expect(o.porta).toBe(200);
  });
  it('R5e tag uguali dopo la normalizzazione + prezzo → 200', async () => {
    laFocaccia().tags = ['dolci'];
    const o = await giro('R5e', { price: 4, tags: ['Dolci ,'] });
    expect(o.porta).toBe(200);
  });
  it('R5f categoria+sottocategoria uguali + prezzo → 200', async () => {
    conAlberi();
    Object.assign(laFocaccia(), { category_id: 'cat-ceram' });
    const o = await giro('R5f', { price: 4, category_slug: 'botteghe', subcategory_name: 'Ceramiche' });
    expect(o.porta).toBe(200);
    expect(o.approva).toBe(200);
  });
  it('R5g descrizione uguale + prezzo → 200', async () => {
    const o = await giro('R5g', { price: 4, description: laFocaccia().description as string });
    expect(o.porta).toBe(200);
  });
  it('R5h sottocategoria trovata, prodotto senza categoria → 200 e entra la sottocategoria', async () => {
    conAlberi();
    // Un piatto, non la focaccia: un alimento messo dall'AD in «Ceramiche» lo ferma il controllo della categoria (10/12).
    Object.assign(laFocaccia(), { category_id: null, status: 'draft', name: 'Piatto in ceramica' });
    const o = await giro('R5h', { category_slug: 'botteghe', subcategory_name: 'ceramiche' });
    expect(o.porta).toBe(200);
    expect((o.vetrina as Record<string, unknown>).category_id).toBe('cat-ceram');
  });
  it('R6 sola risposta → 200 e approvabile', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [] });
    expect(r.status).toBe(200);
    expect((await daNicola({ id: RICHIESTA, azione: 'approva' })).status).toBe(200);
  });
  it('R7 tag che si svuotano dopo la pulizia (",") + prezzo, prodotto con tag', async () => {
    laFocaccia().tags = ['dolci'];
    const o = await giro('R7', { price: 4, tags: [','] }, 'Fatto: focaccia a 4 euro.');
    expect(o.porta).toBe(400);
    expect(String(o.portaMsg)).toMatch(/parole chiave/);
  });
  it('R8 tag [] su prodotto con tag null', async () => {
    laFocaccia().tags = null;
    const o = await giro('R8', { tags: [] }, 'Fatto: ho tolto le parole chiave.');
    expect(o.porta).toBe(400);
    expect(String(o.portaMsg)).toMatch(/non cambia niente/);
  });
  it('R9 prezzo 3.501 su 3,50', async () => {
    const o = await giro('R9', { price: 3.501 }, 'Fatto: prezzo aggiornato.');
    expect(o.porta).toBe(400);
    expect(String(o.portaMsg)).toMatch(/due decimali/);
  });
  it('R10 il negozio mette le varianti dopo la proposta di disponibilità → approva 400, niente scritto', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    expect((await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { price: 4, stock: 5 } }] })).status).toBe(200);
    laFocaccia().has_variants = true;
    const a = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(a.status).toBe(400);
    expect(laFocaccia()).toMatchObject({ price: 3.5, stock: 10 });
    expect(laRichiesta().stato).toBe('in_attesa');
  });
  it('R11 categoria che non esiste + prezzo → 400', async () => {
    const o = await giro('R11', { price: 4, category_slug: 'panetteria' });
    expect(o.porta).toBe(400);
  });
  it('R12 Nicola GET: i problemi calcolati all\'approvazione per una riga salvata prima della riparazione', async () => {
    laFocaccia().has_variants = true;
    stato.tabelle.richieste_negozi = [inAttesa({ proposta: { riassunto: 'x x x', messaggio: 'Fatto: 4 euro e 5 pezzi.', prodotti: [{ product_id: FOCACCIA, cambia: { price: 4, stock: 5 } }] } })];
    const g = await daNicola();
    const rr = (g.corpo.data?.richieste ?? []) as Array<Record<string, unknown>>;
    expect(rr[0]?.problemi).toEqual(expect.arrayContaining([expect.stringMatching(/varianti/)]));
    const a = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(a.status).toBe(400);
    expect(laFocaccia().price).toBe(3.5);
  });
});

describe('la sola radice «Alimentari» non passa (CUC-R04-001)', () => {
  it('R13 bozza senza categoria, solo category_slug alimentari → 400 «Scegli la sottocategoria»', async () => {
    conAlberi();
    Object.assign(laFocaccia(), { category_id: null, status: 'draft', attributes: DICH });
    const o = await giro('R13', { category_slug: 'alimentari' }, 'Fatto: messa negli alimentari.');
    expect(o.porta).toBe(400);
  });
  it('R13b prodotto IN VENDITA in Botteghe spostato su alimentari (senza sottocategoria) → 400', async () => {
    conAlberi();
    Object.assign(laFocaccia(), { category_id: 'cat-botteghe', status: 'available', attributes: DICH });
    const o = await giro('R13b', { category_slug: 'alimentari' }, 'Fatto: la focaccia ora è negli alimentari.');
    expect(o.porta).toBe(400);
    expect((o.vetrina as Record<string, unknown> | undefined)?.category_id).not.toBe('cat-alim');
  });
});

// ─── I casi del terzo collaudo: il prodotto tolto dallo staff, il servizio, i centesimi, la radice degli alimentari ───
const MSG_TOLTO = 'Questo prodotto è stato tolto dalla vetrina dopo una segnalazione accolta: può rimetterlo in vendita solo lo staff di MyCity.';
/** Come migrations/999k: «in vetrina» rifiutato per chiunque su un prodotto tolto dallo staff. */
const grillettoTolto = () => {
  stato.grilletto = (tabella, r, v) =>
    tabella === 'products' && r.tolto_dallo_staff_at != null && ('status' in v ? v.status : r.status) === 'available'
      ? { code: '23514', message: MSG_TOLTO }
      : null;
};

describe('il terzo collaudo: ogni lavoro valido entra intero, gli altri tornano all\'AD', () => {
  it('un prodotto tolto dallo staff non torna in vetrina da qui: 400 col motivo', async () => {
    grillettoTolto();
    Object.assign(laFocaccia(), { status: 'draft', tolto_dallo_staff_at: '2026-12-01T10:00:00.000Z' });
    const o = await giro('C1', { status: 'available' }, 'Fatto: la focaccia è di nuovo in vetrina.');
    expect(o.porta).toBe(400);
    expect(String(o.portaMsg)).toMatch(/staff/);
  });

  it('tolto dallo staff insieme a un altro prodotto: niente metà lavoro, torna tutto all\'AD', async () => {
    grillettoTolto();
    Object.assign(laFocaccia(), { status: 'draft', tolto_dallo_staff_at: '2026-12-01T10:00:00.000Z' });
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({
      ...PROPOSTA,
      messaggio: 'Fatto: la focaccia è di nuovo in vetrina e il pane costa 3 euro.',
      prodotti: [
        { product_id: FOCACCIA, cambia: { status: 'available' } },
        { product_id: PANE, cambia: { price: 3 } },
      ],
    });
    expect(r.status).toBe(400);
    expect(laRichiesta().stato).toBe('da_fare');
  });

  it('la porta mostra all\'AD che il prodotto è tolto dallo staff, e che un servizio non ha disponibilità', async () => {
    Object.assign(laFocaccia(), { status: 'draft', tolto_dallo_staff_at: '2026-12-01T10:00:00.000Z' });
    Object.assign(tab('products').find((p) => p.id === PANE)!, { tipo: 'servizio' });
    stato.tabelle.richieste_negozi = [richiesta()];
    const rr = (await dallAd()).corpo.data!.richieste as Array<{ prodotti: Array<{ product_id: string; stato: string; disponibilita: string }> }>;
    expect(rr[0].prodotti.find((p) => p.product_id === FOCACCIA)!.stato).toMatch(/staff/);
    expect(rr[0].prodotti.find((p) => p.product_id === PANE)!.disponibilita).toBe('servizio');
  });

  it('un servizio non prende una disponibilità', async () => {
    Object.assign(laFocaccia(), { tipo: 'servizio', stock: null, name: 'Taglio donna' });
    const o = await giro('C4', { stock: 5 });
    expect(o.porta).toBe(400);
    expect(String(o.portaMsg)).toMatch(/servizio/);
  });

  it('1,1 × 3 su un prodotto già a 3,30 non è un lavoro', async () => {
    laFocaccia().price = 3.3;
    const o = await giro('C3', { price: 1.1 * 3 });
    expect(o.porta).toBe(400);
    expect(String(o.portaMsg)).toMatch(/non cambia niente/);
  });

  it('prezzi veri a due decimali passano (4,10 · 19,99 · 0,29 su 0,30)', async () => {
    expect((await giro('A13a', { price: 4.1 })).porta).toBe(200);
    laFocaccia().price = 17;
    expect((await giro('A13b', { price: 19.99 })).porta).toBe(200);
    laFocaccia().price = 0.3;
    expect((await giro('A13c', { price: 0.29 })).porta).toBe(200);
  });

  it('una bozza sulla sola radice «Alimentari» non va in vetrina', async () => {
    conAlberi();
    Object.assign(laFocaccia(), { category_id: 'cat-alim', status: 'draft', attributes: DICH });
    const o = await giro('A7', { status: 'available' });
    expect(o.porta).toBe(400);
    expect(String(o.portaMsg)).toMatch(/sottocategoria/);
  });

  it('un esaurito sulla sola radice «Alimentari» non torna in vetrina con «ne ho 5»', async () => {
    conAlberi();
    Object.assign(laFocaccia(), { category_id: 'cat-alim', status: 'sold', stock: 0, attributes: DICH });
    expect((await giro('A8', { stock: 5, status: 'available' })).porta).toBe(400);
  });

  it('già in vetrina sulla sola radice, il solo prezzo passa (nessun falso rosso)', async () => {
    conAlberi();
    Object.assign(laFocaccia(), { category_id: 'cat-alim', status: 'available', attributes: DICH });
    const o = await giro('A9', { price: 4 });
    expect(o.porta).toBe(200);
    expect(o.approva).toBe(200);
  });
});

// ─── Il quarto giro: l'«Approva» è tutto o niente (Nicola, 9/12 22:23: «continua con il tutto o niente») ───
describe('l\'«Approva» scrive tutto o niente', () => {
  const dueProdotti = () =>
    inAttesa({
      proposta: {
        riassunto: 'Focaccia a 4 euro e pane a 3 euro.',
        messaggio: 'Fatto: focaccia a 4 euro e pane a 3 euro.',
        prodotti: [
          { product_id: FOCACCIA, cambia: { price: 4 } },
          { product_id: PANE, cambia: { price: 3 } },
        ],
      },
      prima: { prodotti: { [FOCACCIA]: { price: 3.5 }, [PANE]: { price: 2.8 } } },
    });

  it('il database rifiuta il secondo prodotto: niente a metà, la richiesta torna in attesa, nessun avviso', async () => {
    stato.tabelle.richieste_negozi = [dueProdotti()];
    stato.grilletto = (tabella, r) =>
      tabella === 'products' && r.id === PANE ? { code: '23514', message: 'Questo alimento non si pubblica senza ingredienti.' } : null;
    const r = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(r.status).toBe(409);
    expect(r.corpo.error?.message).toMatch(/Non è entrato niente/);
    expect(r.corpo.error?.message).toMatch(/Pane di semola: Questo alimento non si pubblica senza ingredienti/);
    expect(laFocaccia().price).toBe(3.5);
    expect(tab('products').find((p) => p.id === PANE)!.price).toBe(2.8);
    expect(laRichiesta()).toMatchObject({ stato: 'in_attesa', esito: null });
    expect(tab('notifications')).toHaveLength(0);
  });

  it('tutto valido: entrano tutti e due, l\'esito non ha niente di «non entrato»', async () => {
    stato.tabelle.richieste_negozi = [dueProdotti()];
    const r = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(r.status).toBe(200);
    expect(laFocaccia().price).toBe(4);
    expect(tab('products').find((p) => p.id === PANE)!.price).toBe(3);
    expect((laRichiesta().esito as { non_entrati: string[] }).non_entrati).toEqual([]);
    expect(String(tab('notifications')[0].body)).not.toMatch(/Una parte non è entrata/);
  });

  it('la guardia copre le parole chiave: cambiate dal negozio fra lettura e scrittura → 409, niente scritto', async () => {
    stato.tabelle.richieste_negozi = [
      inAttesa({
        proposta: { riassunto: 'Parole chiave e prezzo.', messaggio: 'Fatto.', prodotti: [{ product_id: FOCACCIA, cambia: { price: 4, tags: ['focaccia', 'olio'] } }] },
        prima: { prodotti: { [FOCACCIA]: { price: 3.5, tags: [] } } },
      }),
    ];
    stato.primaDiScrivere.products = () => { laFocaccia().tags = ['sua']; };
    const r = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(r.status).toBe(409);
    expect(r.corpo.error?.message).toMatch(/Parole chiave/);
    expect(laFocaccia()).toMatchObject({ price: 3.5, tags: ['sua'] });
    expect(laRichiesta().stato).toBe('in_attesa');
  });

  it('ogni colonna cambiata parte col suo valore letto, parole chiave comprese', async () => {
    stato.tabelle.richieste_negozi = [
      inAttesa({
        proposta: { riassunto: 'Parole chiave.', messaggio: 'Fatto.', prodotti: [{ product_id: FOCACCIA, cambia: { tags: ['focaccia'] } }] },
        prima: { prodotti: { [FOCACCIA]: { tags: [] } } },
      }),
    ];
    expect((await daNicola({ id: RICHIESTA, azione: 'approva' })).status).toBe(200);
    const voce = (stato.ultimaRpc!.p_prodotti as Array<{ id: string; cambi: Riga; attesi: Riga }>)[0];
    expect(voce).toEqual({ id: FOCACCIA, cambi: { tags: ['focaccia'] }, attesi: { tags: [] } });
  });

  it('prodotti e descrizione del negozio nella stessa scrittura: la descrizione cambiata ferma anche i prodotti', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    const nuova = 'Forno di quartiere dal 1980: pane, focacce e dolci fatti ogni mattina.';
    expect((await dallAd({ ...PROPOSTA, negozio: { store_description: nuova } })).status).toBe(200);
    stato.primaDiScrivere.profiles = () => { tab('profiles').find((p) => p.id === 'negozio-1')!.store_description = 'Adesso.'; };
    const r = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(r.status).toBe(409);
    expect(laFocaccia().price).toBe(3.5);
    expect(tab('profiles').find((p) => p.id === 'negozio-1')!.store_description).toBe('Adesso.');
    expect(laRichiesta().stato).toBe('in_attesa');
  });

  it('la risposta si perde DOPO la scrittura: è entrato, la richiesta resta «approvata» e il negozio è avvisato', async () => {
    stato.tabelle.richieste_negozi = [dueProdotti()];
    stato.rispostaPersa = 'dopo';
    const r = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(r.status).toBe(200);
    expect(laFocaccia().price).toBe(4);
    expect(laRichiesta().stato).toBe('approvata');
    expect(laRichiesta().esito).not.toBeNull();
    expect(tab('notifications')).toHaveLength(1);
    // Uno «Scarta» dopo non la trova più: il negozio non riceve «la tua vetrina resta com'è».
    expect((await daNicola({ id: RICHIESTA, azione: 'scarta' })).status).toBe(409);
    expect(tab('notifications')).toHaveLength(1);
  });

  it('la risposta si perde PRIMA della scrittura: la richiesta torna in attesa e «non è entrato niente» è vero', async () => {
    stato.tabelle.richieste_negozi = [dueProdotti()];
    stato.rispostaPersa = 'prima';
    const r = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(r.status).toBe(503);
    expect(r.corpo.error?.message).toMatch(/Non è entrato niente/);
    expect(laFocaccia().price).toBe(3.5);
    expect(laRichiesta()).toMatchObject({ stato: 'in_attesa', esito: null });
  });

  it('risposta persa e richiesta che non torna indietro: Nicola legge «non so», non «non è entrato niente»', async () => {
    stato.tabelle.richieste_negozi = [dueProdotti()];
    stato.rispostaPersa = 'prima';
    // Il clic prende la richiesta; poi la connessione cade e la richiesta non si rimette in attesa.
    let scritture = 0;
    stato.grilletto = (tabella) => (tabella === 'richieste_negozi' && ++scritture > 1 ? { code: '08006', message: 'connessione persa' } : null);
    const r = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(r.status).toBe(503);
    expect(r.corpo.error?.message).toMatch(/Non so se il lavoro è entrato/);
    expect(r.corpo.error?.message).not.toMatch(/Non è entrato niente/);
    expect(tab('notifications')).toHaveLength(0);
    // Il negozio, intanto, non legge «Fatto»: per lui è ancora in attesa, senza il messaggio dell'AD.
    stato.grilletto = null;
    const delNegozio = await dalNegozio();
    const sua = (delNegozio.corpo.data as { richieste: Array<{ id: string; stato: string; messaggio: string | null; decisaIl: string | null }> })
      .richieste.find((x) => x.id === RICHIESTA)!;
    expect(laRichiesta()).toMatchObject({ stato: 'approvata', esito: null });
    expect(sua).toMatchObject({ stato: 'in_attesa', messaggio: null, decisaIl: null });
  });

  it('risposta persa, richiesta che non torna indietro e rilettura che non risponde: «non so», mai «approvata»', async () => {
    stato.tabelle.richieste_negozi = [dueProdotti()];
    stato.rispostaPersa = 'prima';
    let scritture = 0;
    stato.grilletto = (tabella) => (tabella === 'richieste_negozi' && ++scritture > 1 ? { code: '08006', message: 'connessione persa' } : null);
    stato.letturaCheFallisce = ['richieste_negozi'];
    const r = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(r.status).toBe(503);
    expect(r.corpo.error?.message).toMatch(/Non so se il lavoro è entrato/);
    expect(tab('notifications')).toHaveLength(0);
  });

  it('un 42883 nato dentro la funzione non si spaccia per «manca la funzione»', async () => {
    stato.tabelle.richieste_negozi = [dueProdotti()];
    stato.grilletto = (tabella) => (tabella === 'products' ? { code: '42883', message: 'operator does not exist: text = integer' } : null);
    const r = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(r.status).toBe(503);
    expect(r.corpo.error?.message).toMatch(/Non è entrato niente/);
    expect(r.corpo.error?.message).not.toMatch(/999zs|Manca la funzione/);
    expect(laRichiesta()).toMatchObject({ stato: 'in_attesa', esito: null });
  });

  it('la funzione non c\'è ancora (999zs vecchia): 503 che lo dice, niente scritto, torna in attesa', async () => {
    stato.tabelle.richieste_negozi = [inAttesa()];
    stato.mancanti = ['applica_richiesta_negozio'];
    const r = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(r.status).toBe(503);
    expect(r.corpo.error?.message).toMatch(/999zs/);
    expect(laFocaccia().price).toBe(3.5);
    expect(laRichiesta().stato).toBe('in_attesa');
  });
});

describe('il controllo della scheda (9/12 sera) sulle richieste dei negozi', () => {
  beforeEach(() => {
    stato.tabelle.richieste_negozi = [richiesta()];
  });

  it('una descrizione dell\'AD con una promessa torna all\'AD, e la richiesta resta da fare', async () => {
    const r = await dallAd({
      ...PROPOSTA,
      prodotti: [{ product_id: FOCACCIA, cambia: { description: 'La focaccia più buona di Piacenza, garantito.' } }],
    });
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toContain('il controllo della scheda ha trovato');
    expect(r.corpo.error?.message).toContain('garantit');
    expect(laRichiesta().stato).toBe('da_fare');
  });

  it('la promessa l\'ha chiesta il negozio nella richiesta: è sua, e passa', async () => {
    stato.tabelle.richieste_negozi = [richiesta({ testo: 'Scrivi che la focaccia è senza conservanti' })];
    const r = await dallAd({
      ...PROPOSTA,
      prodotti: [{ product_id: FOCACCIA, cambia: { description: 'Focaccia all\'olio senza conservanti, morbida dentro.' } }],
    });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
  });

  it('un telefono nella descrizione del negozio torna all\'AD', async () => {
    const r = await dallAd({ ...PROPOSTA, prodotti: [], negozio: { store_description: 'Un forno di quartiere dal 1980. Ordina al 333 1234567.' } });
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toContain('i contatti fuori da MyCity');
  });

  it('se il lavoro mette in vendita un prodotto, si guarda il prodotto intero, anche quello che ha scritto il negozio', async () => {
    Object.assign(laFocaccia(), { status: 'draft', name: 'Focaccia, info 0523 123456' });
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { status: 'available' } }] });
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toContain('0523 123456');
  });

  it('un lavoro salvato prima della regola non passa all\'«Approva»: Nicola lo rimanda all\'AD', async () => {
    stato.tabelle.richieste_negozi = [
      inAttesa({
        proposta: { riassunto: PROPOSTA.riassunto, messaggio: PROPOSTA.messaggio, prodotti: [{ product_id: FOCACCIA, cambia: { name: 'Focaccia bio' } }] },
        prima: { prodotti: { [FOCACCIA]: { name: 'Focaccia' } } },
      }),
    ];
    const r = await daNicola({ id: RICHIESTA, azione: 'approva' });
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toContain('il controllo della scheda ha trovato');
    expect(laFocaccia().name).toBe('Focaccia');
    expect(laRichiesta().stato).toBe('in_attesa');
  });
});

// ─── 10/12 · il controllo nelle richieste: cosa ferma e cosa no (secondo collaudo del 9/12 sera) ────────────────────
describe('10/12 · il controllo della scheda nelle richieste dei negozi', () => {
  it('l\'AD mette la focaccia in «Ceramiche»: un alimento in una categoria che non è di cibo si ferma', async () => {
    conAlberi();
    Object.assign(laFocaccia(), { category_id: null, status: 'draft' });
    const o = await giro('R5h-focaccia', { category_slug: 'botteghe', subcategory_name: 'ceramiche' });
    expect(o.porta).toBe(400);
    expect(String(o.portaMsg)).toMatch(/categoria: «focaccia» — sembra un alimento/);
  });

  it('il negozio si chiama «Bar Tabacchi»: una descrizione del negozio col suo nome si può riscrivere', async () => {
    tab('profiles').find((p) => p.id === 'negozio-1')!.store_description = 'Bar Tabacchi Bianchi, in centro dal 1980.';
    stato.tabelle.richieste_negozi = [richiesta()];
    const nuova = 'Bar Tabacchi Bianchi: caffè, giornali e colazioni in centro, dal 1980.';
    const r = await dallAd({ ...PROPOSTA, prodotti: [], negozio: { store_description: nuova } });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
  });

  it('la stessa parola scritta dall\'AD e non dal negozio resta ferma', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [], negozio: { store_description: 'Forno di quartiere, e anche sigarette elettroniche.' } });
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toMatch(/sigarette/);
  });

  it('una bozza con zero pezzi messa in vendita si ferma: in vetrina sarebbe «Esaurito»', async () => {
    Object.assign(laFocaccia(), { status: 'draft', stock: 0, name: 'Tagliere di noce' });
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { status: 'available' } }] });
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toContain('senza pezzi andrebbe in vetrina «Esaurito»');
  });

  it('con i pezzi nello stesso lavoro passa', async () => {
    Object.assign(laFocaccia(), { status: 'draft', stock: 0, name: 'Tagliere di noce' });
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { status: 'available', stock: 4 } }] });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
  });

  it('un cambio di prezzo su un prodotto già in vendita non si blocca per la categoria che il negozio aveva già', async () => {
    stato.tabelle.richieste_negozi = [richiesta()];
    expect((await dallAd(PROPOSTA)).status).toBe(200);
  });

  // Le prove che il collaudo del 10/12 ha chiesto: le mutazioni P1, P2, P4, P9, P10 e P14 passavano senza che una
  // prova se ne accorgesse.
  it('una parola del negozio che non si vende ferma il lavoro che mette il prodotto in vendita', async () => {
    Object.assign(laFocaccia(), { status: 'draft', name: 'Tabacco da pipa artigianale' });
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { status: 'available' } }] });
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toMatch(/tabacco/);
  });

  it('la stessa parola del negozio non ferma un cambio di prezzo, se il prodotto resta in bozza', async () => {
    Object.assign(laFocaccia(), { status: 'draft', name: 'Tabacco da pipa artigianale' });
    stato.tabelle.richieste_negozi = [richiesta()];
    expect((await dallAd(PROPOSTA)).status).toBe(200);
  });

  it('una parola che il negozio ha chiesto lui, su un prodotto che resta in bozza, non ferma il lavoro', async () => {
    Object.assign(laFocaccia(), { status: 'draft' });
    stato.tabelle.richieste_negozi = [richiesta({ testo: 'Nella descrizione scrivi che in negozio abbiamo anche i sigari toscani' })];
    const descrizione = "Focaccia all'olio, morbida dentro. In negozio trovi anche i sigari toscani.";
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { description: descrizione } }] });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
  });

  it('un alimento con un allergene evidente che manca non va in vendita da una richiesta', async () => {
    conAlberi();
    Object.assign(laFocaccia(), { status: 'draft', name: 'Focaccia al formaggio', category_id: 'cat-pane', attributes: DICH });
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { status: 'available' } }] });
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toContain('di solito contiene latte');
  });

  it('lo stesso alimento, se resta in bozza, accetta un cambio di prezzo', async () => {
    conAlberi();
    Object.assign(laFocaccia(), { status: 'draft', name: 'Focaccia al formaggio', category_id: 'cat-pane', attributes: DICH });
    stato.tabelle.richieste_negozi = [richiesta()];
    expect((await dallAd(PROPOSTA)).status, 'bozza').toBe(200);
  });

  it('un prodotto con le varianti non ha bisogno dei pezzi per andare in vendita', async () => {
    Object.assign(laFocaccia(), { status: 'draft', stock: 0, has_variants: true, name: 'Tagliere di noce' });
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { status: 'available' } }] });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
  });

  it('un prodotto già in vendita ed esaurito accetta un cambio di prezzo', async () => {
    Object.assign(laFocaccia(), { status: 'available', stock: 0 });
    stato.tabelle.richieste_negozi = [richiesta()];
    expect((await dallAd(PROPOSTA)).status).toBe(200);
  });

  it('lo zafferano a 5 centesimi al grammo non è un errore di battitura', async () => {
    Object.assign(laFocaccia(), { name: 'Zafferano in pistilli', unit: 'g', price: 0.06 });
    stato.tabelle.richieste_negozi = [richiesta()];
    const r = await dallAd({ ...PROPOSTA, prodotti: [{ product_id: FOCACCIA, cambia: { price: 0.05 } }] });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
  });
});
