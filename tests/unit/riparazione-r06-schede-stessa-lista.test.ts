import { describe, it, expect, vi, beforeEach } from 'vitest';
import { logger } from '@/lib/logger';

/**
 * La card di «Da approvare» (GET /api/admin/schede-dalle-foto) e l'«Approva» (POST) devono confrontare la STESSA lista
 * di altri prodotti del negozio: è da lì che escono il doppione e il prezzo fuori scala, cioè se il prodotto va in
 * vetrina da solo. Il finto PostgREST qui sotto fa come quello vero: rispetta `order`, taglia a `limit` e comunque a
 * `max_rows` (1000, supabase/config.toml), dà il conteggio esatto, e senza `order` non promette nessun ordine (con
 * `ordineCheCambia` due letture uguali tornano in ordine diverso).
 *
 * Casi (dato → atteso):
 *  · due negozi in coda, quello con mille prodotti scritto per primo, e un doppione nell'altro → la card e l'«Approva»
 *    vedono tutte e due il doppione; nessun avviso di troncamento (nessun negozio è oltre il tetto);
 *  · un negozio con più prodotti del tetto, righe in un ordine diverso da quello degli id, il doppione dentro o fuori
 *    dai primi per id → la card e l'«Approva» dicono la stessa cosa, e il registro dichiara che il controllo ha letto
 *    solo una parte (letti 1000 su 1202).
 */

type Riga = Record<string, unknown>;

const MAX_ROWS = 1000;

const stato = vi.hoisted(() => ({
  tabelle: {} as Record<string, Record<string, unknown>[]>,
  sequenza: 0,
  /** Senza `order`, le letture dei prodotti di un negozio tornano una nell'ordine del disco e una al contrario. */
  ordineCheCambia: false,
  lettureSenzaOrdine: 0,
}));

function client() {
  return {
    async rpc(nome: string) {
      if (nome !== 'negozio_in_vetrina') return { data: null, error: { code: 'PGRST202', message: `rpc ${nome}` } };
      return { data: true, error: null };
    },
    from(tabella: string) {
      let filtri: Array<(r: Riga) => boolean> = [];
      let colonneFiltrate: string[] = [];
      let operazione: 'select' | 'update' | 'insert' = 'select';
      let valori: Riga | Riga[] = {};
      let soloConteggio = false;
      let contaAnche = false;
      let tetto: number | null = null;
      let ordine: { col: string; asc: boolean } | null = null;
      const righe = () => (stato.tabelle[tabella] ??= []);

      const esegui = (): { data: unknown; error: unknown; count?: number | null } => {
        if (operazione === 'insert') {
          const nuove = (Array.isArray(valori) ? valori : [valori]).map((v) => {
            const riga: Riga = { id: `${tabella}-${++stato.sequenza}`, ...v };
            righe().push(riga);
            return riga;
          });
          return { data: nuove, error: null };
        }
        let trovate = righe().filter((r) => filtri.every((f) => f(r)));
        if (operazione === 'update') {
          for (const r of trovate) Object.assign(r, valori);
          return { data: trovate.map((r) => ({ ...r })), error: null };
        }
        const totale = trovate.length;
        if (ordine) {
          const { col, asc } = ordine;
          trovate = [...trovate].sort((a, b) => {
            const x = String(a[col] ?? '');
            const y = String(b[col] ?? '');
            return (x < y ? -1 : x > y ? 1 : 0) * (asc ? 1 : -1);
          });
        } else if (stato.ordineCheCambia && tabella === 'products' && colonneFiltrate.includes('seller_id')) {
          stato.lettureSenzaOrdine += 1;
          if (stato.lettureSenzaOrdine % 2 === 0) trovate = [...trovate].reverse();
        }
        if (tetto !== null) trovate = trovate.slice(0, tetto);
        trovate = trovate.slice(0, MAX_ROWS);
        if (soloConteggio) return { data: null, error: null, count: totale };
        return { data: trovate.map((r) => ({ ...r })), error: null, count: contaAnche ? totale : null };
      };

      const q = {
        select(_c = '*', opz?: { count?: string; head?: boolean }) {
          if (opz?.head) soloConteggio = true;
          else if (opz?.count) contaAnche = true;
          return q;
        },
        insert(v: Riga | Riga[]) { operazione = 'insert'; valori = v; return q; },
        update(v: Riga) { operazione = 'update'; valori = v; return q; },
        eq(col: string, val: unknown) {
          colonneFiltrate = [...colonneFiltrate, col];
          filtri = [...filtri, (r) => val !== null && r[col] === val];
          return q;
        },
        in(col: string, vals: unknown[]) {
          colonneFiltrate = [...colonneFiltrate, col];
          filtri = [...filtri, (r) => vals.includes(r[col])];
          return q;
        },
        is(col: string, val: null) { filtri = [...filtri, (r) => (val === null ? r[col] == null : r[col] === val)]; return q; },
        order(col: string, opz?: { ascending?: boolean }) { ordine = { col, asc: opz?.ascending !== false }; return q; },
        limit(n: number) { tetto = n; return q; },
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
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: vi.fn(async () => undefined) }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimitAsync: vi.fn(async () => ({ allowed: true, retryAfterSec: 0 })),
  getClientIp: () => '1.2.3.4',
}));
vi.mock('@/lib/api/middleware', () => {
  const avvolgi = (gestore: (ctx: Record<string, unknown>) => unknown) => (req: Request) =>
    gestore({ req, user: { id: 'nicola' }, profile: { role: 'admin', is_approved: true } });
  return {
    withAdminAuth: avvolgi,
    withAdminAuthRateLimit: (_o: unknown, g: (ctx: Record<string, unknown>) => unknown) => avvolgi(g),
  };
});

import * as pannello from '@/app/api/admin/schede-dalle-foto/route';

type Rotta = (req: Request) => Promise<Response>;
const chiama = async (rotta: unknown, corpo?: unknown) => {
  const r = await (rotta as Rotta)(new Request('https://mycity.example/api/admin/schede-dalle-foto', {
    method: corpo === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-proto': 'https' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  }));
  return { status: r.status, corpo: (await r.json()) as { ok: boolean; data?: Riga & { schede?: Riga[] }; error?: { message: string } } };
};

const FOTO = 'https://progetto.supabase.co/storage/v1/object/public/products/tagliere.jpg';
const PROPOSTA = {
  name: 'Tagliere in legno di ulivo',
  description: 'Tagliere in legno di ulivo fatto a mano, con le venature che si vedono nelle foto: per pane e salumi.',
  category_slug: 'casa',
  tags: ['tagliere', 'ulivo'],
};
const SCHEDA_A = '99999999-2222-4333-8444-00000000000a';
const SCHEDA_B = '99999999-2222-4333-8444-00000000000b';
const DOPPIONE = "nel negozio c'è già un prodotto con questo nome";

/** La bozza dalle foto di un negozio e la sua scheda in attesa di Nicola. */
function bozzaInAttesa(negozio: string, prodotto: string, scheda: string, propostaIl: string) {
  return {
    prodotto: {
      id: prodotto, seller_id: negozio, name: 'Tagliere', description: null, price: 3.5, status: 'draft',
      images: [FOTO], attributes: {}, tags: [], category_id: null, has_variants: false, unit: 'pezzo',
      compare_at_price: null, condition: null, stock: 3,
    },
    scheda: {
      id: scheda, product_id: prodotto, seller_id: negozio, stato: 'in_attesa', proposta: PROPOSTA, nota: null,
      bozza_iniziale: { name: 'Tagliere', description: null, category_id: null, tags: [], attributes: {} },
      creata_il: '2026-12-09T09:00:00.000Z', proposta_il: propostaIl, decisa_il: null, decisa_da: null,
    },
  };
}

/** Un altro prodotto del negozio, senza categoria (non sposta il confronto dei prezzi) e in bozza (non è un doppione). */
const ricambio = (negozio: string, id: string): Riga => ({
  id, seller_id: negozio, name: `Ricambio ${id}`, category_id: null, price: 1, unit: 'pezzo', status: 'draft',
});
/** Lo stesso nome della proposta, già in vendita nello stesso negozio. */
const gemello = (negozio: string, id: string): Riga => ({
  id, seller_id: negozio, name: 'Tagliere in legno di ulivo', category_id: 'cat-casa', price: 30, unit: 'pezzo', status: 'available',
});

const cardDi = (schede: Riga[], id: string) => schede.find((s) => s.id === id)!.anteprima as { controllo: string[]; perVendere: string[] };
const avvisiDiTroncamento = () =>
  vi.mocked(logger.warn).mock.calls.filter(([, meta]) => typeof (meta as Riga | undefined)?.totale === 'number');

beforeEach(() => {
  stato.tabelle = {
    products: [],
    schede_dalle_foto: [],
    notifications: [],
    categories: [{ id: 'cat-casa', name: 'Casa', slug: 'casa', parent_id: null }],
    profiles: [
      { id: 'negozio-a', store_name: 'Bottega A', full_name: 'Titolare A' },
      { id: 'negozio-b', store_name: 'Bottega B', full_name: 'Titolare B' },
    ],
  };
  stato.sequenza = 0;
  stato.ordineCheCambia = false;
  stato.lettureSenzaOrdine = 0;
  vi.mocked(logger.warn).mockClear();
});

describe('la card di «Da approvare» e l\'«Approva» confrontano la stessa lista di prodotti del negozio', () => {
  it('con due negozi in coda, i mille prodotti dell\'altro non nascondono il doppione alla card', async () => {
    const a = bozzaInAttesa('negozio-a', 'a-bozza', SCHEDA_A, '2026-12-09T10:00:00.000Z');
    const b = bozzaInAttesa('negozio-b', 'b-bozza', SCHEDA_B, '2026-12-09T10:05:00.000Z');
    // Sul disco prima i 999 prodotti del negozio B, poi le bozze, poi il doppione del negozio A.
    stato.tabelle.products = [
      ...Array.from({ length: MAX_ROWS - 1 }, (_, i) => ricambio('negozio-b', `b-${String(i).padStart(4, '0')}`)),
      b.prodotto,
      a.prodotto,
      gemello('negozio-a', 'a-gemello'),
    ];
    stato.tabelle.schede_dalle_foto = [a.scheda, b.scheda];

    const card = await chiama(pannello.GET);
    expect(card.status, JSON.stringify(card.corpo)).toBe(200);
    const schede = card.corpo.data!.schede as Riga[];
    const cardA = cardDi(schede, SCHEDA_A);
    const cardB = cardDi(schede, SCHEDA_B);

    const approvaA = await chiama(pannello.POST, { id: SCHEDA_A, azione: 'approva' });
    const approvaB = await chiama(pannello.POST, { id: SCHEDA_B, azione: 'approva' });
    expect(approvaA.status, JSON.stringify(approvaA.corpo)).toBe(200);
    expect(approvaB.status, JSON.stringify(approvaB.corpo)).toBe(200);

    // Quello che la card mostra a Nicola è quello che l'«Approva» trova: la stessa lista, lo stesso verdetto.
    expect(cardA.controllo.join(' | ')).toContain(DOPPIONE);
    expect(approvaA.corpo.data!.perVendere).toEqual([...cardA.perVendere, ...cardA.controllo]);
    expect(approvaA.corpo.data!.pubblicato).toBe(false);
    expect(cardB.controllo).toEqual([]);
    expect(approvaB.corpo.data!.perVendere).toEqual([...cardB.perVendere, ...cardB.controllo]);
    expect(approvaB.corpo.data!.pubblicato).toBe(true);
    // Nessun negozio è oltre il tetto: niente avviso di troncamento.
    expect(avvisiDiTroncamento()).toEqual([]);
  });

  it.each([
    ['dentro i primi per id', 'a-0000', true],
    ['fuori dai primi per id', 'a-9999', false],
  ])('oltre il tetto e con le righe in un altro ordine, card e «Approva» dicono la stessa cosa (doppione %s)', async (_q, idGemello, vistoDaEntrambi) => {
    stato.ordineCheCambia = true;
    const a = bozzaInAttesa('negozio-a', 'a-bozza', SCHEDA_A, '2026-12-09T10:00:00.000Z');
    // 1200 prodotti, più di quanti ne dà il database in una lettura; il doppione è scritto per ultimo sul disco.
    stato.tabelle.products = [
      ...Array.from({ length: 1200 }, (_, i) => ricambio('negozio-a', `a-${String(i + 1).padStart(4, '0')}`)),
      a.prodotto,
      gemello('negozio-a', idGemello),
    ];
    stato.tabelle.schede_dalle_foto = [a.scheda];

    const card = await chiama(pannello.GET);
    expect(card.status, JSON.stringify(card.corpo)).toBe(200);
    const cardA = cardDi(card.corpo.data!.schede as Riga[], SCHEDA_A);
    const approvaA = await chiama(pannello.POST, { id: SCHEDA_A, azione: 'approva' });
    expect(approvaA.status, JSON.stringify(approvaA.corpo)).toBe(200);

    expect(cardA.controllo.join(' | ').includes(DOPPIONE)).toBe(vistoDaEntrambi);
    expect(approvaA.corpo.data!.perVendere).toEqual([...cardA.perVendere, ...cardA.controllo]);
    expect(approvaA.corpo.data!.pubblicato).toBe(!vistoDaEntrambi);
    // Il troncamento non passa in silenzio: una volta per la card, una per l'«Approva», con quanti ne ha letti.
    const avvisi = avvisiDiTroncamento();
    expect(avvisi).toHaveLength(2);
    for (const [, meta] of avvisi) expect(meta).toEqual(expect.objectContaining({ sellerId: 'negozio-a', letti: MAX_ROWS, totale: 1202 }));
  });
});
