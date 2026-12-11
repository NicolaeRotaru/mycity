/**
 * catalog-apply: la sola radice «Alimentari» su una focaccia già in «Pane e forno» non scrive
 * niente, e la risposta dice che resta dov'è (non «Nessuna modifica valida da applicare»).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const db = vi.hoisted(() => ({
  prodotti: [] as Record<string, unknown>[],
  scritture: [] as Record<string, unknown>[],
  erroreCategorie: null as { code: string; message: string } | null,
  erroreProdotto: null as { code: string; message: string } | null,
  categorie: [
    { id: 'alim', name: 'Alimentari', slug: 'alimentari', parent_id: null },
    { id: 'pane', name: 'Pane e forno', slug: 'pane-e-forno', parent_id: 'alim' },
    { id: 'casa', name: 'Casa', slug: 'casa', parent_id: null },
  ],
}));

vi.mock('@/lib/funzioni-al-lancio', async (o) => ({ ...((await o()) as Record<string, unknown>), AI_NEGOZI_ACCESA: true }));
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (h: (ctx: { user: { id: string }; req: Request }) => unknown) => (req: Request) => h({ user: { id: 'forno-1' }, req }),
}));
vi.mock('@/lib/rate-limit', () => ({ rateLimitAsync: vi.fn(async () => ({ allowed: true, retryAfterSec: 0 })), getClientIp: () => '1.2.3.4' }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: async () => undefined }));
vi.mock('@/lib/ai/moderation', () => ({ classifyProductPolicy: async () => ({ allowed: true }) }));
vi.mock('@/lib/supabase/server', () => {
  const tabella = (nome: string) => {
    const f: Record<string, unknown> = {};
    let op: 'select' | 'update' = 'select';
    let valori: Record<string, unknown> = {};
    const risolvi = () => {
      if (nome === 'categories') {
        return db.erroreCategorie ? { data: null, error: db.erroreCategorie } : { data: db.categorie, error: null };
      }
      if (op === 'update') { db.scritture.push(valori); return { data: null, error: null }; }
      if (db.erroreProdotto) return { data: null, error: db.erroreProdotto };
      return { data: db.prodotti.find((p) => p.id === f.id) ?? null, error: null };
    };
    const q = {
      select: () => q, order: () => q,
      eq: (c: string, v: unknown) => { f[c] = v; return q; },
      update: (v: Record<string, unknown>) => { op = 'update'; valori = v; return q; },
      single: async () => risolvi(),
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(risolvi()).then(ok, ko),
    };
    return q;
  };
  return { getAdminSupabase: () => ({ from: tabella }) };
});

const focaccia = {
  id: 'p1', seller_id: 'forno-1', name: 'Focaccia', description: "Focaccia genovese all'olio, alta e morbida.",
  price: 3.5, compare_at_price: null, unit: 'pezzo', condition: 'nuovo', stock: 3, status: 'available',
  images: ['https://x.test/f.jpg'], tags: [], has_variants: false, category_id: 'pane',
  attributes: { allergeni: 'Glutine', ingredienti: 'farina, acqua, olio' },
};
async function applica(patch: Record<string, unknown>) {
  const { POST } = await import('@/app/api/ai/catalog-apply/route');
  const res = await POST(new Request('http://localhost/api/ai/catalog-apply', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ productId: 'p1', patch }),
  }) as never);
  return { status: res.status, testo: JSON.stringify(await res.json()) };
}

beforeEach(() => {
  db.scritture.length = 0;
  db.prodotti = [{ ...focaccia }];
});

describe('catalog-apply: la sola radice su un prodotto già nella sua sottocategoria', () => {
  it('non scrive e dice «Categoria lasciata in …», non «nessuna modifica valida»', async () => {
    const r = await applica({ category_slug: 'alimentari' });
    expect(db.scritture).toHaveLength(0);
    expect(r.testo).toMatch(/Categoria lasciata in «Pane e forno»/);
    expect(r.testo).not.toMatch(/Nessuna modifica valida/);
  });
});
