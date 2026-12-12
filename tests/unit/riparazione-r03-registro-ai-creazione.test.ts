import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R03-010 — anche la creazione di bozze dalle foto (singola e in blocco) aspetta le righe del registro
 * prima di rispondere. Il registro è lento: alla risposta le righe devono esserci tutte.
 */
const audit = vi.hoisted(() => [] as Array<{ action?: string }>);
const FAKE_USER = { id: 'seller-1', email: 's@x.com' };

vi.mock('@/lib/funzioni-al-lancio', async (originale) => ({
  ...((await originale()) as Record<string, unknown>),
  AI_NEGOZI_ACCESA: true,
}));
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (h: (ctx: { user: typeof FAKE_USER; req: Request }) => unknown) => (req: Request) => h({ user: FAKE_USER, req }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/audit', () => ({
  writeAudit: async (v: { action?: string }) => {
    await new Promise((r) => setTimeout(r, 30));
    audit.push(v);
  },
}));
vi.mock('@/lib/ai/moderation', () => ({ classifyProductPolicy: async () => ({ allowed: true }) }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimitAsync: vi.fn(async () => ({ allowed: true, retryAfterSec: 0 })),
  getClientIp: () => '1.2.3.4',
  checkRateLimit: () => ({ allowed: true, retryAfterSec: 0 }),
}));

const CATEGORIES = [{ id: 'casa-top', name: 'Casa', slug: 'casa', parent_id: null }];
const FOTO = 'https://abcdefgh.supabase.co/storage/v1/object/public/products/a.jpg';
const creati = [
  { id: 'p1', name: 'Lampada', price: 9.9, category_id: 'casa-top', images: [FOTO], tags: [], attributes: {} },
  { id: 'p2', name: 'Vaso', price: 5, category_id: 'casa-top', images: [FOTO], tags: [], attributes: {} },
];
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (t: string) => {
      if (t === 'categories') return { select: () => ({ order: () => Promise.resolve({ data: CATEGORIES, error: null }) }) };
      return {
        insert: (p: unknown) => ({
          select: () => Promise.resolve({ data: Array.isArray(p) ? creati : null, error: null }),
        }),
      };
    },
  }),
}));

import { POST as bulk } from '@/app/api/ai/catalog-create-bulk/route';

const ITEM = { imageUrls: [FOTO], draft: { name: 'Lampada', category_slug: 'casa', suggested_price: 9.9 } };

beforeEach(() => { audit.length = 0; });

describe('R03-010 · creazione in blocco', () => {
  it('alla risposta le righe del registro ci sono tutte', async () => {
    const res = await (bulk as unknown as (r: Request) => Promise<Response>)(new Request('http://localhost/api/ai/catalog-create-bulk', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: [ITEM, ITEM] }),
    }));
    expect(res.status).toBe(200);
    expect(audit.filter((v) => v.action === 'product.create')).toHaveLength(2);
  });
});
