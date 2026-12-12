import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * Un corpo oltre il tetto e' un 413 col suo messaggio, non «dati non validi»; e la lettura del
 * prodotto da foto dice quale controllo e' fallito, non sempre «formato sbagliato».
 */

type Ctx = { user: { id: string; email: string }; req: Request; params: Record<string, string>; profile: { role: string } };
const conCtx = vi.hoisted(() => (h: (ctx: Ctx) => unknown) => (req: Request) =>
  h({ user: { id: 'seller-1', email: 's@x.com' }, req, params: { id: 'r1' }, profile: { role: 'seller' } }));
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: conCtx,
  withAuth: conCtx,
  withSellerAuthRateLimit: (_c: unknown, h: (ctx: Ctx) => unknown) => conCtx(h),
  withAuthRateLimit: (_c: unknown, h: (ctx: Ctx) => unknown) => conCtx(h),
  withAdminAuth: conCtx,
}));
vi.mock('@/lib/stripe/client', () => ({ isStripeConfigured: () => true, getStripe: vi.fn() }));
vi.mock('@/lib/funzioni-al-lancio', async (originale) => ({
  ...((await originale()) as Record<string, unknown>),
  ABBONAMENTO_NEGOZI_ACCESO: true,
  NEWSLETTER_ACCESA: true,
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/supabase/server', () => ({ getServerSupabase: vi.fn(() => ({})), getAdminSupabase: vi.fn(() => ({})) }));
vi.mock('@/lib/ai/run', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/run')>();
  return { ...actual, runMessage: vi.fn() };
});

import { POST as FOTO } from '@/app/api/vision/extract-product/route';
import { POST as LOCALE } from '@/app/api/locale/route';
import { POST as IMPORT_FETCH } from '@/app/api/marketplace/import-fetch/route';
import { POST as REHOST } from '@/app/api/products/rehost-images/route';
import { PUT as SITO } from '@/app/api/seller/site/route';
import { POST as SPONSORIZZATA } from '@/app/api/sponsored/checkout/route';
import { POST as ASSISTENZA } from '@/app/api/support/conversation/route';
import { POST as SEGNALAZIONE } from '@/app/api/segnalazioni/route';
import { POST as RISPOSTA } from '@/app/api/seller/reviews/[id]/reply/route';
import { POST as NEWSLETTER } from '@/app/api/newsletter/route';
import { CorpoTroppoGrande, jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { __resetRateLimitBuckets } from '@/lib/rate-limit';

const JPEG_VERO = '/9j/4AAQkZJRgABAQAAAQABAAA=';

function richiesta(url: string, corpo: string): never {
  return new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: corpo }) as never;
}

describe('corpo troppo grande: 413', () => {
  beforeEach(() => {
    __resetRateLimitBuckets();
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
  });

  it('la lettura del corpo lancia CorpoTroppoGrande oltre il tetto', async () => {
    await expect(
      jsonRichiesta(richiesta('http://localhost/x', JSON.stringify({ z: 'x'.repeat(TETTO_JSON + 1) }))),
    ).rejects.toBeInstanceOf(CorpoTroppoGrande);
  });

  it('la rotta della lingua: oltre il tetto 413, JSON rotto 400', async () => {
    const grande = JSON.stringify({ locale: 'it', z: 'x'.repeat(TETTO_JSON + 10) });
    const r = await LOCALE(richiesta('http://localhost/api/locale', grande));
    expect(r.status).toBe(413);
    const c = (await r.json()) as { error?: { code?: string } };
    expect(c.error?.code).toBe('PAYLOAD_TOO_LARGE');
    const rotto = await LOCALE(richiesta('http://localhost/api/locale', '{ non json'));
    expect(rotto.status).toBe(400);
  });

  it('la foto: corpo oltre i 12 MB e 413', async () => {
    const enorme = JSON.stringify({ image_base64: 'A'.repeat(13 * 1024 * 1024), media_type: 'image/jpeg' });
    const r = await FOTO(richiesta('http://localhost/api/vision/extract-product', enorme));
    expect(r.status).toBe(413);
  });

  it('la foto: cinque foto non sono «formato sbagliato»', async () => {
    const img = { image_base64: JPEG_VERO, media_type: 'image/jpeg' };
    const r = await FOTO(richiesta('http://localhost/api/vision/extract-product', JSON.stringify({ images: [img, img, img, img, img] })));
    expect(r.status).toBe(400);
    const c = (await r.json()) as { error?: { message?: string } };
    expect(c.error?.message ?? '').not.toMatch(/media_type deve essere/);
  });

  it('la foto: un indirizzo non valido dice che l indirizzo non va, non «formato sbagliato»', async () => {
    const r = await FOTO(richiesta('http://localhost/api/vision/extract-product', JSON.stringify({ image_urls: ['non-un-indirizzo'] })));
    expect(r.status).toBe(400);
    const c = (await r.json()) as { error?: { message?: string } };
    expect(c.error?.message ?? '').toMatch(/url/i);
    expect(c.error?.message ?? '').not.toMatch(/media_type deve essere/);
  });

  it('la foto: un media_type sbagliato dice ancora i formati ammessi', async () => {
    for (const corpo of [
      { images: [{ image_base64: JPEG_VERO, media_type: 'image/gif' }] },
      { image_base64: JPEG_VERO, media_type: 'image/gif' },
    ]) {
      const r = await FOTO(richiesta('http://localhost/api/vision/extract-product', JSON.stringify(corpo)));
      expect(r.status).toBe(400);
      const c = (await r.json()) as { error?: { message?: string } };
      expect(c.error?.message ?? '').toMatch(/image\/jpeg, image\/png o image\/webp/);
    }
  });

  const rotte: [string, (r: never) => unknown, number][] = [
    ['import-fetch', IMPORT_FETCH as never, 13],
    ['rehost-images', REHOST as never, 13],
    ['sito del negozio', SITO as never, 13],
    ['sponsorizzata', SPONSORIZZATA as never, 2],
    ['assistenza', ASSISTENZA as never, 2],
    ['segnalazioni', SEGNALAZIONE as never, 2],
    ['risposta alla recensione', RISPOSTA as never, 2],
    ['newsletter', NEWSLETTER as never, 2],
  ];
  it.each(rotte)('%s: oltre il tetto e 413', async (_nome, rotta, mb) => {
    const enorme = JSON.stringify({ z: 'x'.repeat(mb * 1024 * 1024) });
    const r = (await rotta(richiesta('http://localhost/api/x', enorme) as never)) as Response;
    expect(r.status).toBe(413);
    const c = (await r.json()) as { error?: { code?: string } };
    expect(c.error?.code).toBe('PAYLOAD_TOO_LARGE');
  });
});
