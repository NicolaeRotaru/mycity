/**
 * R02: se il modello risponde vuoto, il riassunto delle recensioni non è «riuscito»: errore con la stessa
 * frase di quando il modello non risponde, non un 200 con una scheda vuota.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const PRODOTTO = { id: '11111111-1111-1111-1111-111111111111', name: 'Pane', seller_id: 'seller-1' };
const FAKE_USER = { id: 'seller-1', email: 's@x.com' };
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (h: (ctx: { user: typeof FAKE_USER; req: Request }) => unknown) => (req: Request) => h({ user: FAKE_USER, req }),
}));
vi.mock('@/lib/funzioni-al-lancio', async (o) => ({ ...((await o()) as Record<string, unknown>), AI_NEGOZI_ACCESA: true }));
const runMessageMock = vi.fn();
vi.mock('@/lib/ai/run', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/run')>();
  return { ...actual, runMessage: (...a: unknown[]) => runMessageMock(...a) };
});
const db = vi.hoisted(() => ({ righe: [] as Array<{ rating: number | null; comment: string | null }> }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      if (tabella === 'products') return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: PRODOTTO, error: null }) }) }) };
      const q: Record<string, unknown> = {
        eq: () => q, is: () => q, order: () => q,
        limit: () => Promise.resolve({ data: db.righe, error: null }),
      };
      return { select: () => q };
    },
  }),
}));

import { POST } from '@/app/api/ai/reviews-summary/route';
import { __resetRateLimitBuckets } from '@/lib/rate-limit';

const req = () => new Request('http://localhost/api/ai/reviews-summary', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ productId: PRODOTTO.id }),
}) as never;

describe('riassunto recensioni: il modello risponde vuoto', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetRateLimitBuckets();
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
    db.righe = [{ rating: 5, comment: 'Ottimo pane' }, { rating: 4, comment: 'Fresco' }];
  });

  it.each([
    ['tutto vuoto', { summary: '', pros: [], cons: [], suggestions: [] }],
    ['senza campi', {}],
    ['solo spazi', { summary: '   ', pros: ['  '], cons: [], suggestions: [] }],
  ])('%s: 502 con «Sintesi non riuscita», non un 200 vuoto', async (_nome, toolInput) => {
    runMessageMock.mockResolvedValue({ toolInput });
    const res = await POST(req());
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).toMatch(/Sintesi non riuscita/);
  });

  it('un riassunto con testo resta un 200', async () => {
    runMessageMock.mockResolvedValue({ toolInput: { summary: 'Clienti contenti.' } });
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect((await res.json()).summary).toBe('Clienti contenti.');
  });

  it('senza testo ma con un elenco pieno resta un 200', async () => {
    runMessageMock.mockResolvedValue({ toolInput: { summary: '', pros: ['qualità'] } });
    expect((await POST(req())).status).toBe(200);
  });
});
