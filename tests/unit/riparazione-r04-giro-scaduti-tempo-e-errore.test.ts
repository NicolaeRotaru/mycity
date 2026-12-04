import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * R04-002 — Il giro degli ordini scaduti (app/api/cron/expire-stale-orders/route.ts) lasciava ordini
 * annullati e mai rimborsati senza che nessuno lo vedesse.
 *
 *  · Nessun tetto di tempo: la funzione ha 300 s e ogni rimborso può aspettare Stripe; con molti scaduti
 *    veniva spenta a metà, con un ordine già annullato e il rimborso mai partito. Adesso oltre 240 s
 *    dall'inizio non prende più ordini: restano in NEW per il giro dopo.
 *  · Rispondeva 200 anche con ordini da chiudere a mano o rimborsi falliti: il battito «riuscito» si
 *    scriveva e CRON_IN_ERRORE non poteva scattare. Adesso risponde 500.
 *
 * Dati finti, l'orologio finto solo per la data.
 */

const state: {
  candidates: Record<string, unknown>[];
  updates: Array<Record<string, unknown>>;
} = { candidates: [], updates: [] };

const refundOrderMock = vi.fn(async (_opts: unknown): Promise<unknown> => ({ refundId: 're_1', reversedCents: 0 }));

function erroreSenzaRitorno(messaggio: string): Error {
  const e = new Error(messaggio);
  (e as unknown as { ritentabile: boolean }).ritentabile = false;
  return e;
}

function qb(result: () => unknown) {
  const chain = () => builder;
  const builder: Record<string, unknown> = {
    select: chain, eq: chain, neq: chain, lt: chain, is: chain, in: chain, or: chain, order: chain, limit: chain, range: chain, update: chain,
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject),
  };
  return builder;
}

vi.mock('@/lib/api/middleware', () => ({ withCronAuth: (h: (req: unknown) => unknown) => (req: unknown) => h(req) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true, id: 'e1' })) }));
vi.mock('@/lib/stripe/payout', () => ({ refundOrder: (arg: unknown) => refundOrderMock(arg) }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (table: string) => {
      if (table === 'orders') {
        return {
          select: () => qb(() => ({ data: state.candidates, error: null })),
          update: (valori: Record<string, unknown>) => {
            state.updates.push(valori);
            return qb(() => ({ data: [{ id: 'preso' }], error: null }));
          },
        };
      }
      if (table === 'notifications') return { insert: async () => ({ error: null }) };
      if (table === 'profiles') return { select: () => qb(() => ({ data: [{ id: 'admin1' }], error: null })) };
      return { select: () => qb(() => ({ data: [], error: null })), insert: async () => ({ error: null }) };
    },
    rpc: () => Promise.resolve({ data: null, error: null }),
  }),
}));

async function giro(): Promise<{ status: number; corpo: Record<string, unknown> }> {
  const { POST } = await import('@/app/api/cron/expire-stale-orders/route');
  const res = await (POST as unknown as (req: Request) => Promise<Response>)(new Request('http://x', { method: 'POST' }));
  return { status: res.status, corpo: (await res.json()) as Record<string, unknown> };
}

const ADESSO = new Date('2026-12-05T11:30:00.000Z');
const scaduto = (id: string) => ({
  id,
  user_id: 'cliente-finto',
  payment_method: 'card',
  payment_status: 'PAID',
  stripe_payment_intent: `pi_${id}`,
  total_price: 18,
  wallet_applied_cents: 0,
  created_at: new Date(ADESSO.getTime() - 5 * 3_600_000).toISOString(),
  delivery_slot: null,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ADESSO);
  state.candidates = [scaduto('o1')];
  state.updates.length = 0;
  refundOrderMock.mockReset();
  refundOrderMock.mockResolvedValue({ refundId: 're_1', reversedCents: 0 });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('R04-002 — il giro degli scaduti non si dichiara riuscito con un ordine annullato e non rimborsato', () => {
  it('rimborso impossibile (da chiudere a mano): risponde 500', async () => {
    refundOrderMock.mockRejectedValueOnce(erroreSenzaRitorno('refundOrder: niente da rimborsare'));
    const { status, corpo } = await giro();
    expect(corpo).toMatchObject({ daChiudereAMano: 1 });
    expect(status).toBe(500);
  });

  it('rimborso caduto e ordine rimesso in coda (fallito): risponde 500', async () => {
    refundOrderMock.mockRejectedValueOnce(new Error('Stripe non risponde'));
    const { status, corpo } = await giro();
    expect(corpo).toMatchObject({ failed: 1 });
    expect(status).toBe(500);
  });

  it('tutto rimborsato: risponde 200, come prima', async () => {
    const { status, corpo } = await giro();
    expect(corpo).toMatchObject({ canceled: 1, refunded: 1, failed: 0, daChiudereAMano: 0 });
    expect(status).toBe(200);
  });

  it('oltre 240 s dall inizio non prende altri ordini: restano in NEW per il giro dopo', async () => {
    state.candidates = [scaduto('o1'), scaduto('o2'), scaduto('o3')];
    // Il primo rimborso aspetta Stripe a lungo: quattro minuti e dieci.
    refundOrderMock.mockImplementationOnce(async () => {
      vi.setSystemTime(new Date(Date.now() + 250_000));
      return { refundId: 're_1', reversedCents: 0 };
    });
    const { corpo } = await giro();
    expect(refundOrderMock).toHaveBeenCalledTimes(1);
    expect(state.updates.filter((u) => u.delivery_status === 'CANCELED')).toHaveLength(1);
    expect(corpo).toMatchObject({ canceled: 1, lasciatiPerIlTempo: 2 });
  });
});
