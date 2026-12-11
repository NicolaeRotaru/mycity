import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * R03 — Il riassunto delle recensioni non scarta chi ha lasciato solo le stelle:
 * i voti contano nel numero e nella media che arrivano al modello, e senza recensioni la risposta è 200 vuota.
 */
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

describe('riassunto recensioni: anche le sole stelle contano', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetRateLimitBuckets();
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
    runMessageMock.mockResolvedValue({ toolInput: { summary: 'Clienti contenti.' } });
  });

  it('20 voti da 5 stelle e 2 commenti: il numero è 20 e la media arriva al modello', async () => {
    db.righe = [
      ...Array.from({ length: 18 }, () => ({ rating: 5, comment: null })),
      { rating: 5, comment: 'Ottimo pane' },
      { rating: 5, comment: 'Fresco' },
    ];
    const res = await POST(req());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.count).toBe(20);
    expect(json.conCommento).toBe(2);
    expect(json.votoMedio).toBe(5);
    const testo = JSON.stringify(runMessageMock.mock.calls[0][0].messages);
    expect(testo).toContain('20');
    expect(testo).toContain('media 5');
  });

  it('20 voti e nessun commento: non è un errore 400, il modello riceve i voti', async () => {
    db.righe = Array.from({ length: 20 }, (_, i) => ({ rating: i % 2 ? 4 : 5, comment: null }));
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect((await res.json()).count).toBe(20);
    expect(runMessageMock).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(runMessageMock.mock.calls[0][0].messages)).toContain('media 4.5');
  });

  it('nessuna recensione: 200 con riassunto vuoto, senza chiamare il modello', async () => {
    db.righe = [];
    const res = await POST(req());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.summary).toBe('');
    expect(json.count).toBe(0);
    expect(runMessageMock).not.toHaveBeenCalled();
  });
});
