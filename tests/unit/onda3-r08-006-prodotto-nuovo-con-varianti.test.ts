import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R08-006 (onda 3) — IL PRODOTTO NUOVO CON LE VARIANTI NON SI VEDE A METÀ.
 *
 * POST /api/admin/products scriveva il prodotto già «in vendita» e poi, a parte, le varianti: se
 * le varianti cadevano restava in vetrina un prodotto senza taglie, e nei millisecondi in mezzo un
 * cliente poteva trovarlo. Ora il prodotto nasce bozza (invisibile) e lo stato voluto arriva con le
 * varianti in una scrittura sola (`salva_prodotto_e_varianti`); se non riesce, la bozza si toglie.
 * Il database è finto: la funzione finta è tutto o niente, come quella vera.
 */

type Riga = Record<string, unknown>;
type Esito = { data: unknown; error: { code?: string; message: string } | null };

const db = vi.hoisted(() => ({
  products: [] as Array<Record<string, unknown>>,
  product_variants: [] as Array<Record<string, unknown>>,
  rpc: [] as Array<{ nome: string; argomenti: Record<string, unknown> }>,
  /** Lo stato del prodotto nel momento in cui arrivano le varianti (chi lo poteva vedere?). */
  statoAlleVarianti: [] as unknown[],
  funzione: 'presente' as 'presente' | 'mancante' | 'rifiuta',
  variantiCadono: false,
  prossimoId: 1,
}));

function salvaProdottoEVarianti(a: Riga): Esito {
  if (db.funzione === 'mancante') {
    return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.salva_prodotto_e_varianti in the schema cache' } };
  }
  const p = db.products.find((r) => r.id === a.p_product_id);
  db.statoAlleVarianti.push(p?.status);
  if (db.funzione === 'rifiuta' || !p) return { data: null, error: { code: '22023', message: 'variante_non_valida' } };
  Object.assign(p, a.p_prodotto as Riga);
  for (const v of a.p_varianti as Riga[]) db.product_variants.push({ ...v, product_id: p.id });
  return { data: null, error: null };
}

function salvaVarianti(a: Riga): Esito {
  const p = db.products.find((r) => r.id === a.p_product_id);
  db.statoAlleVarianti.push(p?.status);
  if (db.variantiCadono) return { data: null, error: { code: 'XX000', message: 'scrittura caduta' } };
  for (const v of a.p_insert as Riga[]) db.product_variants.push({ ...v, product_id: a.p_product_id });
  return { data: null, error: null };
}

function tavola(nome: 'products' | 'product_variants' | 'profiles') {
  const filtri: Array<[string, unknown]> = [];
  const scelte = () => {
    if (nome === 'profiles') return [{ id: 'negozio-1', role: 'seller' }];
    return ((db as unknown as Record<string, Riga[]>)[nome] ?? []).filter((x) => filtri.every(([c, v]) => x[c] === v));
  };
  const catena: Record<string, unknown> = {};
  Object.assign(catena, {
    select: () => catena,
    eq: (c: string, v: unknown) => { filtri.push([c, v]); return catena; },
    maybeSingle: async () => ({ data: scelte()[0] ?? null, error: null }),
    then: (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve({ data: scelte(), error: null }).then(ok, ko),
    insert: (valori: Riga) => {
      const riga = { id: `p-${db.prossimoId++}`, ...valori };
      db.products.push(riga);
      return { select: () => ({ single: async () => ({ data: { id: riga.id }, error: null }) }) };
    },
    update: (valori: Riga) => {
      const f: Array<[string, unknown]> = [];
      const u: Record<string, unknown> = {};
      Object.assign(u, {
        eq: (c: string, v: unknown) => { f.push([c, v]); return u; },
        select: async () => {
          const colpite = ((db as unknown as Record<string, Riga[]>)[nome] ?? []).filter((x) => f.every(([c, v]) => x[c] === v));
          colpite.forEach((x) => Object.assign(x, valori));
          return { data: colpite.map((x) => ({ id: x.id })), error: null };
        },
      });
      return u;
    },
    delete: () => {
      const f: Array<[string, unknown]> = [];
      const d: Record<string, unknown> = {};
      Object.assign(d, {
        eq: (c: string, v: unknown) => { f.push([c, v]); return d; },
        then: (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) => {
          const via = ((db as unknown as Record<string, Riga[]>)[nome] ?? []).filter((x) => f.every(([c, v]) => x[c] === v)).map((x) => x.id);
          db.products = db.products.filter((x) => !via.includes(x.id));
          db.product_variants = db.product_variants.filter((x) => !via.includes(x.product_id));
          return Promise.resolve({ data: null, error: null }).then(ok, ko);
        },
      });
      return d;
    },
  });
  return catena;
}

const client = {
  from: (t: 'products' | 'product_variants' | 'profiles') => tavola(t),
  async rpc(nome: string, argomenti: Riga): Promise<Esito> {
    db.rpc.push({ nome, argomenti });
    if (nome === 'salva_prodotto_e_varianti') return salvaProdottoEVarianti(argomenti);
    if (nome === 'salva_varianti') return salvaVarianti(argomenti);
    return { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${nome}` } };
  },
};

vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => client }));
vi.mock('@/lib/api/middleware', () => ({
  withAdminAuth: (fn: (a: { user: { id: string }; req: Request }) => unknown) => (req: Request) => fn({ user: { id: 'admin-1' }, req }),
}));
vi.mock('@/lib/audit', () => ({ writeAudit: async () => undefined }));
vi.mock('@/lib/logger', () => ({ logger: { error: () => undefined, warn: () => undefined, info: () => undefined } }));

const { POST } = await import('@/app/api/admin/products/route');

const NEGOZIO = '22222222-2222-4222-8222-222222222222';
const VARIANTI = [
  { options: { taglia: 'S' }, label: 'S', stock: 2 },
  { options: { taglia: 'M' }, label: 'M', stock: 3 },
];

async function crea(corpo: Riga) {
  const res = (await POST(
    new Request('http://localhost/api/admin/products', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ seller_id: NEGOZIO, name: 'Maglietta', price: 10, stock: 5, ...corpo }),
    }) as never,
  )) as Response;
  return { status: res.status, corpo: (await res.json()) as { error?: { message?: string } } };
}

beforeEach(() => {
  db.products = [];
  db.product_variants = [];
  db.rpc = [];
  db.statoAlleVarianti = [];
  db.funzione = 'presente';
  db.variantiCadono = false;
  db.prossimoId = 1;
});

describe('R08-006 — prodotto nuovo con varianti dall’amministrazione', () => {
  it('nasce bozza, e «in vendita» arriva insieme alle varianti in una scrittura sola', async () => {
    const r = await crea({ variants: VARIANTI });
    expect(r.status).toBe(200);
    expect(db.statoAlleVarianti, 'il prodotto era già in vendita mentre le varianti non c’erano').toEqual(['draft']);
    expect(db.rpc.map((c) => c.nome)).toEqual(['salva_prodotto_e_varianti']);
    expect(db.rpc[0].argomenti.p_prodotto).toEqual({ status: 'available' });
    expect(db.products).toHaveLength(1);
    expect(db.products[0].status).toBe('available');
    expect(db.product_variants.map((v) => v.label)).toEqual(['S', 'M']);
  });

  it('se la scrittura delle varianti non riesce, non resta nessun prodotto senza taglie', async () => {
    db.funzione = 'rifiuta';
    const r = await crea({ variants: VARIANTI });
    expect(r.status).toBe(500);
    expect(r.corpo.error?.message).toMatch(/Prodotto non creato/);
    expect(db.products, 'è rimasto in vetrina un prodotto senza varianti').toEqual([]);
  });

  it('senza la funzione nel database: varianti sulla bozza, poi lo stato; se cadono la bozza sparisce', async () => {
    db.funzione = 'mancante';
    const ok = await crea({ variants: VARIANTI });
    expect(ok.status).toBe(200);
    expect(db.statoAlleVarianti).toEqual(['draft']);
    expect(db.products[0].status).toBe('available');

    db.products = [];
    db.product_variants = [];
    db.statoAlleVarianti = [];
    db.variantiCadono = true;
    const ko = await crea({ variants: VARIANTI });
    expect(ko.status).toBe(500);
    expect(db.products).toEqual([]);
  });

  it('lo stato scelto dall’amministratore resta quello (anche una bozza resta bozza)', async () => {
    const r = await crea({ variants: VARIANTI, status: 'draft' });
    expect(r.status).toBe(200);
    expect(db.products[0].status).toBe('draft');
    expect(db.rpc[0].argomenti.p_prodotto).toEqual({});
  });

  it('senza varianti si scrive come prima, in un passo, con lo stato voluto', async () => {
    const r = await crea({});
    expect(r.status).toBe(200);
    expect(db.products[0].status).toBe('available');
    expect(db.rpc).toEqual([]);
  });
});
