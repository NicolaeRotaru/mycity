import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * L'avviso al negozio quando la scheda dalle foto resta bozza (la frase che scrive `perchéResta` nella rotta
 * POST /api/admin/schede-dalle-foto, dentro la notifica «La scheda del tuo prodotto è pronta»). Si prova eseguendo la
 * rotta vera con un finto database e leggendo il testo della notifica.
 *
 * Casi (dato → atteso):
 *  · un vietato scritto dal negozio sia nel nome sia nella descrizione → l'avviso lo dice una volta sola, e dice dove;
 *  · un vietato e in più qualcosa che manca per la vetrina → l'avviso apre con il vietato, non con «Per metterla in
 *    vetrina manca…», e quello che manca viene dopo;
 *  · un nome che sembra cibo in una categoria non di cibo → l'avviso dice di cambiare categoria se è un alimento;
 *  · senza vietato, con qualcosa che manca → l'avviso apre come prima («Per metterla in vetrina manca…»).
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



const FOTO = 'https://progetto.supabase.co/storage/v1/object/public/products/foto.jpg';
const SCHEDA = '99999999-2222-4333-8444-00000000000a';

function caso(opts: { name: string; description: string; stock?: number; categoria?: string | null }) {
  // Quello che c'è ora l'ha scritto il negozio (è diverso da quello delle foto): la scheda dell'AD non lo sovrascrive.
  const bozza = { name: 'Prodotto dalle foto', description: null, category_id: null, tags: [], attributes: {} };
  stato.tabelle.products = [
    {
      id: 'a-uno', seller_id: 'negozio-a', name: opts.name, description: opts.description, category_id: opts.categoria ?? 'cat-casa', tags: [], attributes: {}, price: 20, status: 'draft', images: [FOTO], has_variants: false,
      unit: 'pezzo', compare_at_price: null, condition: null, stock: opts.stock ?? 3,
    },
  ];
  stato.tabelle.schede_dalle_foto = [
    {
      id: SCHEDA, product_id: 'a-uno', seller_id: 'negozio-a', stato: 'in_attesa', nota: null, bozza_iniziale: bozza,
      proposta: {
        name: 'Prodotto per la casa',
        description: 'Prodotto per la casa fatto a mano, come si vede nelle foto, con cura e con materiali scelti.',
        category_slug: 'casa',
        tags: ['regalo', 'casa', 'fatto a mano'],
      },
      creata_il: '2026-12-09T09:00:00.000Z', proposta_il: '2026-12-09T10:00:00.000Z', decisa_il: null, decisa_da: null,
    },
  ];
}

beforeEach(() => {
  stato.tabelle = {
    products: [],
    schede_dalle_foto: [],
    notifications: [],
    categories: [{ id: 'cat-casa', name: 'Casa', slug: 'casa', parent_id: null }],
    profiles: [{ id: 'negozio-a', store_name: 'Bottega A', full_name: 'Titolare A' }],
  };
  stato.sequenza = 0;
  stato.ordineCheCambia = false;
  stato.lettureSenzaOrdine = 0;
});

/** Il testo dell'avviso dopo «Dalle tue foto abbiamo preparato la scheda di «…».». */
async function avviso(): Promise<string> {
  const r = await chiama(pannello.POST, { id: SCHEDA, azione: 'approva' });
  expect(r.status, JSON.stringify(r.corpo)).toBe(200);
  const n = stato.tabelle.notifications.at(-1) as { body: string };
  expect(n, 'il negozio è stato avvisato').toBeTruthy();
  return n.body.replace(/^Dalle tue foto abbiamo preparato la scheda di «[^»]*»\. /, '');
}

describe('l\'avviso al negozio quando la scheda resta bozza', () => {
  it('un vietato scritto nel nome e nella descrizione si dice una volta sola', async () => {
    caso({ name: 'Pistola softair', description: 'Pistola softair a molla, con il caricatore.' });
    const testo = await avviso();
    expect(testo.match(/pistola/gi)?.length, testo).toBe(1);
    expect(testo).toContain('nel nome e nella descrizione');
    expect(testo.match(/su MyCity non si vendono armi/g)?.length, testo).toBe(1);
  });

  it('con un vietato l\'avviso apre con il vietato, e quello che manca viene dopo', async () => {
    caso({ name: 'Pistola softair', description: 'Pistola softair a molla.', stock: 0 });
    const testo = await avviso();
    expect(testo, 'qualcosa manca davvero per la vetrina').toContain('manca');
    expect(testo.startsWith('Per metterla in vetrina manca'), testo).toBe(false);
    expect(testo.startsWith('Prima di tutto:'), testo).toBe(true);
    expect(testo.indexOf('su MyCity non si vendono armi')).toBeLessThan(testo.indexOf('manca'));
    expect(testo).toContain("scrivicelo da «Scrivi all'AD»");
  });

  it('per un nome che sembra cibo in una categoria non di cibo dice di cambiare categoria', async () => {
    caso({ name: 'Biscotti decorativi in ceramica', description: 'Set di tre biscotti decorativi dipinti a mano.' });
    const testo = await avviso();
    expect(testo).toContain('sembra un alimento');
    expect(testo).toMatch(/cambia la categoria/i);
  });

  it('senza vietato, con qualcosa che manca, l\'avviso apre come prima', async () => {
    caso({ name: 'Tagliere di ulivo', description: 'Tagliere di ulivo fatto a mano.', stock: 0 });
    const testo = await avviso();
    expect(testo.startsWith('Per metterla in vetrina manca'), testo).toBe(true);
  });
});
