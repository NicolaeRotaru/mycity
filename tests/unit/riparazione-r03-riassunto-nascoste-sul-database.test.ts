import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * R03 — Il riassunto delle recensioni toglie le nascoste sul database, PRIMA del limite delle ultime 100.
 * Il database finto applica i filtri nell'ordine in cui la rotta li chiama: filtro, ordine, limite.
 * Se la rotta tagliasse prima le ultime 100 e togliesse le nascoste dopo, qui ne arriverebbero 0.
 */
const PRODOTTO = { id: '11111111-1111-1111-1111-111111111111', name: 'Forno', seller_id: 'seller-1' };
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

type Riga = { rating: number; comment: string | null; nascosta_il: string | null; created_at: string };
const db = vi.hoisted(() => ({ righe: [] as unknown[], senzaColonna: false }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      if (tabella === 'products') {
        return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: PRODOTTO, error: null }) }) }) };
      }
      let solo = false;
      let n = Infinity;
      const q: Record<string, unknown> = {
        eq: () => q,
        is: () => { solo = true; return q; },
        order: () => q,
        limit: (x: number) => {
          n = x;
          if (solo && db.senzaColonna) return Promise.resolve({ data: null, error: { code: '42703', message: 'column reviews.nascosta_il does not exist' } });
          const tutte = (db.righe as Riga[]).slice().sort((a, b) => b.created_at.localeCompare(a.created_at));
          return Promise.resolve({ data: tutte.filter((r) => !solo || r.nascosta_il === null).slice(0, n), error: null });
        },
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

describe('riassunto recensioni: le nascoste si tolgono prima del limite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetRateLimitBuckets();
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
    db.senzaColonna = false;
    runMessageMock.mockResolvedValue({ toolInput: { summary: 'ok' } });
    // 100 recensioni nascoste, le più recenti, e 5 visibili più vecchie.
    const righe: Riga[] = [];
    for (let i = 0; i < 100; i++) righe.push({ rating: 1, comment: `nascosta ${i}`, nascosta_il: '2026-12-01T00:00:00Z', created_at: `2026-12-02T10:${String(i % 60).padStart(2, '0')}:00Z` });
    for (let i = 0; i < 5; i++) righe.push({ rating: 5, comment: `visibile ${i}`, nascosta_il: null, created_at: `2026-11-01T10:0${i}:00Z` });
    db.righe = righe;
  });

  it('con 100 nascoste più recenti le 5 visibili arrivano comunque al modello', async () => {
    const res = await POST(req());
    expect(res.status).toBe(200);
    const testo = JSON.stringify(runMessageMock.mock.calls[0][0].messages);
    expect(testo).toContain('visibile 0');
    expect(testo).not.toContain('nascosta 0');
  });

  it('senza la colonna (migrazione non applicata) legge come prima', async () => {
    db.senzaColonna = true;
    db.righe = (db.righe as Riga[]).slice(100);
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(JSON.stringify(runMessageMock.mock.calls[0][0].messages)).toContain('visibile 0');
  });
});
