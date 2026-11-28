import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { FintoDatabase, Riga } from './aiuti/finto-database-dei-rimborsi';
import { creaFintoDatabase } from './aiuti/finto-database-dei-rimborsi';

/**
 * Onda 3, R14-016 — Quando il negozio approva un recesso, il cliente lo sa anche per email, con dove
 * rispedire e fino a quando.
 *
 * Il 2/11 Anna chiede il recesso su una tovaglia da 30 € di un negozio di Via Calzolai; il negozio
 * approva il 3/11. Prima arrivava solo la campanella «✓ Reso approvato»: Anna non ha le notifiche e
 * non riapre il sito. Da quel momento corrono i suoi 14 giorni per rispedire (fino al 17/11), passati i
 * quali il negozio può chiudere il recesso senza rimborso (`percheIlRecessoNonSiChiude`).
 */

const finto = vi.hoisted(() => ({ db: null as unknown as FintoDatabase, utente: 'anna', posta: [] as Array<Record<string, unknown>> }));

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => finto.db.client,
  getServerSupabase: async () => finto.db.client,
}));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({
    refunds: { create: async (p: { amount: number }) => ({ id: 're_1', amount: p.amount, status: 'succeeded', metadata: {} }), list: async () => ({ data: [], has_more: false }) },
    transfers: { createReversal: async () => ({ id: 'trr_1' }) },
  }),
}));
vi.mock('@/lib/email/client', () => ({
  sendEmail: vi.fn(async (m: Record<string, unknown>) => {
    finto.posta.push(m);
    return { ok: true, id: `msg-${finto.posta.length}` };
  }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: vi.fn(async () => {}) }));
vi.mock('@/lib/api/middleware', () => {
  type Gestore = (ctx: { user: { id: string }; req: Request; params: Record<string, string> }) => unknown;
  return {
    withAuthRateLimit: (_o: unknown, handler: Gestore) =>
      async (req: Request, ctx?: { params?: Promise<Record<string, string>> }) =>
        handler({ user: { id: finto.utente }, req, params: (await ctx?.params) ?? {} }),
  };
});

import { POST as decidi } from '@/app/api/returns/[id]/decide/route';

const ORDINE = 'a1b2c3d4-8888-4888-8888-888888888888';
const RESO = 'b2c3d4e5-8888-4888-8888-888888888888';
type Rotta = (r: Request, c: unknown) => Promise<Response>;
const json = (corpo: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
const ad = (anna: string) => finto.posta.filter((m) => m.to === anna);

function ordine(): Riga {
  return {
    id: ORDINE, user_id: 'anna', seller_id: 'tovaglie',
    total_price: 30, gross_total_cents: 3000, wallet_applied_cents: 0,
    seller_payout_cents: 2700, seller_payout_reversed_cents: 0, payout_status: 'HELD',
    stripe_payment_intent: 'pi_1', stripe_transfer_id: null, stripe_reversal_id: null, stripe_refund_id: null,
    refunded_amount_cents: 0, payment_method: 'card', delivery_status: 'DELIVERED',
    delivered_at: '2026-10-31T10:00:00.000Z', created_at: '2026-10-30T10:00:00.000Z',
    payment_status: 'PAID', cash_confirmed_at: null, internal_dispute_status: null, discount_amount: 0,
    rider_id: null, rider_transfer_id: null, rider_payout_status: null, rider_payout_reversed_cents: 0, rider_fee_cents: 0, shipping_cost: 0,
  };
}

function reso(motivo: string): Riga {
  return {
    id: RESO, order_id: ORDINE, buyer_id: 'anna', seller_id: 'tovaglie', status: 'REQUESTED', reason: motivo,
    refund_amount_cents: null, created_at: '2026-11-02T09:00:00.000Z', order_item_id: null,
  };
}

function prepara(motivo: string) {
  finto.db = creaFintoDatabase({
    orders: [ordine()],
    returns: [reso(motivo)],
    order_items: [],
    profiles: [
      { id: 'admin-1', role: 'admin' },
      { id: 'tovaglie', role: 'seller', store_name: 'Tele di Via Calzolai', store_address: 'Via Calzolai 12, Piacenza' },
      { id: 'anna', role: 'buyer' },
    ],
    notifications: [],
  });
  finto.db.email.anna = 'anna@example.it';
}

const approva = (corpo: Record<string, unknown> = { decision: 'APPROVED' }) =>
  (decidi as unknown as Rotta)(new Request('http://localhost/x', json(corpo)), { params: Promise.resolve({ id: RESO }) });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-03T10:00:00.000Z'));
  finto.utente = 'tovaglie';
  finto.posta = [];
  prepara('CHANGED_MIND');
});
afterEach(() => vi.useRealTimers());

describe('onda 3 · R14-016 — il recesso approvato arriva per email, con dove e fino a quando', () => {
  it('IL CASO CHE ROMPEVA — il negozio approva il recesso il 3/11: Anna riceve l email con l indirizzo e il 17 novembre', async () => {
    const r = await approva();
    expect(r.status).toBe(200);
    expect(finto.db.tabelle.returns[0].status).toBe('APPROVED');

    const email = ad('anna@example.it');
    expect(email, 'il cliente lo sa solo dalla campanella').toHaveLength(1);
    expect(String(email[0].subject)).toContain('Reso approvato');
    expect(String(email[0].text)).toContain('Via Calzolai 12, Piacenza');
    expect(String(email[0].text), 'l email non dice fino a quando rispedire').toContain('17 novembre 2026');
    expect(email[0].tipo).toBe('transazionale');
    expect(email[0].idempotencyKey).toBe(`reso-approvato:${RESO}`);
  });

  it('un reso per merce danneggiata approvato: l email dice dove riportarla, senza il termine del recesso', async () => {
    prepara('DAMAGED');
    await approva();
    const email = ad('anna@example.it');
    expect(email).toHaveLength(1);
    expect(String(email[0].text)).toContain('Via Calzolai 12');
    expect(String(email[0].text)).not.toContain('art. 57');
  });

  it('controprova: approvato col rimborso subito (REFUNDED) — niente email «da rispedire»', async () => {
    await approva({ decision: 'APPROVED', refundAmountCents: 3000 });
    expect(finto.db.tabelle.returns[0].status).toBe('REFUNDED');
    expect(ad('anna@example.it').some((m) => String(m.subject).includes('Reso approvato'))).toBe(false);
  });
});
