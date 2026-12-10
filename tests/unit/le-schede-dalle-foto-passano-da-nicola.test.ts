import { describe, it, expect, vi, beforeEach } from 'vitest';
import { writeAudit } from '@/lib/audit';

/**
 * 9/12/2026 — LE SCHEDE DALLE FOTO (lib/products/schede-dalle-foto.ts). Il giro: il negozio manda foto, nome e
 * prezzo → l'AD scrive la proposta → Nicola approva o scarta in Admin → la bozza del negozio si aggiorna.
 * Casi (dato → atteso):
 *
 * IL NEGOZIO (/api/seller/schede-dalle-foto)
 *  · foto nostre, «Torta di mele», «3,50» → un prodotto BOZZA del negozio a 3,5 € con le foto, e una scheda
 *    «da_scrivere» legata al prodotto;
 *  · anche se il corpo porta `status: 'available'` → il prodotto nasce bozza lo stesso;
 *  · una foto di un altro sito → 400, nessun prodotto;
 *  · la tabella delle schede non c'è (999zr non applicata) → 503 e NESSUN prodotto: niente bozze orfane (il finto
 *    database risponde al `head` come la libreria vera, cioè senza errore: il controllo deve leggere davvero);
 *  · GET → solo le schede del negozio che chiede.
 *
 * L'AD (/api/agenzia/schede-dalle-foto, porta col segreto)
 *  · segreto non configurato → 503; segreto sbagliato → 401; lo stesso segreto in x-mycity-secret (il proxy
 *    della sessione cloud) → entra, sbagliato → 401; le altre porte quell'intestazione non la guardano;
 *  · GET → solo le schede «da_scrivere», con foto e negozio; le regole e i campi per categoria arrivano, senza
 *    allergeni, ingredienti, bio, origine;
 *  · una scheda che non si può scrivere (senza foto leggibili, prodotto già pubblicato) non resta «da scrivere» per
 *    sempre: si chiude «scartata» col motivo; il negozio senza foto riceve un avviso; al giro dopo non torna;
 *  · POST valido → la scheda passa «in_attesa» con la proposta; il PRODOTTO NON CAMBIA;
 *  · POST col prezzo o l'unità dentro la proposta → 400 e la scheda resta «da_scrivere» (l'unità la sceglie il
 *    negozio nel modulo, accanto al prezzo);
 *  · POST con una categoria che non esiste, con lo slug di una sottocategoria o una sottocategoria sbagliata → 400
 *    (la categoria si legge come all'approvazione: slug della principale + nome della sottocategoria);
 *  · due POST sullo stesso prodotto → il secondo 409, la prima proposta resta.
 *
 * NICOLA (/api/admin/schede-dalle-foto)
 *  · GET → le schede «in_attesa» con foto, prezzo, negozio, categoria leggibile e quante restano da scrivere;
 *  · «approva» → la bozza prende nome, descrizione, categoria e parole chiave; prezzo e stato NON cambiano
 *    (resta bozza a 3,5 €); allergeni e «bio» proposti NON entrano; la scheda è «approvata» da Nicola; il
 *    negozio riceve un avviso col nome finale e il link alla modifica del prodotto;
 *  · «approva» su una bozza dove il negozio ha cambiato qualcosa dopo le foto (nome, descrizione, categoria,
 *    parole chiave, una caratteristica) → restano le sue, entra il resto; se ha cambiato tutto → 400 e la scheda
 *    torna in attesa; una scheda senza fotografia di partenza tiene almeno descrizione e categoria già scritte;
 *  · le chiavi delle caratteristiche scritte come le scrive un modello («Peso», « confezione») → si leggono come
 *    quelle del sito: le caratteristiche del negozio restano sue, e la pagina lo mostra prima del clic con lo
 *    stesso conto dell'approvazione (anteprima);
 *  · il negozio pubblica, o salva nome, descrizione o categoria, proprio fra la lettura e la scrittura → 409 e la
 *    scheda torna in attesa;
 *  · un prodotto di un altro negozio → 404; approvarne una non tocca le altre;
 *  · «scarta» → la scheda è «scartata», la bozza resta com'è, il negozio riceve un avviso;
 *  · due «approva» di fila → il secondo 409 e la bozza si aggiorna una volta sola;
 *  · il negozio ha già pubblicato il prodotto → 409, il prodotto non si tocca e la scheda torna «in_attesa».
 */

type Riga = Record<string, unknown>;

const stato = vi.hoisted(() => ({
  tabelle: {} as Record<string, Record<string, unknown>[]>,
  mancanti: [] as string[],
  utente: 'negozio-1',
  sequenza: 0,
  /** Una cosa che succede proprio prima di una scrittura su quella tabella (una volta sola): la corsa col negozio. */
  primaDiScrivere: {} as Record<string, () => void>,
  /** Tabelle su cui l'inserimento fallisce (un guasto del database a metà strada). */
  insertCheFallisce: [] as string[],
  /** Un grilletto del database finto: riceve la tabella, la riga e i valori nuovi, torna un errore o null. */
  grilletto: null as null | ((tabella: string, riga: Record<string, unknown>, valori: Record<string, unknown>) => { code: string; message: string } | null),
  /** Cosa risponde il database a negozio_in_vetrina: un negozio in prova vende, ma i clienti non lo vedono. */
  inVetrina: true as boolean | 'errore',
}));

const FOTO = 'https://progetto.supabase.co/storage/v1/object/public/products/torta.jpg';
const FOTO2 = 'https://progetto.supabase.co/storage/v1/object/public/products/torta-2.jpg';
const PRODOTTO = '11111111-2222-4333-8444-555555555555';
const SCHEDA = '99999999-2222-4333-8444-555555555555';
const SEGRETO = 'segreto-di-prova-abbastanza-lungo';

/** Un PostgREST finto, piccolo: filtri eq/in veri, letture e scritture sulle righe in memoria. */
function client() {
  return {
    async rpc(nome: string, args: Record<string, unknown>) {
      if (nome !== 'negozio_in_vetrina' || typeof args.p_id !== 'string') return { data: null, error: { code: 'PGRST202', message: `rpc ${nome}` } };
      return stato.inVetrina === 'errore'
        ? { data: null, error: { code: '08006', message: 'connessione persa' } }
        : { data: stato.inVetrina, error: null };
    },
    from(tabella: string) {
      let filtri: Array<(r: Riga) => boolean> = [];
      let operazione: 'select' | 'update' | 'insert' = 'select';
      let valori: Riga | Riga[] = {};
      let colonne = '*';
      let conteggio = false;
      let contaAnche = false;
      let tetto: number | null = null;
      const righe = () => (stato.tabelle[tabella] ??= []);
      const mancante = () => stato.mancanti.includes(tabella);
      const errMancante = { code: 'PGRST205', message: `Could not find the table 'public.${tabella}' in the schema cache` };

      const esegui = (): { data: unknown; error: unknown; count?: number } => {
        // Come la libreria vera: una richiesta `head` su una tabella che non c'è torna SENZA errore (204),
        // perché la risposta di PostgREST non ha corpo da leggere. Solo le letture vere vedono PGRST205.
        if (mancante() && operazione === 'select' && conteggio) return { data: null, error: null, count: undefined };
        if (mancante()) return { data: null, error: errMancante };
        if (operazione === 'insert' && stato.insertCheFallisce.includes(tabella)) {
          return { data: null, error: { code: 'XX000', message: 'inserimento non riuscito' } };
        }
        if (operazione === 'insert') {
          const nuove = (Array.isArray(valori) ? valori : [valori]).map((v) => {
            const riga: Riga = { id: `${tabella}-${++stato.sequenza}`, ...v };
            if (tabella === 'schede_dalle_foto') {
              riga.stato ??= 'da_scrivere';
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
          for (const r of trovate) {
            const err = stato.grilletto?.(tabella, r, valori as Riga);
            if (err) return { data: null, error: err };
          }
          for (const r of trovate) Object.assign(r, valori);
          return { data: trovate.map((r) => ({ ...r })), error: null };
        }
        const totale = trovate.length;
        if (tetto !== null) trovate = trovate.slice(0, tetto);
        if (conteggio) return { data: null, error: null, count: totale };
        const conProdotto = colonne.includes('products(');
        return {
          data: trovate.map((r) => {
            const copia: Riga = { ...r };
            if (conProdotto) copia.products = (stato.tabelle.products ?? []).find((p) => p.id === r.product_id) ?? null;
            return copia;
          }),
          error: null,
          ...(contaAnche ? { count: totale } : {}),
        };
      };

      const q = {
        select(c = '*', opz?: { count?: string; head?: boolean }) {
          colonne = c;
          if (opz?.head) conteggio = true;
          else if (opz?.count) contaAnche = true;
          return q;
        },
        insert(v: Riga | Riga[]) { operazione = 'insert'; valori = v; return q; },
        update(v: Riga) { operazione = 'update'; valori = v; return q; },
        // Come PostgREST: `eq.null` non vuol dire «è vuoto» (per quello c'è `is`), quindi non trova righe.
        eq(col: string, val: unknown) { filtri = [...filtri, (r) => val !== null && r[col] === val]; return q; },
        in(col: string, vals: unknown[]) { filtri = [...filtri, (r) => vals.includes(r[col])]; return q; },
        is(col: string, val: null) { filtri = [...filtri, (r) => (val === null ? r[col] == null : r[col] === val)]; return q; },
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
    gestore({ req, user: { id: stato.utente }, profile: { role: 'seller', is_approved: true }, supaUtente: client() });
  return {
    withSellerAnchePending: avvolgi,
    withSellerAnchePendingRateLimit: (_o: unknown, g: (ctx: Record<string, unknown>) => unknown) => avvolgi(g),
    withAdminAuth: avvolgi,
    withAdminAuthRateLimit: (_o: unknown, g: (ctx: Record<string, unknown>) => unknown) => avvolgi(g),
  };
});

import * as negozio from '@/app/api/seller/schede-dalle-foto/route';
import * as porta from '@/app/api/agenzia/schede-dalle-foto/route';
import * as pannello from '@/app/api/admin/schede-dalle-foto/route';
import { portaColSegreto } from '@/lib/api/porta-col-segreto';
import { chiaveCampo } from '@/lib/products/aiPatch';
import { COME_STA, comeStaLaScheda } from '@/lib/products/schede-dalle-foto';

type Rotta = (req: Request) => Promise<Response>;
const chiama = async (rotta: unknown, url: string, corpo?: unknown, intestazioni: Record<string, string> = {}) => {
  const r = await (rotta as Rotta)(new Request(`https://mycity.example${url}`, {
    method: corpo === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-proto': 'https', ...intestazioni },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  }));
  return { status: r.status, corpo: (await r.json()) as { ok: boolean; data?: Record<string, unknown> & { schede?: Riga[] }; error?: { message: string } } };
};
const dallAd = (corpo?: unknown, segreto = SEGRETO) => chiama(corpo === undefined ? porta.GET : porta.POST, '/api/agenzia/schede-dalle-foto', corpo, { 'x-mycity-segreto': segreto });

const CATEGORIE = [
  { id: 'cat-alimentari', name: 'Alimentari', slug: 'alimentari', parent_id: null },
  { id: 'cat-dolci', name: 'Dolci', slug: 'dolci', parent_id: 'cat-alimentari' },
];
/** Una scheda di un prodotto non alimentare (categoria «Casa»): completa per la vendita, al «sì» va in vetrina da sola. */
const conLaCasa = () => stato.tabelle.categories.push({ id: 'cat-casa', name: 'Casa', slug: 'casa', parent_id: null });
const PROPOSTA_CASA = {
  name: 'Tagliere in legno di ulivo',
  description: 'Tagliere in legno di ulivo fatto a mano, con le venature che si vedono nelle foto: per pane e salumi.',
  category_slug: 'casa',
  tags: ['tagliere', 'ulivo'],
};
const PROPOSTA = {
  name: 'Torta di mele della casa',
  description: 'Torta di mele a fette sottili su una base morbida, come si vede nelle foto: intera, pronta da tagliare.',
  category_slug: 'alimentari',
  subcategory_name: 'Dolci',
  tags: ['torta', 'mele'],
  attributes: { allergeni: 'glutine, uova', bio: 'sì', confezione: 'Scatola' },
};

function bozzaConScheda(statoScheda: 'da_scrivere' | 'in_attesa', extra: Riga = {}) {
  stato.tabelle.products = [{
    id: PRODOTTO, seller_id: 'negozio-1', name: 'Torta di mele', description: null, price: 3.5, status: 'draft',
    images: [FOTO, FOTO2], attributes: {}, tags: [], category_id: null, has_variants: false, unit: 'pezzo',
    compare_at_price: null, condition: null, stock: 3,
  }];
  stato.tabelle.schede_dalle_foto = [{
    id: SCHEDA, product_id: PRODOTTO, seller_id: 'negozio-1', stato: statoScheda,
    proposta: statoScheda === 'in_attesa' ? PROPOSTA : null, nota: null,
    bozza_iniziale: { name: 'Torta di mele', description: null, category_id: null, tags: [], attributes: {} },
    creata_il: '2026-12-09T09:00:00.000Z', proposta_il: statoScheda === 'in_attesa' ? '2026-12-09T10:00:00.000Z' : null,
    decisa_il: null, decisa_da: null, ...extra,
  }];
}

beforeEach(() => {
  stato.tabelle = {
    products: [],
    schede_dalle_foto: [],
    notifications: [],
    categories: CATEGORIE.map((c) => ({ ...c })),
    profiles: [{ id: 'negozio-1', store_name: 'Pane Quotidiano', full_name: 'Titolare' }],
  };
  stato.mancanti = [];
  stato.utente = 'negozio-1';
  stato.sequenza = 0;
  stato.primaDiScrivere = {};
  stato.insertCheFallisce = [];
  stato.grilletto = null;
  stato.inVetrina = true;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  process.env.SCHEDE_DALLE_FOTO_SEGRETO = SEGRETO;
});

describe('il negozio manda le foto', () => {
  it('nasce una bozza del negozio col suo prezzo e una scheda da scrivere', async () => {
    const r = await chiama(negozio.POST, '/api/seller/schede-dalle-foto', { nome: 'Torta di mele', prezzo: '3,50', pezzi: '1', foto: [FOTO, FOTO2] });
    expect(r.status).toBe(201);
    expect(stato.tabelle.products).toHaveLength(1);
    const p = stato.tabelle.products[0];
    expect(p).toMatchObject({ seller_id: 'negozio-1', name: 'Torta di mele', price: 3.5, unit: 'pezzo', status: 'draft', images: [FOTO, FOTO2] });
    expect(stato.tabelle.schede_dalle_foto).toHaveLength(1);
    expect(stato.tabelle.schede_dalle_foto[0]).toMatchObject({ product_id: p.id, seller_id: 'negozio-1', stato: 'da_scrivere' });
    // Com'era la bozza appena nata: servirà all'approvazione per non scrivere sopra il lavoro del negozio.
    expect(stato.tabelle.schede_dalle_foto[0].bozza_iniziale).toMatchObject({ name: 'Torta di mele' });
  });

  it('l unità del prezzo la sceglie il negozio: «al chilo» resta al chilo', async () => {
    const r = await chiama(negozio.POST, '/api/seller/schede-dalle-foto', { nome: 'Salame', prezzo: '24', unita: 'kg', pezzi: '1', foto: [FOTO] });
    expect(r.status).toBe(201);
    expect(stato.tabelle.products[0]).toMatchObject({ price: 24, unit: 'kg' });
    const sbagliata = await chiama(negozio.POST, '/api/seller/schede-dalle-foto', { nome: 'Salame', prezzo: '24', unita: 'quintale', pezzi: '1', foto: [FOTO] });
    expect(sbagliata.status).toBe(400);
    expect(stato.tabelle.products).toHaveLength(1);
  });

  it('lo stato lo decide la rotta: un «available» nel corpo non pubblica niente', async () => {
    await chiama(negozio.POST, '/api/seller/schede-dalle-foto', { nome: 'Torta', prezzo: 3, pezzi: '1', foto: [FOTO], status: 'available' });
    expect(stato.tabelle.products[0]?.status).toBe('draft');
  });

  it('una foto presa da un altro sito non passa', async () => {
    const r = await chiama(negozio.POST, '/api/seller/schede-dalle-foto', { nome: 'Torta', prezzo: 3, pezzi: '1', foto: ['https://example.com/torta.jpg'] });
    expect(r.status).toBe(400);
    expect(stato.tabelle.products).toHaveLength(0);
  });

  it('senza la tabella delle schede non nasce nessuna bozza orfana', async () => {
    stato.mancanti = ['schede_dalle_foto'];
    const r = await chiama(negozio.POST, '/api/seller/schede-dalle-foto', { nome: 'Torta', prezzo: 3, pezzi: '1', foto: [FOTO] });
    expect(r.status).toBe(503);
    expect(stato.tabelle.products).toHaveLength(0);
  });

  it('il negozio vede solo le sue schede', async () => {
    bozzaConScheda('da_scrivere');
    stato.tabelle.schede_dalle_foto.push({ id: 'altra', product_id: 'p-2', seller_id: 'negozio-2', stato: 'da_scrivere', creata_il: '2026-12-09T09:00:00.000Z' });
    const r = await chiama(negozio.GET, '/api/seller/schede-dalle-foto');
    expect(r.status).toBe(200);
    expect(r.corpo.data?.attiva).toBe(true);
    expect((r.corpo.data?.schede ?? []).map((s) => s.id)).toEqual([SCHEDA]);
    expect(r.corpo.data?.schede?.[0]).toMatchObject({ nome: 'Torta di mele', copertina: FOTO, stato: 'da_scrivere' });
  });

  it('se la bozza nasce ma la scheda no, al negozio non diciamo di rimandare le foto', async () => {
    stato.insertCheFallisce = ['schede_dalle_foto'];
    const r = await chiama(negozio.POST, '/api/seller/schede-dalle-foto', { nome: 'Torta', prezzo: 3, pezzi: '1', foto: [FOTO] });
    expect(r.status).toBe(500);
    // Rimandandole nascerebbe una seconda bozza uguale: la prima c'è già, si completa dal modulo.
    expect(stato.tabelle.products).toHaveLength(1);
    expect(r.corpo.error?.message).toContain('Non rimandare le foto');
    expect(r.corpo.error?.message).not.toMatch(/riprova/i);
  });

  it('se il negozio ha già pubblicato il prodotto, la pagina dice quello e non «la stiamo scrivendo»', async () => {
    bozzaConScheda('da_scrivere');
    stato.tabelle.products[0].status = 'available';
    const r = await chiama(negozio.GET, '/api/seller/schede-dalle-foto');
    const scheda = r.corpo.data?.schede?.[0] as { stato: 'da_scrivere'; statoProdotto: string | null };
    expect(scheda.statoProdotto).toBe('available');
    expect(comeStaLaScheda(scheda.stato, scheda.statoProdotto).testo).toBe('In vendita');
    // Nessuna promessa di vetrina: un negozio in verifica o in prova pubblica, ma i clienti non lo vedono ancora.
    for (const s of ['available', 'sold', 'pending_approval', 'out_of_stock', 'sold_out']) {
      expect(comeStaLaScheda('da_scrivere', s).testo).not.toMatch(/client|vedono|vetrina|online/i);
    }
    expect(comeStaLaScheda('sold_out' as never, 'sold_out').testo).toBe('Non in vendita adesso');
    // Il prodotto approvato e messo in vendita da Nicola non l'ha pubblicato il negozio (collaudo del 9/12 sera).
    expect(comeStaLaScheda('approvata', 'available').testo).not.toMatch(/da te/);
    // Ancora in bozza (o prodotto che non si legge): conta lo stato della scheda.
    expect(comeStaLaScheda('approvata', 'draft')).toEqual(COME_STA.approvata);
    expect(comeStaLaScheda('da_scrivere', null)).toEqual(COME_STA.da_scrivere);
  });
});

describe('la porta dell AD', () => {
  it('senza segreto configurato è chiusa, col segreto sbagliato non entra', async () => {
    delete process.env.SCHEDE_DALLE_FOTO_SEGRETO;
    expect((await dallAd()).status).toBe(503);
    process.env.SCHEDE_DALLE_FOTO_SEGRETO = SEGRETO;
    expect((await dallAd(undefined, 'sbagliato')).status).toBe(401);
  });

  it('il segreto messo dal proxy della sessione cloud (x-mycity-secret) apre la porta, se è giusto', async () => {
    const conProxy = (segreto: string) => chiama(porta.GET, '/api/agenzia/schede-dalle-foto', undefined, { 'x-mycity-secret': segreto });
    expect((await conProxy(SEGRETO)).status).toBe(200);
    expect((await conProxy('sbagliato')).status).toBe(401);
    // Un x-mycity-segreto mandato vuoto conta come non mandato: non nasconde quello giusto del proxy.
    const conVuoto = await chiama(porta.GET, '/api/agenzia/schede-dalle-foto', undefined, { 'x-mycity-segreto': '', 'x-mycity-secret': SEGRETO });
    expect(conVuoto.status).toBe(200);
  });

  it('le altre porte, che non lo chiedono, x-mycity-secret non lo guardano', async () => {
    const req = new Request('https://mycity.example/api/agenzia/altra', { headers: { 'x-forwarded-proto': 'https', 'x-mycity-secret': SEGRETO } });
    expect((await portaColSegreto(req, { segreto: SEGRETO, nome: 'altra' }))?.status).toBe(401);
  });

  it('dà solo le schede da scrivere, con foto e negozio, e le regole senza le dichiarazioni del negozio', async () => {
    bozzaConScheda('da_scrivere');
    stato.tabelle.products.push({ id: 'senza-foto', seller_id: 'negozio-1', name: 'Pane', price: 2, status: 'draft', images: [] });
    stato.tabelle.schede_dalle_foto.push(
      { id: 's-2', product_id: 'senza-foto', seller_id: 'negozio-1', stato: 'da_scrivere', creata_il: '2026-12-09T09:01:00.000Z' },
      { id: 's-3', product_id: PRODOTTO, seller_id: 'negozio-1', stato: 'scartata', creata_il: '2026-12-08T09:00:00.000Z' },
    );
    const r = await dallAd();
    expect(r.status).toBe(200);
    const schede = r.corpo.data?.schede as Riga[];
    expect(schede).toHaveLength(1);
    // Quella senza foto non resta «da scrivere» per sempre: si chiude col motivo e il negozio lo sa.
    expect(stato.tabelle.schede_dalle_foto.find((x) => x.id === 's-2')).toMatchObject({ stato: 'scartata', nota: 'Il prodotto non ha foto leggibili.' });
    expect(stato.tabelle.notifications).toEqual([expect.objectContaining({ user_id: 'negozio-1', link: '/seller/products/senza-foto/edit' })]);
    // Niente «rimandale da Manda le foto»: nascerebbe una seconda bozza uguale.
    expect(String(stato.tabelle.notifications[0].body)).not.toMatch(/rimand|Manda le foto/i);
    expect(schede[0]).toMatchObject({ product_id: PRODOTTO, negozio: 'Pane Quotidiano', nome_scritto_dal_negozio: 'Torta di mele', prezzo: 3.5, prezzo_per: 'al pezzo', foto: [FOTO, FOTO2] });
    expect((r.corpo.data?.regole as string[]).length).toBeGreaterThan(3);
    const chiavi = Object.values(r.corpo.data?.campi_per_radice as Record<string, Array<{ key: string }>>).flat().map((c) => c.key);
    expect(chiavi).toContain('confezione');
    for (const vietata of ['allergeni', 'ingredienti', 'bio', 'origine', 'senza_glutine']) expect(chiavi).not.toContain(vietata);
    expect(r.corpo.data?.categorie).toEqual([{ slug: 'alimentari', nome: 'Alimentari', sottocategorie: ['Dolci'] }]);
  });

  it('un prodotto già pubblicato dal negozio esce dalla coda senza avvisi, e non blocca le altre schede', async () => {
    bozzaConScheda('da_scrivere');
    stato.tabelle.products.push({ id: 'pubblicato', seller_id: 'negozio-1', name: 'Pane', price: 2, status: 'available', images: [FOTO] });
    stato.tabelle.schede_dalle_foto.unshift({ id: 's-pub', product_id: 'pubblicato', seller_id: 'negozio-1', stato: 'da_scrivere', creata_il: '2026-12-09T08:00:00.000Z' });
    const r = await dallAd();
    expect((r.corpo.data?.schede as Riga[]).map((x) => x.product_id)).toEqual([PRODOTTO]);
    const chiusa = stato.tabelle.schede_dalle_foto.find((x) => x.id === 's-pub');
    expect(chiusa).toMatchObject({ stato: 'scartata', nota: 'Il negozio l\'ha già pubblicato o nascosto prima della scheda.' });
    // Nessuno l'ha decisa: non è una scelta di Nicola.
    expect(chiusa?.decisa_da ?? null).toBeNull();
    expect(stato.tabelle.notifications).toHaveLength(0);
    // Al giro dopo non torna: la coda è libera.
    const dopo = await dallAd();
    expect((dopo.corpo.data?.schede as Riga[]).map((x) => x.product_id)).toEqual([PRODOTTO]);
    expect(stato.tabelle.schede_dalle_foto.filter((x) => x.stato === 'da_scrivere').map((x) => x.id)).toEqual([SCHEDA]);
  });

  it('la proposta va in attesa di Nicola e il prodotto non cambia', async () => {
    bozzaConScheda('da_scrivere');
    const prima = { ...stato.tabelle.products[0] };
    const r = await dallAd({ product_id: PRODOTTO, proposta: PROPOSTA, nota: 'La seconda foto è un po\' scura.' });
    expect(r.status).toBe(200);
    expect(stato.tabelle.schede_dalle_foto[0]).toMatchObject({ stato: 'in_attesa', proposta: PROPOSTA, nota: 'La seconda foto è un po\' scura.' });
    expect(stato.tabelle.schede_dalle_foto[0].proposta_il).toEqual(expect.any(String));
    expect(stato.tabelle.products[0]).toEqual(prima);
  });

  it.each([
    ['il prezzo', { price: 9.9 }],
    ['l unità del prezzo, che ha scelto il negozio', { unit: 'kg' }],
  ])('una proposta con dentro %s si rifiuta', async (_caso, cambio) => {
    bozzaConScheda('da_scrivere');
    const r = await dallAd({ product_id: PRODOTTO, proposta: { ...PROPOSTA, ...cambio } });
    expect(r.status).toBe(400);
    expect(stato.tabelle.schede_dalle_foto[0].stato).toBe('da_scrivere');
  });

  it('la proposta tocca solo la scheda di quel prodotto', async () => {
    bozzaConScheda('da_scrivere');
    stato.tabelle.products.push({ id: 'p-2', seller_id: 'negozio-1', name: 'Pane', price: 2, status: 'draft', images: [FOTO] });
    stato.tabelle.schede_dalle_foto.push({ id: 's-2', product_id: 'p-2', seller_id: 'negozio-1', stato: 'da_scrivere', creata_il: '2026-12-09T09:01:00.000Z' });
    expect((await dallAd({ product_id: PRODOTTO, proposta: PROPOSTA })).status).toBe(200);
    expect(stato.tabelle.schede_dalle_foto.find((x) => x.id === 's-2')).toMatchObject({ stato: 'da_scrivere' });
    expect(stato.tabelle.schede_dalle_foto.find((x) => x.id === 's-2')?.proposta).toBeUndefined();
  });

  it.each([
    ['una categoria che non esiste', { category_slug: 'inventata' }],
    ['lo slug di una sottocategoria al posto della principale', { category_slug: 'dolci', subcategory_name: undefined }],
    ['una sottocategoria che non c\'è nella principale', { subcategory_name: 'Gelati' }],
  ])('%s si rifiuta: tornerebbe a Nicola una scheda che non entra', async (_caso, cambio) => {
    bozzaConScheda('da_scrivere');
    const r = await dallAd({ product_id: PRODOTTO, proposta: { ...PROPOSTA, ...cambio } });
    expect(r.status).toBe(400);
    expect(stato.tabelle.schede_dalle_foto[0].stato).toBe('da_scrivere');
  });

  it('una scheda già scritta non si riscrive', async () => {
    bozzaConScheda('da_scrivere');
    expect((await dallAd({ product_id: PRODOTTO, proposta: PROPOSTA })).status).toBe(200);
    const r = await dallAd({ product_id: PRODOTTO, proposta: { ...PROPOSTA, name: 'Un altro nome per la torta' } });
    expect(r.status).toBe(409);
    expect((stato.tabelle.schede_dalle_foto[0].proposta as Riga).name).toBe(PROPOSTA.name);
  });
});

describe('Nicola approva o scarta', () => {
  beforeEach(() => { stato.utente = 'admin-1'; });

  it('vede le schede in attesa con foto, prezzo, negozio e categoria leggibile', async () => {
    bozzaConScheda('in_attesa');
    stato.tabelle.schede_dalle_foto.push({ id: 's-2', product_id: 'p-2', seller_id: 'negozio-1', stato: 'da_scrivere' });
    const r = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    expect(r.status).toBe(200);
    expect(r.corpo.data?.daScrivere).toBe(1);
    expect(r.corpo.data?.daApprovare).toBe(1);
    expect(r.corpo.data?.schede?.[0]).toMatchObject({
      id: SCHEDA, negozio: 'Pane Quotidiano', nomeScritto: 'Torta di mele', prezzo: 3.5, unita: 'pezzo', foto: [FOTO, FOTO2],
      categoria: 'Alimentari › Dolci', giaScrittoDalNegozio: [],
    });
    // L'anteprima è quello che «Approva» scriverebbe: allergeni e «bio» non ci sono, Nicola non li vede come se
    // entrassero.
    expect((r.corpo.data?.schede?.[0] as Riga).anteprima).toMatchObject({
      nome: PROPOSTA.name,
      descrizione: PROPOSTA.description,
      categoria: 'Alimentari › Dolci',
      paroleChiave: ['torta', 'mele'],
      caratteristiche: { confezione: 'Scatola' },
      tenuti: [],
      nienteDaCambiare: false,
    });
  });

  it('l anteprima e l approvazione fanno lo stesso conto, anche con le chiavi scritte «Peso»', async () => {
    bozzaConScheda('in_attesa', { proposta: { ...PROPOSTA, attributes: { Peso: '500 g', ' Confezione ': 'Scatola', Marca: 'Forno Rossi' } } });
    stato.tabelle.products[0].attributes = { peso: '1 kg' };
    const g = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    const anteprima = (g.corpo.data?.schede?.[0] as Riga).anteprima as Riga;
    expect(anteprima.caratteristiche).toEqual({ confezione: 'Scatola', marca: 'Forno Rossi' });
    expect(anteprima.tenuti).toEqual(['caratteristiche (peso / quantità)']);
    // Il riquadro «il negozio ha già scritto lui» usa gli stessi nomi dell'anteprima, non le chiavi del database.
    expect((g.corpo.data?.schede?.[0] as Riga).giaScrittoDalNegozio).toEqual(['caratteristiche (peso / quantità)']);
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(stato.tabelle.products[0].attributes).toEqual({ peso: '1 kg', confezione: 'Scatola', marca: 'Forno Rossi' });
    expect(r.corpo.data?.tenuti).toEqual(anteprima.tenuti);
  });

  it('se il negozio ha già scritto tutto, la pagina lo dice prima del clic', async () => {
    bozzaConScheda('in_attesa');
    Object.assign(stato.tabelle.products[0], {
      name: 'Torta della nonna', description: 'Mia.', category_id: 'cat-alimentari', tags: ['mia'], attributes: { confezione: 'Vassoio' },
    });
    const g = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    expect((g.corpo.data?.schede?.[0] as Riga).anteprima).toMatchObject({ nienteDaCambiare: true });
  });

  it('vede cosa ha già scritto il negozio, che «Approva» lascerà com è', async () => {
    bozzaConScheda('in_attesa');
    Object.assign(stato.tabelle.products[0], { name: 'Torta di mele della nonna', description: 'La scrivo io.' });
    const r = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    expect(r.corpo.data?.schede?.[0]).toMatchObject({ giaScrittoDalNegozio: ['nome', 'descrizione'], descrizioneAttuale: 'La scrivo io.' });
  });

  it('con più schede di quante ne mostra, dice quante sono davvero', async () => {
    bozzaConScheda('in_attesa');
    for (let i = 0; i < 54; i++) {
      stato.tabelle.schede_dalle_foto.push({ id: `s-${i}`, product_id: `p-${i}`, seller_id: 'negozio-1', stato: 'in_attesa', proposta: PROPOSTA, proposta_il: '2026-12-09T11:00:00.000Z' });
    }
    const r = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    expect(r.corpo.data?.daApprovare).toBe(55);
    expect(r.corpo.data?.schede).toHaveLength(50);
  });

  it('«approva» scrive la scheda nella bozza, senza toccare prezzo e dichiarazioni: l\'alimento senza allergeni resta bozza', async () => {
    bozzaConScheda('in_attesa');
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    const p = stato.tabelle.products[0];
    expect(p).toMatchObject({ name: PROPOSTA.name, description: PROPOSTA.description, category_id: 'cat-dolci', price: 3.5, status: 'draft' });
    expect(p.tags).toEqual(['torta', 'mele']);
    const attributi = (p.attributes ?? {}) as Riga;
    expect(attributi.allergeni).toBeUndefined();
    expect(attributi.bio).toBeUndefined();
    expect(stato.tabelle.schede_dalle_foto[0]).toMatchObject({ stato: 'approvata', decisa_da: 'admin-1' });
    expect(stato.tabelle.notifications).toHaveLength(1);
    expect(stato.tabelle.notifications[0]).toMatchObject({ user_id: 'negozio-1', category: 'system', link: `/seller/products/${PRODOTTO}/edit` });
    expect(String(stato.tabelle.notifications[0].body)).toContain('«Torta di mele della casa»');
    // Resta bozza perché allergeni e ingredienti li dichiara solo il negozio: l'avviso glielo dice.
    expect(r.corpo.data?.pubblicato).toBe(false);
    expect(String(stato.tabelle.notifications[0].body)).toMatch(/Per metterla in vetrina manca: .*Allergeni.*Ingredienti/);
  });

  // ─── Nicola, 9/12 sera: «io approvo tutto e tu glielo metti da solo nella sua pagina» ───
  it('«approva» su una scheda completa: il prodotto va in vetrina da solo e il negozio lo sa', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(stato.tabelle.products[0]).toMatchObject({ name: PROPOSTA_CASA.name, category_id: 'cat-casa', price: 3.5, status: 'available' });
    expect(r.corpo.data).toMatchObject({ pubblicato: true, perVendere: [] });
    expect(stato.tabelle.notifications[0]).toMatchObject({ title: 'Il tuo prodotto è in vetrina' });
    expect(String(stato.tabelle.notifications[0].body)).toContain('i clienti la vedono già');
  });

  it('senza prezzo la scheda entra ma il prodotto resta bozza, e l\'avviso dice che manca il prezzo', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    stato.tabelle.products[0].price = null;
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(stato.tabelle.products[0]).toMatchObject({ name: PROPOSTA_CASA.name, status: 'draft' });
    expect(r.corpo.data).toMatchObject({ pubblicato: false, perVendere: ['Prezzo'] });
    expect(String(stato.tabelle.notifications[0].body)).toContain('Per metterla in vetrina manca: Prezzo');
  });

  it('il database rifiuta la messa in vetrina: il testo approvato resta nella bozza e il negozio legge il motivo', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    stato.grilletto = (tabella, _r, valori) =>
      tabella === 'products' && valori.status === 'available'
        ? { code: '23514', message: 'Questo prodotto è stato tolto dalla vetrina dopo una segnalazione: può rimetterlo in vendita solo lo staff.' }
        : null;
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(stato.tabelle.products[0]).toMatchObject({ name: PROPOSTA_CASA.name, status: 'draft' });
    expect(stato.tabelle.schede_dalle_foto[0].stato).toBe('approvata');
    expect(r.corpo.data?.pubblicato).toBe(false);
    expect(String(stato.tabelle.notifications[0].body)).toContain('può rimetterlo in vendita solo lo staff');
  });

  it('il negozio tocca la bozza fra la scheda e la vetrina: resta bozza, niente scritto sopra di lui', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    stato.grilletto = (tabella) => {
      // Scritta la scheda nella bozza, il negozio cambia il nome dal suo modulo prima della messa in vetrina.
      if (tabella === 'products' && !stato.primaDiScrivere.products) {
        stato.primaDiScrivere.products = () => { stato.tabelle.products[0].name = 'Tagliere della nonna'; };
        stato.grilletto = null;
      }
      return null;
    };
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(stato.tabelle.products[0]).toMatchObject({ name: 'Tagliere della nonna', status: 'draft' });
    expect(r.corpo.data?.pubblicato).toBe(false);
    expect(String(stato.tabelle.notifications[0].body)).toContain('L\'hai appena modificata tu');
  });

  it('la pagina di Nicola sa già prima del «sì» se il prodotto andrà in vetrina o cosa manca', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    const casa = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    expect((casa.corpo.data!.schede![0].anteprima as Riga).perVendere).toEqual([]);
    bozzaConScheda('in_attesa');
    const torta = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    expect((torta.corpo.data!.schede![0].anteprima as Riga).perVendere).toEqual(expect.arrayContaining(['Allergeni', 'Ingredienti']));
  });

  it('«approva» non scrive sopra la descrizione e la categoria che il negozio ha già messo lui', async () => {
    bozzaConScheda('in_attesa');
    Object.assign(stato.tabelle.products[0], { description: 'La scrivo io: torta della domenica, con le mele del nostro orto.', category_id: 'cat-alimentari' });
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(stato.tabelle.products[0]).toMatchObject({
      name: PROPOSTA.name,
      description: 'La scrivo io: torta della domenica, con le mele del nostro orto.',
      category_id: 'cat-alimentari',
      price: 3.5,
      status: 'draft',
    });
    expect(r.corpo.data?.tenuti).toEqual(['descrizione', 'categoria']);
  });

  it('«approva» lascia il nome e le caratteristiche che il negozio ha cambiato, e mette il resto', async () => {
    bozzaConScheda('in_attesa');
    Object.assign(stato.tabelle.products[0], { name: 'Torta di mele della nonna', attributes: { confezione: 'Vassoio' }, unit: 'kg' });
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(stato.tabelle.products[0]).toMatchObject({
      name: 'Torta di mele della nonna',
      description: PROPOSTA.description,
      category_id: 'cat-dolci',
      unit: 'kg',
      tags: ['torta', 'mele'],
    });
    expect((stato.tabelle.products[0].attributes as Riga).confezione).toBe('Vassoio');
    expect(r.corpo.data?.tenuti).toEqual(['nome', 'caratteristiche (tipo di confezione)']);
  });

  it.each([
    ['con la maiuscola', { Peso: '500 g', Confezione: 'Scatola' }],
    ['con gli spazi', { ' peso ': '500 g', ' confezione': 'Scatola' }],
  ])('l AD scrive le chiavi %s: le caratteristiche del negozio restano sue', async (_caso, attributi) => {
    bozzaConScheda('in_attesa', { proposta: { ...PROPOSTA, attributes: attributi } });
    stato.tabelle.products[0].attributes = { peso: '1 kg', confezione: 'Barattolo' };
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(stato.tabelle.products[0].attributes).toEqual({ peso: '1 kg', confezione: 'Barattolo' });
    expect(r.corpo.data?.tenuti).toEqual(['caratteristiche (peso / quantità, tipo di confezione)']);
  });

  it('il negozio cambia una sola caratteristica: le altre dell AD entrano lo stesso', async () => {
    bozzaConScheda('in_attesa', { proposta: { ...PROPOSTA, attributes: { peso: '500 g', confezione: 'Scatola', marca: 'Forno Rossi' } } });
    stato.tabelle.products[0].attributes = { peso: '1 kg' };
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(stato.tabelle.products[0].attributes).toEqual({ peso: '1 kg', confezione: 'Scatola', marca: 'Forno Rossi' });
    expect(r.corpo.data?.tenuti).toEqual(['caratteristiche (peso / quantità)']);
  });

  it('se il negozio salva la descrizione proprio mentre Nicola approva, la sua resta e la scheda torna in attesa', async () => {
    bozzaConScheda('in_attesa');
    stato.primaDiScrivere.products = () => { stato.tabelle.products[0].description = 'Scritta adesso dal negozio.'; };
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status).toBe(409);
    expect(stato.tabelle.products[0]).toMatchObject({ description: 'Scritta adesso dal negozio.', name: 'Torta di mele', category_id: null });
    expect(stato.tabelle.schede_dalle_foto[0]).toMatchObject({ stato: 'in_attesa', decisa_da: null });
    expect(stato.tabelle.notifications).toHaveLength(0);
  });

  it('se il negozio ha già scritto tutto, «approva» non cambia niente e la scheda torna in attesa', async () => {
    bozzaConScheda('in_attesa');
    Object.assign(stato.tabelle.products[0], {
      name: 'Torta della nonna', description: 'Mia.', category_id: 'cat-alimentari', tags: ['mia'], attributes: { confezione: 'Vassoio' },
    });
    const prima = structuredClone(stato.tabelle.products[0]);
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toContain('il negozio ha già scritto lui');
    expect(stato.tabelle.products[0]).toEqual(prima);
    expect(stato.tabelle.schede_dalle_foto[0]).toMatchObject({ stato: 'in_attesa', decisa_da: null });
  });

  it('una scheda nata prima della fotografia di partenza tiene almeno descrizione e categoria già scritte', async () => {
    bozzaConScheda('in_attesa', { bozza_iniziale: null });
    Object.assign(stato.tabelle.products[0], { description: 'Scritta dal negozio.', category_id: 'cat-alimentari' });
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(stato.tabelle.products[0]).toMatchObject({ name: PROPOSTA.name, description: 'Scritta dal negozio.', category_id: 'cat-alimentari' });
  });

  it('se il negozio pubblica proprio mentre Nicola approva, la scheda non entra e torna in attesa', async () => {
    bozzaConScheda('in_attesa');
    stato.primaDiScrivere.products = () => { stato.tabelle.products[0].status = 'available'; };
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status).toBe(409);
    expect(stato.tabelle.products[0]).toMatchObject({ status: 'available', name: 'Torta di mele', description: null });
    expect(stato.tabelle.schede_dalle_foto[0]).toMatchObject({ stato: 'in_attesa', decisa_da: null });
    expect(stato.tabelle.notifications).toHaveLength(0);
  });

  it('un prodotto di un altro negozio non si tocca', async () => {
    bozzaConScheda('in_attesa');
    stato.tabelle.products[0].seller_id = 'negozio-2';
    const prima = { ...stato.tabelle.products[0] };
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status).toBe(404);
    expect(stato.tabelle.products[0]).toEqual(prima);
    expect(stato.tabelle.schede_dalle_foto[0]).toMatchObject({ stato: 'in_attesa' });
  });

  it('approvare una scheda non tocca le altre schede né gli altri prodotti', async () => {
    bozzaConScheda('in_attesa');
    stato.tabelle.products.push({ ...stato.tabelle.products[0], id: 'p-2', name: 'Crostata' });
    stato.tabelle.schede_dalle_foto.push({ ...stato.tabelle.schede_dalle_foto[0], id: 's-2', product_id: 'p-2' });
    expect((await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' })).status).toBe(200);
    expect(stato.tabelle.products.find((x) => x.id === 'p-2')).toMatchObject({ name: 'Crostata', description: null, category_id: null });
    expect(stato.tabelle.schede_dalle_foto.find((x) => x.id === 's-2')).toMatchObject({ stato: 'in_attesa' });
  });

  it('«scarta» lascia la bozza com è e lo dice al negozio, come promette il modulo', async () => {
    bozzaConScheda('in_attesa');
    const prima = { ...stato.tabelle.products[0] };
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'scarta' });
    expect(r.status).toBe(200);
    expect(stato.tabelle.schede_dalle_foto[0]).toMatchObject({ stato: 'scartata', decisa_da: 'admin-1' });
    expect(stato.tabelle.products[0]).toEqual(prima);
    expect(stato.tabelle.notifications).toEqual([expect.objectContaining({ user_id: 'negozio-1', link: `/seller/products/${PRODOTTO}/edit` })]);
    expect(String(stato.tabelle.notifications[0].body)).toContain('«Torta di mele»');
    expect(String(stato.tabelle.notifications[0].body)).not.toMatch(/rimand|Manda le foto/i);
    expect(r.corpo.data?.negozioAvvisato).toBe(true);
  });

  it('«scarta» su un prodotto che il negozio ha già pubblicato non gli manda un avviso sulla «bozza»', async () => {
    bozzaConScheda('in_attesa');
    stato.tabelle.products[0].status = 'available';
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'scarta' });
    expect(r.status).toBe(200);
    expect(stato.tabelle.schede_dalle_foto[0]).toMatchObject({ stato: 'scartata', decisa_da: 'admin-1' });
    expect(stato.tabelle.notifications).toHaveLength(0);
    // `null` = non serviva: la pagina lo dice a Nicola, invece di «il negozio ha ricevuto l'avviso».
    expect(r.corpo.data?.negozioAvvisato).toBeNull();
  });

  it('se allo scarto il prodotto non si legge per un guasto, Nicola sa che l avviso non è partito', async () => {
    bozzaConScheda('in_attesa');
    stato.mancanti = ['products'];
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'scarta' });
    expect(r.status).toBe(200);
    expect(stato.tabelle.schede_dalle_foto[0]).toMatchObject({ stato: 'scartata' });
    // false, non null: un guasto non vale «non era più in bozza».
    expect(r.corpo.data?.negozioAvvisato).toBe(false);
  });

  it('il pallino del menu conta solo le schede che aspettano Nicola, e senza tabella resta spento', async () => {
    bozzaConScheda('in_attesa');
    stato.tabelle.schede_dalle_foto.push(
      { id: 's-2', product_id: 'p-2', seller_id: 'negozio-2', stato: 'in_attesa', proposta: PROPOSTA },
      { id: 's-3', product_id: 'p-3', seller_id: 'negozio-1', stato: 'da_scrivere' },
      { id: 's-4', product_id: 'p-4', seller_id: 'negozio-1', stato: 'scartata' },
    );
    const r = await chiama(pannello.GET, '/api/admin/schede-dalle-foto?conteggio=1');
    expect(r.status).toBe(200);
    expect(r.corpo.data).toEqual({ daApprovare: 2 });
    stato.mancanti = ['schede_dalle_foto'];
    const spento = await chiama(pannello.GET, '/api/admin/schede-dalle-foto?conteggio=1');
    expect(spento.status).toBe(200);
    expect(spento.corpo.data).toEqual({ daApprovare: 0 });
  });

  it('due «approva» di fila applicano la scheda una volta sola', async () => {
    bozzaConScheda('in_attesa');
    expect((await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' })).status).toBe(200);
    stato.tabelle.products[0].description = 'Il negozio ha già corretto la descrizione a mano dopo l\'avviso.';
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status).toBe(409);
    expect(stato.tabelle.products[0].description).toBe('Il negozio ha già corretto la descrizione a mano dopo l\'avviso.');
    expect(stato.tabelle.notifications).toHaveLength(1);
  });

  it('se il negozio l ha già pubblicato la scheda non si applica e torna in attesa', async () => {
    bozzaConScheda('in_attesa');
    stato.tabelle.products[0].status = 'available';
    stato.tabelle.products[0].description = 'Scritta dal negozio.';
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status).toBe(409);
    expect(stato.tabelle.products[0]).toMatchObject({ status: 'available', description: 'Scritta dal negozio.', name: 'Torta di mele' });
    expect(stato.tabelle.schede_dalle_foto[0]).toMatchObject({ stato: 'in_attesa', decisa_da: null });
    expect(stato.tabelle.notifications).toHaveLength(0);
  });
});

/** Generatore deterministico (mulberry32): stessi casi a ogni giro. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const scegli = <T,>(r: () => number, xs: T[]): T => xs[Math.floor(r() * xs.length)];
const SAME = Symbol('same');

const testoX = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v));
const tagsX = (v: unknown) => JSON.stringify(Array.isArray(v) ? v.map(testoX) : []);
const vociX = (v: unknown): Record<string, string> => {
  const o: Record<string, string> = {};
  if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, x] of Object.entries(v as Riga)) o[chiaveCampo(k)] = testoX(x);
  return o;
};
const CATS: Record<string, string> = { 'cat-alimentari': 'Alimentari', 'cat-dolci': 'Alimentari › Dolci' };

// Dal terzo collaudo del 9/12/2026: 600 casi a caso (sempre gli stessi) fra quello che il negozio ha cambiato e
// quello che l'AD propone. Per ognuno: la pagina promette esattamente quello che «Approva» scrive, il lavoro del
// negozio (giudicato qui, non dal codice) non si sovrascrive, e prezzo, unità, stato e dichiarazioni non cambiano.
describe('anteprima e approvazione, su 600 casi', () => {
  beforeEach(() => { stato.utente = 'admin-1'; });

  it('la pagina promette quello che «Approva» scrive, e il lavoro del negozio resta suo', async () => {
    const r = rng(20261209);
    const problemi: string[] = [];
    let ok200 = 0, ko400 = 0, altri = 0;
    for (let i = 0; i < 600; i++) {
      const iniziale: Riga = {
        name: 'Torta di mele',
        description: scegli(r, [null, '']),
        category_id: null,
        tags: scegli(r, [[], null, ['nuovo']]),
        attributes: scegli(r, [{}, null, { confezione: 'Busta' }]),
      };
      const mod = {
        name: scegli(r, [SAME, SAME, 'Torta della nonna', 'Torta di mele ']),
        description: scegli(r, [SAME, SAME, '', 'La scrivo io, torta della domenica.', '   ']),
        category_id: scegli(r, [SAME, SAME, 'cat-alimentari', 'cat-dolci']),
        tags: scegli(r, [SAME, SAME, [], ['mia'], ['Torta', 'mele'], null, ['nuovo']]),
        attributes: scegli(r, [SAME, SAME, {}, { peso: '1 kg' }, { Peso: '1 kg' }, { confezione: 'Vassoio' }, { bio: false }, { peso: '' },
          { allergeni: 'glutine' }, { confezione: 'Busta', marca: 'Mia' }, { ' peso ': '2 kg' }, null]),
      } as Record<string, unknown>;
      const attuale: Riga = { ...iniziale };
      for (const [k, v] of Object.entries(mod)) if (v !== SAME) attuale[k] = structuredClone(v);
      const attrProp: Riga = {};
      if (r() < 0.6) attrProp[scegli(r, ['peso', 'Peso', 'PESO', ' peso ', 'peso-netto'])] = '500 g';
      if (r() < 0.6) attrProp[scegli(r, ['confezione', 'Confezione', ' CONFEZIONE'])] = scegli(r, ['Scatola', 'Busta', 'Scatolone']);
      if (r() < 0.4) attrProp.marca = 'Forno Rossi';
      if (r() < 0.3) attrProp.allergeni = 'uova';
      if (r() < 0.3) attrProp.Bio = 'sì';
      if (r() < 0.3) attrProp.vegano = 'true';
      const proposta: Riga = {
        description: 'Torta di mele a fette sottili su una base morbida, come si vede nelle foto.',
        category_slug: 'alimentari',
        ...(r() < 0.7 ? { name: scegli(r, ['Torta di mele della casa', 'Torta di mele']) } : {}),
        ...(r() < 0.6 ? { subcategory_name: scegli(r, ['Dolci', 'dolci ', 'Inesistente']) } : {}),
        ...(r() < 0.7 ? { tags: scegli(r, [['torta', 'mele'], ['Torta', ' Mele '], ['nuovo']]) } : {}),
        ...(Object.keys(attrProp).length ? { attributes: attrProp } : {}),
      };
      bozzaConScheda('in_attesa', { proposta, bozza_iniziale: structuredClone(iniziale) });
      Object.assign(stato.tabelle.products[0], structuredClone(attuale));
      const prima = structuredClone(stato.tabelle.products[0]);
      const g = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
      const s = g.corpo.data?.schede?.[0] as Riga | undefined;
      const a = s?.anteprima as Riga | null | undefined;
      const caso = `#${i} ini=${JSON.stringify(iniziale)} att=${JSON.stringify(attuale)} prop=${JSON.stringify(proposta)}`;
      if (!a) { problemi.push(`${caso} → anteprima assente`); continue; }
      const p = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
      const dopo = stato.tabelle.products[0];
      if (p.status === 200) ok200++; else if (p.status === 400) ko400++; else altri++;
      if (a.nienteDaCambiare && p.status === 200) problemi.push(`${caso} → anteprima «niente da cambiare» ma approvazione 200`);
      if (!a.nienteDaCambiare && p.status !== 200) problemi.push(`${caso} → anteprima entra qualcosa ma POST ${p.status} ${p.corpo.error?.message}`);
      if (p.status !== 200) { if (JSON.stringify(dopo) !== JSON.stringify(prima)) problemi.push(`${caso} → POST ${p.status} ma prodotto cambiato`); continue; }
      // 1. anteprima = quello che è entrato
      const atteso = (campo: string, ant: unknown) => (ant == null ? prima[campo] : ant);
      if (dopo.name !== atteso('name', a.nome)) problemi.push(`${caso} → nome: anteprima ${JSON.stringify(a.nome)}, dopo ${JSON.stringify(dopo.name)}`);
      if (dopo.description !== atteso('description', a.descrizione)) problemi.push(`${caso} → descrizione divergente`);
      if (a.categoria == null ? dopo.category_id !== prima.category_id : CATS[String(dopo.category_id)] !== a.categoria) problemi.push(`${caso} → categoria: anteprima ${a.categoria}, dopo ${dopo.category_id}`);
      if (JSON.stringify(dopo.tags) !== JSON.stringify(a.paroleChiave == null ? prima.tags : a.paroleChiave)) problemi.push(`${caso} → tags: anteprima ${JSON.stringify(a.paroleChiave)}, dopo ${JSON.stringify(dopo.tags)}`);
      const pa = (prima.attributes ?? {}) as Riga; const da = (dopo.attributes ?? {}) as Riga;
      const diff: Record<string, string> = {};
      for (const k of new Set([...Object.keys(pa), ...Object.keys(da)])) if (JSON.stringify(pa[k] ?? null) !== JSON.stringify(da[k] ?? null)) diff[k] = String(da[k] ?? '');
      if (JSON.stringify(Object.entries(diff).sort()) !== JSON.stringify(Object.entries(a.caratteristiche as Riga).sort())) problemi.push(`${caso} → caratteristiche: anteprima ${JSON.stringify(a.caratteristiche)}, cambiate ${JSON.stringify(diff)}`);
      if (JSON.stringify(p.corpo.data?.tenuti) !== JSON.stringify(a.tenuti)) problemi.push(`${caso} → tenuti divergenti ${JSON.stringify(p.corpo.data?.tenuti)} vs ${JSON.stringify(a.tenuti)}`);
      // 2. il lavoro del negozio (giudicato da qui, non dal codice) resta suo
      if (testoX(attuale.name) !== testoX(iniziale.name) && dopo.name !== attuale.name) problemi.push(`${caso} → NOME DEL NEGOZIO SOVRASCRITTO: ${dopo.name}`);
      if (testoX(attuale.description) !== testoX(iniziale.description) && dopo.description !== attuale.description) problemi.push(`${caso} → DESCRIZIONE DEL NEGOZIO SOVRASCRITTA`);
      if (attuale.category_id !== iniziale.category_id && dopo.category_id !== attuale.category_id) problemi.push(`${caso} → CATEGORIA DEL NEGOZIO SOVRASCRITTA: ${dopo.category_id}`);
      if (tagsX(attuale.tags) !== tagsX(iniziale.tags) && JSON.stringify(dopo.tags) !== JSON.stringify(attuale.tags)) problemi.push(`${caso} → TAG DEL NEGOZIO SOVRASCRITTI: ${JSON.stringify(dopo.tags)}`);
      const vi0 = vociX(iniziale.attributes), va = vociX(attuale.attributes), vd = vociX(dopo.attributes);
      for (const k of new Set([...Object.keys(vi0), ...Object.keys(va)])) {
        if ((vi0[k] ?? '') !== (va[k] ?? '') && (vd[k] ?? '') !== (va[k] ?? '')) problemi.push(`${caso} → CARATTERISTICA ${k} DEL NEGOZIO SOVRASCRITTA: ${vd[k]} (negozio: ${va[k]})`);
      }
      // chiavi doppie: una chiave che si legge uguale a una del negozio, aggiunta accanto
      const chiaviDopo = Object.keys(da).map(chiaveCampo);
      if (new Set(chiaviDopo).size !== chiaviDopo.length) problemi.push(`${caso} → chiavi doppie dopo: ${JSON.stringify(da)}`);
      // 3. mai
      for (const c of ['price', 'unit', 'status']) if (dopo[c] !== prima[c]) problemi.push(`${caso} → ${c} cambiato`);
      for (const c of ['allergeni', 'ingredienti']) if (JSON.stringify(da[c]) !== JSON.stringify(pa[c])) problemi.push(`${caso} → ${c} cambiato`);
    }
    expect(problemi.slice(0, 25)).toEqual([]);
    // Il conto deve aver guardato qualcosa: quasi tutti i casi arrivano alla scrittura.
    expect(ok200).toBeGreaterThan(500);
    expect(ok200 + ko400 + altri).toBe(600);
  });
});

describe('collaudo del 9/12 sera · la vetrina vuole i pezzi e dice la verità sul negozio', () => {
  it('il modulo manda i pezzi: il prodotto nasce con quella disponibilità', async () => {
    const r = await chiama(negozio.POST, '/api/seller/schede-dalle-foto', { nome: 'Torta di mele', prezzo: '3,50', pezzi: '4', foto: [FOTO] });
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    expect(stato.tabelle.products[0]).toMatchObject({ stock: 4, status: 'draft' });
  });

  it('senza i pezzi (un modulo vecchio) non nasce niente: il negozio li deve scrivere', async () => {
    // Secondo collaudo del 9/12: senza pezzi il prodotto nasceva con zero e restava bozza senza un perché chiaro.
    const r = await chiama(negozio.POST, '/api/seller/schede-dalle-foto', { nome: 'Torta di mele', prezzo: '3,50', foto: [FOTO] });
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toContain('Scrivi quanti pezzi hai');
    expect(stato.tabelle.products).toHaveLength(0);
  });

  it('pezzi sbagliati: 400 con la frase giusta, e nessun prodotto', async () => {
    for (const [pezzi, frase] of [
      ['tanti', 'Scrivi quanti pezzi hai'],
      ['tre', 'in cifre'],
      ['', 'Scrivi quanti pezzi hai'],
      ['-1', 'almeno 1'],
      ['0', 'almeno 1'],
      ['2.5', 'numero intero'],
      ['10001', 'troppi pezzi'],
      ['1000000', 'troppi pezzi'],
    ] as const) {
      stato.tabelle.products = [];
      const r = await chiama(negozio.POST, '/api/seller/schede-dalle-foto', { nome: 'Torta', prezzo: 3, pezzi, foto: [FOTO] });
      expect(r.status, pezzi).toBe(400);
      expect(r.corpo.error?.message, pezzi).toContain(frase);
      expect(stato.tabelle.products, pezzi).toHaveLength(0);
    }
  });

  it('con disponibilità 0 il prodotto resta bozza: in vetrina sarebbe «Esaurito»', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    stato.tabelle.products[0].stock = 0;
    const anteprima = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    expect((anteprima.corpo.data!.schede![0].anteprima as Riga).perVendere).toEqual(['Disponibilità (pezzi)']);
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(stato.tabelle.products[0]).toMatchObject({ name: PROPOSTA_CASA.name, status: 'draft' });
    expect(r.corpo.data).toMatchObject({ pubblicato: false, perVendere: ['Disponibilità (pezzi)'] });
    expect(String(stato.tabelle.notifications[0].body)).toContain('Per metterla in vetrina manca: Disponibilità (pezzi)');
  });

  it('disponibilità illimitata, o tenuta sulle varianti: va in vendita', async () => {
    for (const extra of [{ stock: null }, { stock: 0, has_variants: true }]) {
      bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
      conLaCasa();
      Object.assign(stato.tabelle.products[0], extra);
      stato.tabelle.notifications = [];
      const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
      expect(r.corpo.data?.pubblicato, JSON.stringify(extra)).toBe(true);
    }
  });

  it('negozio in prova o in verifica: va in vendita, ma nessuno promette che i clienti lo vedono', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    stato.inVetrina = false;
    const anteprima = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    expect(anteprima.corpo.data!.schede![0].negozioInVetrina).toBe(false);
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.corpo.data).toMatchObject({ pubblicato: true, visibileAiClienti: false });
    expect(stato.tabelle.notifications[0]).toMatchObject({ title: 'Il tuo prodotto è in vendita' });
    const testo = String(stato.tabelle.notifications[0].body);
    expect(testo).toContain('I clienti la vedranno quando il tuo negozio sarà online');
    expect(testo).not.toContain('vedono già');
  });

  it('se il database non risponde sulla vetrina del negozio, l\'avviso non promette niente', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    stato.inVetrina = 'errore';
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.corpo.data).toMatchObject({ pubblicato: true, visibileAiClienti: null });
    const testo = String(stato.tabelle.notifications[0].body);
    expect(testo).not.toMatch(/vedono già|vedranno|online/);
    expect(stato.tabelle.notifications[0]).toMatchObject({ title: 'Il tuo prodotto è in vendita' });
  });

  it('la card sa del prodotto tolto dallo staff prima del clic', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    stato.tabelle.products[0].tolto_dallo_staff_at = '2026-12-08T10:00:00.000Z';
    const r = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    expect((r.corpo.data!.schede![0].anteprima as Riga).perVendere).toEqual(['il via libera dello staff, che aveva tolto il prodotto dalla vendita']);
  });
});

describe('collaudo · le prove che mancavano alla seconda scrittura', () => {
  const fraLeDueScritture = (cambia: () => void) => {
    stato.grilletto = (tabella) => {
      if (tabella === 'products' && !stato.primaDiScrivere.products) {
        stato.primaDiScrivere.products = cambia;
        stato.grilletto = null;
      }
      return null;
    };
  };
  it('K1 · il negozio nasconde il prodotto fra le due scritture: non si rimette in vetrina', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    fraLeDueScritture(() => { stato.tabelle.products[0].status = 'sold'; });
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status).toBe(200);
    expect(stato.tabelle.products[0].status).toBe('sold');
    expect(r.corpo.data?.pubblicato).toBe(false);
  });
  it('K2 · il negozio riscrive la descrizione fra le due scritture: la sua non va in vetrina senza di lui', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    fraLeDueScritture(() => { stato.tabelle.products[0].description = 'La scrivo io, questa descrizione.'; });
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(stato.tabelle.products[0]).toMatchObject({ description: 'La scrivo io, questa descrizione.', status: 'draft' });
    expect(r.corpo.data?.pubblicato).toBe(false);
  });
  it('K3 · un guasto (non una regola) sulla messa in vetrina: resta bozza e il negozio legge «guasto», non «l hai modificata tu»', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    stato.grilletto = (tabella, _r, valori) => (tabella === 'products' && valori.status === 'available' ? { code: 'XX000', message: 'connessione persa' } : null);
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(stato.tabelle.products[0].status).toBe('draft');
    expect(r.corpo.data).toMatchObject({ pubblicato: false, perVendere: ['non è entrata in vetrina per un guasto passeggero'] });
    expect(String(stato.tabelle.notifications[0].body)).toContain('Non siamo riusciti a metterla in vetrina adesso');
  });
  it('K4 · la traccia della modifica dice che il prodotto è andato in vetrina', async () => {
    vi.mocked(writeAudit).mockClear();
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    const voce = vi.mocked(writeAudit).mock.calls.at(-1)?.[0] as unknown as { metadata: { dopo: Record<string, unknown> } };
    expect(voce.metadata.dopo.status).toBe('available');
  });
});

describe('il controllo della scheda (9/12 sera): guarda tutto il prodotto prima della vetrina', () => {
  it('la porta rimanda all\'AD una proposta con una promessa che il negozio non ha scritto', async () => {
    bozzaConScheda('da_scrivere');
    const r = await dallAd({ product_id: PRODOTTO, proposta: { ...PROPOSTA, description: `${PROPOSTA.description} La più buona di Piacenza.` } });
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toContain('Il controllo della scheda l\'ha fermata');
    expect(r.corpo.error?.message).toContain('la piu buona');
    expect(stato.tabelle.schede_dalle_foto[0].stato).toBe('da_scrivere');
  });

  it('un allergene scritto dall\'AD in un alimento torna all\'AD; se l\'ha scritto il negozio, passa', async () => {
    bozzaConScheda('da_scrivere');
    const conBurro = { ...PROPOSTA, description: `${PROPOSTA.description} Fatta col burro.` };
    const fermata = await dallAd({ product_id: PRODOTTO, proposta: conBurro });
    expect(fermata.status).toBe(400);
    expect(fermata.corpo.error?.message).toContain('allergeni e ingredienti li scrive solo il negozio');
    stato.tabelle.products[0].name = 'Torta di mele al burro';
    const passata = await dallAd({ product_id: PRODOTTO, proposta: conBurro });
    expect(passata.status, JSON.stringify(passata.corpo)).toBe(200);
  });

  it('la stessa parola in un oggetto di casa non è un allergene', async () => {
    bozzaConScheda('da_scrivere');
    conLaCasa();
    const r = await dallAd({ product_id: PRODOTTO, proposta: { ...PROPOSTA_CASA, description: `${PROPOSTA_CASA.description} Color burro.` } });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
  });

  it('un telefono nel nome del negozio: la scheda entra, il prodotto resta bozza e il negozio sa perché', async () => {
    bozzaConScheda('in_attesa', { proposta: { ...PROPOSTA_CASA, name: undefined } });
    conLaCasa();
    stato.tabelle.products[0].name = 'Tagliere 333 1234567';
    const anteprima = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    const a = anteprima.corpo.data!.schede![0].anteprima as Riga;
    expect(a.controllo).toEqual([expect.stringContaining('333 1234567')]);
    expect(a.controlloFerma).toBe(false);
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(stato.tabelle.products[0]).toMatchObject({ description: PROPOSTA_CASA.description, status: 'draft' });
    expect(r.corpo.data?.pubblicato).toBe(false);
    const testo = String(stato.tabelle.notifications[0].body);
    expect(testo).toContain('Non l\'abbiamo messa in vendita da sola');
    expect(testo).toContain('i contatti fuori da MyCity non vanno nella scheda');
  });

  it('un testo dell\'AD che le regole fermano arriva all\'«Approva»: non entra, e la card lo dice prima', async () => {
    // Una proposta salvata prima che la regola esistesse: la porta oggi l'avrebbe rimandata all'AD.
    bozzaConScheda('in_attesa', { proposta: { ...PROPOSTA_CASA, description: `${PROPOSTA_CASA.description} Garantito a vita.` } });
    conLaCasa();
    const anteprima = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    expect((anteprima.corpo.data!.schede![0].anteprima as Riga).controlloFerma).toBe(true);
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status).toBe(409);
    expect(r.corpo.error?.message).toContain('nel testo dell\'AD');
    expect(stato.tabelle.products[0]).toMatchObject({ name: 'Torta di mele', description: null, status: 'draft' });
    expect(stato.tabelle.schede_dalle_foto[0].stato).toBe('in_attesa');
    expect(stato.tabelle.notifications).toHaveLength(0);
  });

  it('un alimento sulla sola radice «Alimentari» non va in vendita da solo', async () => {
    bozzaConScheda('in_attesa', { proposta: { ...PROPOSTA, subcategory_name: undefined, attributes: { confezione: 'Scatola' } } });
    // Il negozio ha già scritto le sue dichiarazioni: senza la sottocategoria il resto sarebbe completo.
    stato.tabelle.products[0].attributes = { allergeni: 'glutine, uova', ingredienti: 'farina, mele, uova, zucchero' };
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.data?.pubblicato).toBe(false);
    expect(r.corpo.data?.perVendere).toEqual(expect.arrayContaining([expect.stringContaining('sottocategoria degli alimenti')]));
    expect(stato.tabelle.products[0].status).toBe('draft');
  });
});

// ─── I cinque controlli della scheda (10/12, Nicola: «fai le prime 5») sulle rotte vere ───────────────────────────
describe('10/12 · il controllo guarda il prodotto dentro il suo negozio', () => {
  const ALTRO = (id: string, extra: Riga) => ({
    id, seller_id: 'negozio-1', name: 'Altro', description: null, price: 20, status: 'available', images: [FOTO],
    attributes: {}, tags: [], category_id: 'cat-casa', has_variants: false, unit: 'pezzo', compare_at_price: null,
    condition: null, stock: 3, ...extra,
  });

  it('allergeni dichiarati «nessuno» su una torta con le uova: la scheda entra, il prodotto resta bozza e il negozio sa perché', async () => {
    bozzaConScheda('in_attesa');
    stato.tabelle.products[0].attributes = { allergeni: 'Nessuno dei 14 allergeni', ingredienti: 'mele, uova, zucchero' };
    const anteprima = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    const a = anteprima.corpo.data!.schede![0].anteprima as Riga;
    expect((a.controllo as string[]).join(' | ')).toContain("allergeni: «uova» — fra gli allergeni scritti non c'è uova");
    expect(a.controlloFerma).toBe(false);
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.data).toMatchObject({ pubblicato: false });
    expect(stato.tabelle.products[0].status).toBe('draft');
    const avviso = String(stato.tabelle.notifications[0].body);
    expect(avviso).toContain("nella scheda c'è «uova»: fra gli allergeni scritti non c'è uova");
    expect(avviso).toContain('Guardala dal tuo pannello');
  });

  it('allergeni che tornano: va in vetrina da solo', async () => {
    bozzaConScheda('in_attesa');
    stato.tabelle.products[0].attributes = { allergeni: 'glutine, uova', ingredienti: 'mele, uova, farina di grano' };
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.corpo.data, JSON.stringify(r.corpo)).toMatchObject({ pubblicato: true });
  });

  it('un doppione nello stesso negozio: resta bozza, e l\'avviso dice che c\'è già', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    stato.tabelle.products.push(ALTRO('altro-1', { name: 'Tagliere in legno di ulivo!' }));
    // Nicola lo vede prima del clic, nella card.
    const anteprima = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    const a = anteprima.corpo.data!.schede![0].anteprima as Riga;
    expect((a.controllo as string[]).join(' | ')).toContain("nel negozio c'è già un prodotto con questo nome (in vendita)");
    expect(a.controlloFerma).toBe(false);
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.corpo.data, JSON.stringify(r.corpo)).toMatchObject({ pubblicato: false });
    expect(String(stato.tabelle.notifications[0].body)).toContain("nel negozio c'è già un prodotto con questo nome (in vendita)");
  });

  it('un doppione di un altro negozio non conta, né nella card né all\'«Approva»', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    stato.tabelle.products.push(ALTRO('altro-1', { name: 'Tagliere in legno di ulivo', seller_id: 'negozio-2' }));
    const anteprima = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    const a = anteprima.corpo.data!.schede![0].anteprima as Riga;
    expect(a.controllo).toEqual([]);
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.corpo.data, JSON.stringify(r.corpo)).toMatchObject({ pubblicato: true });
  });

  it('con le schede di due negozi in lista, la card di uno non vede i prodotti dell\'altro', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    stato.tabelle.profiles.push({ id: 'negozio-2', store_name: 'Bottega Due', full_name: 'Altro titolare' });
    stato.tabelle.products.push(
      { ...stato.tabelle.products[0], id: 'prodotto-2', seller_id: 'negozio-2' },
      ALTRO('altro-1', { name: 'Tagliere in legno di ulivo', seller_id: 'negozio-2' }),
    );
    stato.tabelle.schede_dalle_foto.push({
      ...stato.tabelle.schede_dalle_foto[0], id: 'scheda-2', product_id: 'prodotto-2', seller_id: 'negozio-2',
    });
    const anteprima = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    const schede = anteprima.corpo.data!.schede as Riga[];
    const delPrimo = schede.find((s) => s.id === SCHEDA)!.anteprima as Riga;
    expect(delPrimo.controllo).toEqual([]);
  });

  it('un prezzo da pochi centesimi al grammo non è un errore di battitura: va in vetrina', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    Object.assign(stato.tabelle.products[0], { price: 0.05, unit: 'g' });
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.corpo.data, JSON.stringify(r.corpo)).toMatchObject({ pubblicato: true });
  });

  it('un prezzo dieci volte sotto i taglieri del negozio: resta bozza col prezzo di confronto', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    stato.tabelle.products.push(
      ALTRO('a', { name: 'Tagliere in rovere', price: 40 }),
      ALTRO('b', { name: 'Tagliere grande', price: 45 }),
      ALTRO('c', { name: 'Taglieri da aperitivo', price: 50 }),
    );
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.corpo.data, JSON.stringify(r.corpo)).toMatchObject({ pubblicato: false });
    expect(String(stato.tabelle.notifications[0].body)).toContain(
      'costa 3,50 €, ma gli altri prodotti simili del negozio costano intorno a 45,00 €',
    );
  });

  it('nella stessa categoria ma con un altro nome di testa non è un prodotto simile: niente confronto', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    stato.tabelle.products.push(
      ALTRO('a', { name: 'Pentola in acciaio', price: 40 }),
      ALTRO('b', { name: 'Padella antiaderente', price: 45 }),
      ALTRO('c', { name: 'Casseruola in rame', price: 50 }),
    );
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.corpo.data, JSON.stringify(r.corpo)).toMatchObject({ pubblicato: true });
  });

  it('su un alimento a cui mancano gli allergeni, il dubbio sul prezzo arriva lo stesso al negozio', async () => {
    bozzaConScheda('in_attesa');
    const DOLCE = (id: string, name: string, price: number) => ALTRO(id, { name, price, category_id: 'cat-dolci' });
    stato.tabelle.products.push(DOLCE('a', 'Torta al cioccolato', 35), DOLCE('b', 'Torta della nonna', 38), DOLCE('c', 'Torte di compleanno', 40));
    const anteprima = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    const a = anteprima.corpo.data!.schede![0].anteprima as Riga;
    expect((a.perVendere as string[]).length).toBeGreaterThan(0);
    expect((a.controllo as string[]).join(' | ')).toContain('costano intorno a 38,00 €');
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.corpo.data, JSON.stringify(r.corpo)).toMatchObject({ pubblicato: false });
    expect((r.corpo.data as Riga).perVendere as string[]).toEqual(expect.arrayContaining([expect.stringContaining('costano intorno a 38,00 €')]));
    const avviso = String(stato.tabelle.notifications[0].body);
    expect(avviso).toContain('Per metterla in vetrina manca:');
    expect(avviso).toContain('Guarda anche questo: costa 3,50 €, ma gli altri prodotti simili del negozio costano intorno a 38,00 €');
    expect(avviso).toContain('Completala dal tuo pannello e pubblicala.');
  });

  it('due soli prodotti simili non bastano per il confronto del prezzo', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    stato.tabelle.products.push(ALTRO('a', { name: 'Tagliere in rovere', price: 40 }), ALTRO('b', { name: 'Tagliere grande', price: 45 }));
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.corpo.data, JSON.stringify(r.corpo)).toMatchObject({ pubblicato: true });
  });

  it('un vietato scritto dal negozio: il messaggio non dice «pubblicala tu», e non promette una persona che non c\'è', async () => {
    bozzaConScheda('in_attesa', { proposta: PROPOSTA_CASA });
    conLaCasa();
    stato.tabelle.products[0].attributes = { materiale: 'imitazione Rolex' };
    const r = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(r.corpo.data, JSON.stringify(r.corpo)).toMatchObject({ pubblicato: false });
    const avviso = String(stato.tabelle.notifications[0].body);
    expect(avviso).toContain("Se pensi che sia un errore, scrivicelo da «Scrivi all'AD».");
    expect(avviso).not.toContain('pubblicala tu');
    expect(avviso).not.toContain('una persona di MyCity');
  });

  it('un alimento in una categoria che non è di cibo: la porta lo lascia passare, l\'«Approva» lo lascia bozza col perché', async () => {
    bozzaConScheda('da_scrivere');
    conLaCasa();
    const r = await dallAd({ product_id: PRODOTTO, proposta: { ...PROPOSTA_CASA, name: 'Biscotti al burro della casa' } });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    const anteprima = await chiama(pannello.GET, '/api/admin/schede-dalle-foto');
    const a = anteprima.corpo.data!.schede![0].anteprima as Riga;
    expect((a.controllo as string[]).join(' | ')).toMatch(/categoria: «biscotti» — sembra un alimento/);
    expect(a.controlloFerma).toBe(false);
    const ok = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(ok.status, JSON.stringify(ok.corpo)).toBe(200);
    expect(ok.corpo.data).toMatchObject({ pubblicato: false });
    expect(stato.tabelle.products[0].status).toBe('draft');
    expect(String(stato.tabelle.notifications[0].body)).toContain("nel nome c'è «biscotti»: sembra un alimento");
  });

  it('un cappotto color panna in «Casa» non è un alimento: passa la porta e va in vetrina', async () => {
    bozzaConScheda('da_scrivere');
    conLaCasa();
    stato.tabelle.products[0].name = 'Cappotto doppiopetto panna';
    stato.tabelle.schede_dalle_foto[0].bozza_iniziale = { name: 'Cappotto doppiopetto panna', description: null, category_id: null, tags: [], attributes: {} };
    const { name: _senzaNome, ...senzaNome } = PROPOSTA_CASA;
    void _senzaNome;
    const r = await dallAd({ product_id: PRODOTTO, proposta: { ...senzaNome, description: 'Cappotto doppiopetto in lana, color panna.' } });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    const ok = await chiama(pannello.POST, '/api/admin/schede-dalle-foto', { id: SCHEDA, azione: 'approva' });
    expect(ok.corpo.data, JSON.stringify(ok.corpo)).toMatchObject({ pubblicato: true });
  });

  it('un oggetto da cucina in «Casa» passa la porta', async () => {
    bozzaConScheda('da_scrivere');
    conLaCasa();
    const r = await dallAd({ product_id: PRODOTTO, proposta: { ...PROPOSTA_CASA, name: 'Coltello da pane in acciaio' } });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
  });
});
