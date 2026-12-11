import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R03-011 / R03-012 — il resoconto del giro degli ordini non accettati dice il vero: se resta lavoro
 * (rimborso fallito, merce o credito non tornati, riserve della cassa non liberate) lo stato è 500 e
 * `ok` è false; se non resta niente, 200 e `ok` true. Nessun rimborso e nessuno stato dell'ordine cambia.
 */
const state: { candidates: Record<string, unknown>[]; rpcErrori: Record<string, { code?: string; message: string }> } = {
  candidates: [],
  rpcErrori: {},
};
const refundOrderMock = vi.fn(async (_opts: unknown) => ({ refundId: 're_1', reversedCents: 0 }));

function qb(result: unknown) {
  const chain = () => builder;
  const builder: Record<string, unknown> = {
    select: chain, eq: chain, lt: chain, order: chain, limit: chain, update: chain, is: chain, in: chain,
    then: (resolve: (v: unknown) => unknown) => resolve(result),
  };
  return builder;
}

vi.mock('@/lib/api/middleware', () => ({
  withCronAuth: (h: (req: unknown) => unknown) => (req: unknown) => h(req),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/stripe/payout', () => ({ refundOrder: (arg: unknown) => refundOrderMock(arg) }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (table: string) => {
      if (table === 'orders') {
        return {
          select: () => qb({ data: state.candidates, error: null }),
          update: () => qb({ data: [{ id: 'o1' }], error: null }),
        };
      }
      if (table === 'notifications') return { insert: async () => ({ error: null }) };
      return { select: () => qb({ data: [], error: null }) };
    },
    rpc: (name: string) => Promise.resolve(
      state.rpcErrori[name] ? { data: null, error: state.rpcErrori[name] } : { data: null, error: null },
    ),
  }),
}));

async function giro() {
  const { POST } = await import('@/app/api/cron/expire-stale-orders/route');
  const res = await (POST as unknown as (req: Request) => Promise<Response>)(new Request('http://x', { method: 'POST' }));
  return { stato: res.status, corpo: (await res.json()) as Record<string, unknown> };
}

const CARTA = { id: 'o1', user_id: 'u1', payment_method: 'card', payment_status: 'PAID', stripe_payment_intent: 'pi_1', total_price: 30, wallet_applied_cents: 0 };
const COD = { id: 'o1', user_id: 'u1', payment_method: 'cod', payment_status: 'PENDING', stripe_payment_intent: null, total_price: 20, wallet_applied_cents: 0 };

beforeEach(() => {
  state.candidates = [];
  state.rpcErrori = {};
  refundOrderMock.mockClear();
  refundOrderMock.mockResolvedValue({ refundId: 're_1', reversedCents: 0 });
});

describe('R03-011 · R03-012 · il resoconto del giro degli ordini scaduti', () => {
  it('rimborso ritentabile che fallisce: 500 e ok false', async () => {
    state.candidates = [CARTA];
    refundOrderMock.mockRejectedValueOnce(new Error('Stripe non risponde'));
    const { stato, corpo } = await giro();
    expect(corpo.failed).toBe(1);
    expect(stato).toBe(500);
    expect(corpo.ok).toBe(false);
  });

  it('riserve della cassa non liberate per un guasto vero: 500 e ok false', async () => {
    state.rpcErrori.libera_riserve_orfane = { code: 'XX000', message: 'boom' };
    const { stato, corpo } = await giro();
    expect(stato).toBe(500);
    expect(corpo.ok).toBe(false);
    expect(corpo.riserveNonLiberate).toBe(true);
  });

  it('migrazione delle riserve non ancora applicata: non è un guasto, 200', async () => {
    state.rpcErrori.libera_riserve_orfane = { code: '42883', message: 'function does not exist' };
    const { stato, corpo } = await giro();
    expect(stato).toBe(200);
    expect(corpo.ok).toBe(true);
  });

  it('merce non tornata a scaffale dopo l\'annullo: 500 e ok false', async () => {
    state.candidates = [COD];
    state.rpcErrori.restore_stock_for_order = { code: 'XX000', message: 'boom' };
    const { stato, corpo } = await giro();
    expect(corpo.ripristiniFalliti).toBe(1);
    expect(stato).toBe(500);
    expect(corpo.ok).toBe(false);
  });

  it('giro pulito: 200 e ok true', async () => {
    state.candidates = [COD];
    const { stato, corpo } = await giro();
    expect(corpo.canceled).toBe(1);
    expect(stato).toBe(200);
    expect(corpo.ok).toBe(true);
  });
});
