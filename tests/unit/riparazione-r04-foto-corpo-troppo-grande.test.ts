import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * Le due rotte delle foto (lettura di piu prodotti, ordine delle foto) dicono 413 a un corpo
 * troppo grande, non «JSON non valido». L'ordine delle foto riceve solo indirizzi: il suo tetto
 * e quello di un JSON normale (1 MB), non quello delle foto in base64.
 */

const conCtx = vi.hoisted(() => (h: (ctx: { user: { id: string }; req: Request }) => unknown) => (req: Request) =>
  h({ user: { id: 'seller-1' }, req }));
vi.mock('@/lib/api/middleware', () => ({ withSellerAuth: conCtx }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/supabase/server', () => ({ getServerSupabase: vi.fn(() => ({})), getAdminSupabase: vi.fn(() => ({})) }));
vi.mock('@/lib/ai/run', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/run')>();
  return { ...actual, runMessage: vi.fn() };
});

import { POST as PRODOTTI } from '@/app/api/vision/extract-products/route';
import { POST as ORDINE } from '@/app/api/vision/photo-order/route';
import { __resetRateLimitBuckets } from '@/lib/rate-limit';

function richiesta(url: string, corpo: string): never {
  return new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: corpo }) as never;
}

describe('le rotte delle foto e il corpo troppo grande', () => {
  beforeEach(() => {
    __resetRateLimitBuckets();
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
  });

  it('lettura di piu prodotti: oltre i 12 MB e 413', async () => {
    const enorme = JSON.stringify({ images: [{ image_base64: 'A'.repeat(13 * 1024 * 1024), media_type: 'image/jpeg' }] });
    const r = await PRODOTTI(richiesta('http://localhost/api/vision/extract-products', enorme));
    expect(r.status).toBe(413);
    const c = (await r.json()) as { error?: { code?: string; message?: string } };
    expect(c.error?.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('lettura di piu prodotti: un JSON rotto resta 400', async () => {
    const r = await PRODOTTI(richiesta('http://localhost/api/vision/extract-products', '{ rotto'));
    expect(r.status).toBe(400);
  });

  it("ordine delle foto: oltre 1 MB di indirizzi e 413, un JSON rotto resta 400", async () => {
    const enorme = JSON.stringify({ imageUrls: ['https://abcdefgh.supabase.co/x.jpg'], z: 'x'.repeat(2 * 1024 * 1024) });
    const r = await ORDINE(richiesta('http://localhost/api/vision/photo-order', enorme));
    expect(r.status).toBe(413);
    const rotto = await ORDINE(richiesta('http://localhost/api/vision/photo-order', '{ rotto'));
    expect(rotto.status).toBe(400);
  });
});
