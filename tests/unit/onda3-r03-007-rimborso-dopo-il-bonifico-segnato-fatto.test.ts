import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { FintoDatabase, Riga } from './aiuti/finto-database-dei-rimborsi';
import { creaFintoDatabase } from './aiuti/finto-database-dei-rimborsi';

/**
 * Onda 3, R03-007 — Un rimborso dopo il bonifico a mano al negozio non fa sparire i soldi da recuperare.
 *
 * Ordine in contanti di Pane Quotidiano da 23 € (al negozio 18 €). Il lunedì Nicola fa il bonifico e lo
 * segna con «Bonifico fatto»: dalla migrazione 916 l'ordine è PAID_MANUALLY. Poi un reclamo si chiude
 * col rimborso. Prima `refundOrder` trattava PAID_MANUALLY come «non pagato»: scriveva la quota sullo
 * stesso ordine e nessun avviso diceva di riprenderla (l'avviso «togli dal prossimo bonifico» partiva
 * solo sugli HELD, quello «da recuperare a mano» solo dopo uno storno caduto). I 18 € restavano al
 * negozio, contati solo in una riga della pagina dei bonifici che nessuno era avvisato di guardare.
 */

const finto = vi.hoisted(() => ({ db: null as unknown as FintoDatabase }));

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => finto.db.client,
  getServerSupabase: async () => finto.db.client,
}));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({
    refunds: { create: vi.fn(async () => ({ id: 're_1' })) },
    transfers: { createReversal: vi.fn(async () => ({ id: 'trr_1' })) },
  }),
}));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: vi.fn(async () => {}) }));

import { refundOrder, VAR_CONTANTI_DA_STRIPE } from '@/lib/stripe/payout';

const ORDINE = 'c3d4e5f6-8888-4888-8888-888888888888';

function segnatoFatto(extra: Riga = {}): Riga {
  return {
    id: ORDINE, user_id: 'anna', seller_id: 'pane',
    total_price: 23, gross_total_cents: 2300, wallet_applied_cents: 0,
    seller_payout_cents: 1800, seller_payout_reversed_cents: 0, payout_status: 'PAID_MANUALLY',
    payout_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    stripe_payment_intent: null, stripe_transfer_id: null, stripe_reversal_id: null, stripe_refund_id: null,
    refunded_amount_cents: 0, payment_method: 'cod',
    rider_id: null, rider_transfer_id: null, rider_payout_status: null, rider_payout_reversed_cents: 0,
    rider_fee_cents: 0, shipping_cost: 3,
    delivery_status: 'DELIVERED', delivered_at: new Date(Date.now() - 9 * 86_400_000).toISOString(),
    created_at: new Date(Date.now() - 10 * 86_400_000).toISOString(),
    payment_status: 'PAID', cash_confirmed_at: new Date(Date.now() - 9 * 86_400_000).toISOString(),
    internal_dispute_status: null,
    ...extra,
  };
}

function preparaDatabase(ordine: Riga) {
  finto.db = creaFintoDatabase({
    orders: [ordine],
    profiles: [
      { id: 'admin-1', role: 'admin' },
      { id: 'pane', role: 'seller', store_name: 'Pane Quotidiano' },
      { id: 'anna', role: 'buyer' },
    ],
    notifications: [],
  });
  finto.db.email.anna = 'anna@example.it';
}

const daRiprendere = () =>
  (finto.db.tabelle.notifications ?? []).filter((n) => String(n.title ?? '').includes('Riprendi'));

beforeEach(() => {
  delete process.env[VAR_CONTANTI_DA_STRIPE];
  preparaDatabase(segnatoFatto());
});

describe('onda 3 · R03-007 — rimborso su un contante col bonifico a mano già segnato fatto', () => {
  it('IL CASO CHE ROMPEVA — rimborso pieno: Nicola riceve «riprendi 18,00 € da Pane Quotidiano», una volta', async () => {
    await refundOrder({ orderId: ORDINE, amountCents: 2300, reason: 'reclamo', idempotencyKey: 'dispute_d1', notifyBuyer: true });
    const avvisi = daRiprendere();
    expect(avvisi, 'nessun avviso dice di riprendere la quota al negozio già pagato').toHaveLength(1);
    expect(avvisi[0].user_id).toBe('admin-1');
    expect(String(avvisi[0].title)).toContain('18,00');
    expect(String(avvisi[0].title)).toContain('Pane Quotidiano');
    expect(String(avvisi[0].body)).toContain(ORDINE.slice(0, 8));
    expect(String(avvisi[0].link)).toBe('/admin/payouts');
    // La quota resta scritta: è quella che la pagina dei bonifici conta in «Da recuperare» (916).
    expect(Number(finto.db.tabelle.orders[0].seller_payout_reversed_cents)).toBe(1800);

    await refundOrder({ orderId: ORDINE, amountCents: 2300, reason: 'reclamo', idempotencyKey: 'dispute_d1', notifyBuyer: true }).catch(() => {});
    expect(daRiprendere(), 'ripreso con la stessa chiave, l avviso arriva due volte').toHaveLength(1);
  });

  it('IL CASO CHE ROMPEVA — rimborso parziale di 11,50 €: «riprendi 9,00 €»', async () => {
    await refundOrder({ orderId: ORDINE, amountCents: 1150, reason: 'reso', idempotencyKey: 'return_r1', notifyBuyer: true });
    const avvisi = daRiprendere();
    expect(avvisi).toHaveLength(1);
    expect(String(avvisi[0].title)).toContain('9,00');
    expect(Number(finto.db.tabelle.orders[0].seller_payout_reversed_cents)).toBe(900);
  });

  it('anche se i contanti dal giorno scritto li paga Stripe: un bonifico segnato fatto è a mano, l avviso parte', async () => {
    process.env[VAR_CONTANTI_DA_STRIPE] = '2026-01-01';
    await refundOrder({ orderId: ORDINE, amountCents: 2300, reason: 'reclamo', idempotencyKey: 'dispute_d2', notifyBuyer: true });
    expect(daRiprendere()).toHaveLength(1);
  });

  it('controprova: un contante ancora dal fattorino (rimessa non confermata) non manda «riprendi»', async () => {
    preparaDatabase(segnatoFatto({ payout_status: 'AWAITING_REMITTANCE', payout_at: null }));
    await refundOrder({ orderId: ORDINE, amountCents: 2300, reason: 'reclamo', idempotencyKey: 'dispute_d3', notifyBuyer: true });
    expect(daRiprendere()).toHaveLength(0);
  });
});
