import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Due schede in attesa insieme dello stesso negozio che proporranno lo stesso nome: il doppione deve vedersi nella
 * card di Nicola (GET /api/admin/schede-dalle-foto) già prima del secondo «Approva». Prima la card confrontava la
 * proposta solo con i nomi di oggi degli altri prodotti: la bozza gemella, ancora col nome vecchio e comunque «bozza»,
 * non contava, e lo vedeva solo il secondo «Approva», quando il primo era già in vetrina.
 *
 * Casi (dato → atteso):
 *  · due bozze dello stesso negozio, tutte e due con la stessa proposta → tutte e due le card dicono il doppione, e
 *    il secondo «Approva» lo trova comunque (il primo pubblica);
 *  · due bozze con proposte di nome diverso → nessun doppione sulle card;
 *  · due bozze con lo stesso nome proposto ma in negozi diversi → nessun doppione;
 *  · una bozza il cui nome proposto è uguale a quello di un'altra scheda, ma l'altra è stata già decisa (non in attesa)
 *    → la card non la conta (la guarda il confronto di sempre con i prodotti del negozio).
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
const proposta = (name: string) => ({
  name,
  description: 'Tagliere in legno di ulivo fatto a mano, con le venature che si vedono nelle foto: per pane e salumi.',
  category_slug: 'casa',
  tags: ['tagliere', 'ulivo'],
});
const SCHEDA_A = '99999999-2222-4333-8444-00000000000a';
const SCHEDA_B = '99999999-2222-4333-8444-00000000000b';
const DOPPIONE = "nel negozio c'è già un prodotto con questo nome";

function bozzaInAttesa(negozio: string, prodotto: string, scheda: string, nomeProposto: string, stato_ = 'in_attesa') {
  return {
    prodotto: {
      id: prodotto, seller_id: negozio, name: `Bozza ${prodotto}`, description: null, price: 3.5, status: 'draft',
      images: [FOTO], attributes: {}, tags: [], category_id: null, has_variants: false, unit: 'pezzo',
      compare_at_price: null, condition: null, stock: 3,
    },
    scheda: {
      id: scheda, product_id: prodotto, seller_id: negozio, stato: stato_, proposta: proposta(nomeProposto), nota: null,
      bozza_iniziale: { name: `Bozza ${prodotto}`, description: null, category_id: null, tags: [], attributes: {} },
      creata_il: '2026-12-09T09:00:00.000Z', proposta_il: '2026-12-09T10:00:00.000Z', decisa_il: null, decisa_da: null,
    },
  };
}

const cardDi = (schede: Riga[], id: string) => schede.find((s) => s.id === id)!.anteprima as { controllo: string[]; perVendere: string[] };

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
});

const carica = async (...coppie: Array<ReturnType<typeof bozzaInAttesa>>) => {
  stato.tabelle.products = coppie.map((c) => c.prodotto);
  stato.tabelle.schede_dalle_foto = coppie.map((c) => c.scheda);
  const card = await chiama(pannello.GET);
  expect(card.status, JSON.stringify(card.corpo)).toBe(200);
  return card.corpo.data!.schede as Riga[];
};

describe('la card di «Da approvare» mostra il doppione fra due schede in attesa insieme', () => {
  it('due bozze dello stesso negozio con lo stesso nome proposto: tutte e due le card lo dicono, prima di ogni «Approva»', async () => {
    const schede = await carica(
      bozzaInAttesa('negozio-a', 'a-uno', SCHEDA_A, 'Tagliere in legno di ulivo'),
      bozzaInAttesa('negozio-a', 'a-due', SCHEDA_B, 'Tagliere in legno di ulivo'),
    );
    expect(cardDi(schede, SCHEDA_A).controllo.join(' | ')).toContain(DOPPIONE);
    expect(cardDi(schede, SCHEDA_B).controllo.join(' | ')).toContain(DOPPIONE);
  });

  it('lo trova anche il secondo «Approva», come prima: il primo pubblica, il secondo resta bozza', async () => {
    await carica(
      bozzaInAttesa('negozio-a', 'a-uno', SCHEDA_A, 'Tagliere in legno di ulivo'),
      bozzaInAttesa('negozio-a', 'a-due', SCHEDA_B, 'Tagliere in legno di ulivo'),
    );
    const primo = await chiama(pannello.POST, { id: SCHEDA_A, azione: 'approva' });
    const secondo = await chiama(pannello.POST, { id: SCHEDA_B, azione: 'approva' });
    expect(primo.status, JSON.stringify(primo.corpo)).toBe(200);
    expect(secondo.status, JSON.stringify(secondo.corpo)).toBe(200);
    expect((secondo.corpo.data!.perVendere as string[]).join(' | ')).toContain(DOPPIONE);
    expect(secondo.corpo.data!.pubblicato).toBe(false);
  });

  it('nomi proposti diversi: nessun doppione', async () => {
    const schede = await carica(
      bozzaInAttesa('negozio-a', 'a-uno', SCHEDA_A, 'Tagliere in legno di ulivo'),
      bozzaInAttesa('negozio-a', 'a-due', SCHEDA_B, 'Cestino intrecciato di vimini'),
    );
    expect(cardDi(schede, SCHEDA_A).controllo.join(' | ')).not.toContain(DOPPIONE);
    expect(cardDi(schede, SCHEDA_B).controllo.join(' | ')).not.toContain(DOPPIONE);
  });

  it('lo stesso nome in due negozi diversi non è un doppione', async () => {
    const schede = await carica(
      bozzaInAttesa('negozio-a', 'a-uno', SCHEDA_A, 'Tagliere in legno di ulivo'),
      bozzaInAttesa('negozio-b', 'b-uno', SCHEDA_B, 'Tagliere in legno di ulivo'),
    );
    expect(cardDi(schede, SCHEDA_A).controllo.join(' | ')).not.toContain(DOPPIONE);
    expect(cardDi(schede, SCHEDA_B).controllo.join(' | ')).not.toContain(DOPPIONE);
  });

  it('una scheda sola in attesa non fa doppione con se stessa', async () => {
    const schede = await carica(bozzaInAttesa('negozio-a', 'a-uno', SCHEDA_A, 'Tagliere in legno di ulivo'));
    expect(cardDi(schede, SCHEDA_A).controllo.join(' | ')).not.toContain(DOPPIONE);
  });
});
