import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * La lettura di più prodotti da foto legge le categorie col client di chi chiama (`supaUtente`), non con la chiave di
 * servizio: se la rotta chiama getAdminSupabase, qui la lettura cade e la rotta risponde 503.
 */
const stato = vi.hoisted(() => ({ lette: [] as string[] }));

vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (g: (c: { user: { id: string }; req: Request; supaUtente: unknown }) => unknown) => (req: Request) =>
    g({
      user: { id: 'seller-r11-003' },
      req,
      supaUtente: {
        from: (tabella: string) => {
          stato.lette.push(tabella);
          return { select: () => ({ order: () => Promise.resolve({ data: [{ id: 'casa-top', name: 'Casa', slug: 'casa', parent_id: null }], error: null }) }) };
        },
      },
    }),
}));
vi.mock('@/lib/supabase/server', () => ({
  // Con la chiave di servizio la lettura cade: la rotta deve usare il client di chi chiama.
  getAdminSupabase: () => ({
    from: () => ({ select: () => ({ order: () => Promise.resolve({ data: null, error: { message: 'le categorie si leggono col client di chi chiama, non con la chiave di servizio' } }) }) }),
  }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), spesa: vi.fn(), debug: vi.fn() } }));
const runMessageMock = vi.fn();
vi.mock('@/lib/ai/run', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/run')>();
  return { ...actual, runMessage: (...a: unknown[]) => runMessageMock(...a) };
});

import { POST } from '@/app/api/vision/extract-products/route';
import { __resetRateLimitBuckets } from '@/lib/rate-limit';

const IMG = { image_base64: '/9j/4AAQSkZJRgABAQAAAQABAAA=', media_type: 'image/jpeg' as const };

describe('extract-products: le categorie si leggono col client dell\'utente', () => {
  beforeEach(() => {
    stato.lette = []; runMessageMock.mockReset(); __resetRateLimitBuckets();
    process.env.ANTHROPIC_API_KEY = 'sk-test';
    runMessageMock.mockResolvedValue({ toolInput: { products: [{ image_indexes: [0, 1], name: 'Lampada', category_slug: 'casa', suggested_price_eur: 9.99, policy_ok: true }] } });
  });

  it('legge `categories` dal client di chi chiama e la lettura va a buon fine', async () => {
    const r = await (POST as unknown as (r: Request) => Promise<Response>)(
      new Request('http://localhost/api/vision/extract-products', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ images: [IMG, IMG] }) }),
    );
    expect(r.status).toBe(200);
    expect(stato.lette).toEqual(['categories']);
    expect(runMessageMock).toHaveBeenCalled();
  });
});
