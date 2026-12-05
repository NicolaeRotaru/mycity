import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R04-012 — Il giro degli ordini scaduti (app/api/cron/expire-stale-orders/route.ts) ricopiava il passo
 * della merce che torna a scaffale invece di usare quello dell'annullo (lib/ordini/annulla.ts). La copia del
 * giro non reggeva una chiamata che lancia: l'ordine restava annullato, finiva fra i «falliti» e saltava
 * tutto il resto — credito MyCity, codice sconto, campanella, email. Adesso il passo è uno solo, quello
 * dell'annullo, che non lancia: la merce che non torna va nell'avviso unico del giro e il
 * resto dell'annullo si fa lo stesso.
 *
 * Dati finti.
 */

const stato = vi.hoisted(() => ({
  rpc: [] as Array<{ nome: string; args: Record<string, unknown> }>,
  notifiche: [] as Array<Record<string, unknown>>,
}));

function qb(result: () => unknown) {
  const chain = () => builder;
  const builder: Record<string, unknown> = {
    select: chain, eq: chain, neq: chain, lt: chain, is: chain, in: chain, or: chain, order: chain, limit: chain, range: chain, update: chain, contains: chain,
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject),
  };
  return builder;
}

const ordine = {
  id: 'ordine-contanti-1',
  user_id: 'cliente-finto',
  seller_id: null,
  payment_method: 'cod',
  payment_status: 'PENDING',
  stripe_payment_intent: null,
  total_price: 20,
  wallet_applied_cents: 500,
  coupon_code: null,
  created_at: '2026-12-05T06:00:00.000Z',
  delivery_slot: null,
};

vi.mock('@/lib/api/middleware', () => ({ withCronAuth: (h: (req: unknown) => unknown) => (req: unknown) => h(req) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true, id: 'e1' })) }));
vi.mock('@/lib/stripe/payout', () => ({ refundOrder: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (table: string) => {
      if (table === 'orders') {
        return {
          select: () => qb(() => ({ data: [{ ...ordine }], error: null })),
          update: () => qb(() => ({ data: [{ id: ordine.id }], error: null })),
        };
      }
      if (table === 'notifications') {
        return {
          insert: async (righe: Record<string, unknown> | Record<string, unknown>[]) => {
            stato.notifiche.push(...(Array.isArray(righe) ? righe : [righe]));
            return { error: null };
          },
        };
      }
      if (table === 'profiles') return { select: () => qb(() => ({ data: [{ id: 'admin-finto' }], error: null })) };
      return { select: () => qb(() => ({ data: [], error: null })), insert: async () => ({ error: null }) };
    },
    rpc: async (nome: string, args: Record<string, unknown>) => {
      stato.rpc.push({ nome, args });
      // La chiamata che rimette la merce non risponde con un errore: lancia (rete caduta a metà).
      if (nome === 'restore_stock_for_order') throw new Error('fetch failed');
      return { data: null, error: null };
    },
  }),
}));

async function giro(): Promise<{ status: number; corpo: Record<string, unknown> }> {
  const { POST } = await import('@/app/api/cron/expire-stale-orders/route');
  const res = await (POST as unknown as (req: Request) => Promise<Response>)(new Request('http://x', { method: 'POST' }));
  return { status: res.status, corpo: (await res.json()) as Record<string, unknown> };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T11:30:00.000Z'));
  stato.rpc.length = 0;
  stato.notifiche.length = 0;
});

describe('R04-012 — la merce dell annullo torna col passo dell annullo, anche nel giro degli scaduti', () => {
  it('la merce non torna (la chiamata lancia): il credito MyCity torna lo stesso, e gli amministratori lo sanno', async () => {
    const { corpo } = await giro();
    expect(stato.rpc.some((c) => c.nome === 'restore_stock_for_order')).toBe(true);
    // Il credito speso torna al cliente: prima l'errore lanciato saltava tutto il resto dell'annullo.
    expect(stato.rpc.filter((c) => c.nome === 'wallet_credit').map((c) => c.args.p_cents)).toEqual([500]);
    expect(corpo).toMatchObject({ canceled: 1, failed: 0, ripristiniFalliti: 1 });
    const avviso = stato.notifiche.find((n) => n.user_id === 'admin-finto');
    expect(String(avviso?.body ?? '')).toMatch(/la merce non è tornata a scaffale/);
    // E il cliente sa che l'ordine è annullato.
    expect(stato.notifiche.some((n) => n.user_id === 'cliente-finto' && n.title === 'Ordine annullato')).toBe(true);
  });
});
