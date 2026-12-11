import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Onda 3 (R09-002) — LA LETTURA DI PIÙ PRODOTTI DA FOTO HA IL TEMPO DELLA ROTTA.
 *
 * La rotta chiede fino a 6000 token in UN tentativo, e il client AI chiude ogni chiamata a 60 s
 * (TEMPO_TENTATIVO_AI_MS): sotto i 100 token al secondo la risposta lunga cadeva a meta', pagata.
 * La rotta ha 120 s (vercel.json): adesso il tentativo dura quanto resta della rotta meno il margine
 * per rispondere, senza ritentativi. Qui: il tempo chiesto per la chiamata, e che ci stia nei 120 s.
 */
const FAKE_USER = { id: 'seller-r09', email: 's@x.com' };
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (handler: (ctx: { user: typeof FAKE_USER; req: Request; supaUtente: unknown }) => unknown) =>
    (req: Request) => handler({ user: FAKE_USER, req, supaUtente: supaUtenteFinto() }),
}));
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), spesa: vi.fn(), debug: vi.fn() },
}));
// Le categorie si leggono col client di chi chiama (supaUtente), non con la chiave di servizio.
const supaUtenteFinto = () => ({
  from: () => ({ select: () => ({ order: () => Promise.resolve({ data: [{ id: 'casa', name: 'Casa', slug: 'casa', parent_id: null }], error: null }) }) }),
});
vi.mock('@/lib/supabase/server', () => ({
  // Con la chiave di servizio la lettura cade: la rotta deve usare il client di chi chiama.
  getAdminSupabase: () => ({
    from: () => ({ select: () => ({ order: () => Promise.resolve({ data: null, error: { message: 'le categorie si leggono col client di chi chiama, non con la chiave di servizio' } }) }) }),
  }),
  getServerSupabase: vi.fn(),
}));
const runMessageMock = vi.fn();
vi.mock('@/lib/ai/run', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/run')>();
  return { ...actual, runMessage: (...a: unknown[]) => runMessageMock(...a) };
});

import { POST } from '@/app/api/vision/extract-products/route';
import { TEMPO_TENTATIVO_AI_MS } from '@/lib/ai/client';
import { __resetRateLimitBuckets } from '@/lib/rate-limit';

const JPEG_VERO = '/9j/4AAQSkZJRgABAQAAAQABAAA=';
const IMG = { image_base64: JPEG_VERO, media_type: 'image/jpeg' as const };

function richiesta(foto: number): never {
  return new Request('http://localhost/api/vision/extract-products', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ images: Array.from({ length: foto }, () => IMG) }),
  }) as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimitBuckets();
  vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
  runMessageMock.mockResolvedValue({
    toolInput: { products: [{ image_indexes: [0, 1], name: 'Tazza', category_slug: 'casa', suggested_price_eur: 8, policy_ok: true }] },
  });
});

describe('R09-002 — la lettura di più prodotti da foto non chiede 6000 token in un minuto', () => {
  it('il tentativo dura il tempo che resta della rotta (oltre i 60 s del client), senza ritentativi', async () => {
    const res = await POST(richiesta(12));
    expect(res.status).toBe(200);
    const argomenti = runMessageMock.mock.calls[0]?.[0] as { max_tokens: number; timeoutMs?: number; senzaRitentativi?: boolean };
    expect(argomenti.timeoutMs, 'la chiamata usa ancora il minuto del client').toBeDefined();
    expect(argomenti.timeoutMs!).toBeGreaterThan(TEMPO_TENTATIVO_AI_MS);
    expect(argomenti.senzaRitentativi).toBe(true);
    // A 60 token al secondo 6000 token chiedono 100 s: devono starci.
    expect(argomenti.timeoutMs!).toBeGreaterThanOrEqual((argomenti.max_tokens / 60) * 1000);
  });

  it('il tentativo, piu il margine per rispondere, sta dentro la durata della rotta in vercel.json', async () => {
    await POST(richiesta(2));
    const { timeoutMs } = runMessageMock.mock.calls[0]?.[0] as { timeoutMs?: number };
    const vercel = JSON.parse(readFileSync(join(process.cwd(), 'vercel.json'), 'utf8')) as {
      functions: Record<string, { maxDuration?: number }>;
    };
    const durataMs = (vercel.functions['app/api/vision/extract-products/route.ts']?.maxDuration ?? 0) * 1000;
    expect(durataMs).toBe(120_000);
    expect(timeoutMs!).toBeLessThanOrEqual(durataMs - 10_000);
  });
});
