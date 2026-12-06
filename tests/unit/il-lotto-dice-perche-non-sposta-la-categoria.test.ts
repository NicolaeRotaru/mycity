/**
 * 5/12/2026 — IL LOTTO DICE PERCHE' NON HA SPOSTATO LA CATEGORIA.
 *
 * «Migliora tutto il catalogo» propone «Alimentari / Pane», ma la sottocategoria
 * vera si chiama «Panificio». La focaccia resta dov'e' (giusto), e prima il
 * lotto buttava il perche': «nessuna modifica valida», o «applicato» senza una
 * parola sulla categoria proposta e non scritta.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const db = vi.hoisted(() => ({
  lavoro: null as Record<string, unknown> | null,
  prodotti: [] as Record<string, unknown>[],
  scritture: [] as { id: unknown; valori: Record<string, unknown> }[],
  categorie: [
    { id: 'alim', name: 'Alimentari', slug: 'alimentari', parent_id: null },
    { id: 'panificio', name: 'Panificio', slug: 'panificio', parent_id: 'alim' },
    { id: 'casa', name: 'Casa', slug: 'casa', parent_id: null },
  ],
}));

vi.mock('@/lib/funzioni-al-lancio', async (o) => ({ ...((await o()) as Record<string, unknown>), AI_NEGOZI_ACCESA: true }));
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (h: (ctx: { user: { id: string }; req: Request }) => unknown) => (req: Request) => h({ user: { id: 'negozio-1' }, req }),
}));
vi.mock('@/lib/rate-limit', () => ({ rateLimitAsync: vi.fn(async () => ({ allowed: true, retryAfterSec: 0 })), getClientIp: () => '1.2.3.4' }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: async () => undefined }));
vi.mock('@/lib/ai/moderation', () => ({ classifyProductPolicy: async () => ({ allowed: true }) }));
vi.mock('@/lib/supabase/server', () => {
  type D = { op: 'select' | 'update'; valori: Record<string, unknown> | null; filtri: Record<string, unknown> };
  const risolvi = (t: string, d: D, una: boolean) => {
    if (t === 'categories') return { data: db.categorie, error: null };
    if (t === 'catalog_ai_jobs') {
      if (d.op === 'update') {
        if (d.filtri.status !== undefined && db.lavoro?.status !== d.filtri.status) return { data: [], error: null };
        db.lavoro = { ...db.lavoro, ...d.valori };
        return { data: [{ id: db.lavoro.id }], error: null };
      }
      return { data: db.lavoro ? { ...db.lavoro } : null, error: null };
    }
    if (d.op === 'update') { db.scritture.push({ id: d.filtri.id, valori: d.valori ?? {} }); return { data: null, error: null }; }
    return { data: una ? null : db.prodotti, error: null };
  };
  const tabella = (nome: string) => {
    const d: D = { op: 'select', valori: null, filtri: {} };
    const q = {
      select: () => q, order: () => q, in: () => q,
      eq: (c: string, v: unknown) => { d.filtri[c] = v; return q; },
      update: (v: Record<string, unknown>) => { d.op = 'update'; d.valori = v; return q; },
      single: async () => risolvi(nome, d, true),
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(risolvi(nome, d, false)).then(ok, ko),
    };
    return q;
  };
  return { getAdminSupabase: () => ({ from: tabella }) };
});

import { POST } from '@/app/api/ai/catalog-batch/apply/route';

const focaccia = (id: string) => ({
  id, seller_id: 'negozio-1', name: 'Focaccia', description: "Focaccia genovese all'olio, alta e morbida.",
  price: 3.5, compare_at_price: null, unit: 'pezzo', condition: 'nuovo', stock: 3, status: 'available',
  images: ['https://x.test/f.jpg'], tags: [], has_variants: false, category_id: 'panificio',
  attributes: { allergeni: 'Glutine', ingredienti: 'farina, acqua' },
});

beforeEach(() => { db.scritture.length = 0; });

describe('il lotto: la sottocategoria che non c\'è', () => {
  it('solo categoria «Pane»: saltato col perché; categoria + tag: applicato, e il perché della categoria c\'è', async () => {
    db.prodotti = [focaccia('p1'), focaccia('p2')];
    db.lavoro = {
      id: 'l1', seller_id: 'negozio-1', operation: 'improve', status: 'ready',
      results: [
        { product_id: 'p1', patch: { category_slug: 'alimentari', subcategory_name: 'Pane' } },
        { product_id: 'p2', patch: { category_slug: 'alimentari', subcategory_name: 'Pane', tags: ['focaccia', 'forno'] } },
      ],
    };
    const res = await POST(new Request('http://localhost/api/ai/catalog-batch/apply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jobId: 'l1', productIds: ['p1', 'p2'] }) }) as never);
    const json = (await res.json()) as Record<string, unknown>;
    expect(db.scritture.some((s) => s.valori.category_id === 'alim')).toBe(false);
    const esiti = (json.esiti ?? []) as { productId: string; esito: string; motivo?: string }[];
    const p1 = esiti.find((e) => e.productId === 'p1');
    const p2 = esiti.find((e) => e.productId === 'p2');
    expect(p1?.esito).toBe('saltato');
    expect(p1?.motivo).toMatch(/Pane/);
    expect(p2?.esito).toBe('applicato');
    expect(p2?.motivo).toMatch(/Pane/);
  });
});
