import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fintoDatabase, type FintoDatabase } from './aiuti/finto-database-dei-pagamenti';

/**
 * 28/11/2026 (R13-009, onda 3) — LA CONFERMA AL CLIENTE CONTA IL GIORNO DA QUANDO È NATO L'ORDINE.
 *
 * `orderConfirmedBuyerTemplate` scrive la fascia col giorno vero accanto («Domani · 9:00–12:00
 * (sabato 31/10)») contandolo da `createdAt`, ma i due chiamanti non lo passavano: valeva l'ora in
 * cui parte l'email. Con una riconsegna di Stripe dopo mezzanotte (l'ordine nato alle 23:58 da un
 * tentativo morto, le email partite alle 00:10) «Domani» diventava il giorno sbagliato. Ora la carta
 * passa la nascita dell'ordine (quella vera, se nato in un tentativo precedente) e i contanti
 * `created_at` del database, come già faceva l'email al negozio.
 */

const stato = vi.hoisted(() => ({
  db: null as unknown as FintoDatabase,
  coda: [] as Array<() => Promise<void>>,
  modelli: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/analytics/server', () => ({ contaAcquisto: vi.fn(async () => {}), analyticsConsentita: vi.fn(async () => false) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/api/dopo-la-risposta', () => ({ dopoLaRisposta: (fn: () => Promise<void>) => { stato.coda.push(fn); } }));
vi.mock('@/lib/email/templates', () => ({
  orderConfirmedBuyerTemplate: (a: Record<string, unknown>) => (stato.modelli.push(a), { subject: 's', html: 'h', text: 't' }),
  newOrderSellerTemplate: () => ({ subject: 's', html: 'h', text: 't' }),
}));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => ({ paymentIntents: { retrieve: async () => ({ latest_charge: { id: 'ch_9', amount: 1800, amount_refunded: 0, refunded: false, disputed: false } }) } }),
  isStripeConfigured: () => true,
  computeOrderSplit: () => ({ subtotalCents: 1800, applicationFeeCents: 180, sellerPayoutCents: 1620 }),
}));

import { handleCheckoutCompleted } from '@/lib/stripe/webhook/ordini';

const NATO_IERI_SERA = '2026-11-27T22:58:00.000Z';

const sessione = {
  id: 'cs_9', client_reference_id: 'pc_9', payment_status: 'paid', status: 'complete', created: Date.parse(NATO_IERI_SERA) / 1000 - 60,
  amount_total: 1800, payment_intent: 'pi_9', customer_email: 'cliente@example.com', customer_details: { email: 'cliente@example.com', name: 'Maria' }, metadata: {},
} as never;

beforeEach(() => {
  stato.coda = [];
  stato.modelli = [];
  stato.db = fintoDatabase({
    pending_checkouts: [{
      id: 'pc_9', buyer_id: 'u1', status: 'PENDING', coupon_code: null, pickup_in_store: true, total_cents: 1800,
      stripe_session_id: 'cs_9', expires_at: '2999-01-01T00:00:00Z',
      delivery: { full_name: 'Maria', address: 'Via Roma 1', city: 'Piacenza', zip: '29121', phone: '333', notes: null, lat: null, lng: null, slot: null },
      groups: [{
        sellerId: 'fornaio', storeName: 'Il fornaio', subtotalCents: 1800, shippingCents: 0, deliveryFeeCents: 0,
        couponPortionCents: 0, pickupPortionCents: 0, totalCents: 1800,
        items: [{ productId: 'p1', variantId: null, quantity: 1, name: 'Focaccia', unitAmountCents: 1800 }],
      }],
    }],
    // Il primo tentativo è morto ieri sera fra l'ordine e gli articoli.
    orders: [{ id: 'o-ieri', stripe_session_id: 'cs_9', seller_id: 'fornaio', created_at: NATO_IERI_SERA }],
    order_items: [],
    profiles: [{ id: 'admin1', role: 'admin' }, { id: 'fornaio', role: 'seller', store_hours: null }],
    notifications: [],
    carts: [],
  });
  stato.db.unici.orders = [['stripe_session_id', 'seller_id']];
  stato.db.unici.notifications = [['id']];
  Object.assign(stato.db.client, {
    auth: { admin: { getUserById: async () => ({ data: { user: { email: 'negozio@example.com' } } }) } },
  });
});

describe('R13-009 — la conferma al cliente conta dal giorno in cui è nato l\'ordine', () => {
  it('IL CASO CHE ROMPEVA — carta, ordine nato ieri sera in un tentativo morto: la conferma porta quella nascita', async () => {
    await handleCheckoutCompleted(sessione);
    for (const fn of stato.coda) await fn();
    expect(stato.modelli, 'la conferma al cliente non è partita').toHaveLength(1);
    const creato = stato.modelli[0].createdAt;
    expect(creato, 'la conferma conta il giorno da quando parte l\'email').toBeInstanceOf(Date);
    expect((creato as Date).toISOString()).toBe(NATO_IERI_SERA);
  });

  it('IL CASO CHE ROMPEVA — contanti: la conferma al cliente passa la nascita dell\'ordine come l\'email al negozio', () => {
    const rotta = readFileSync('app/api/orders/cod/route.ts', 'utf8');
    const conferma = rotta.slice(rotta.indexOf('orderConfirmedBuyerTemplate({'), rotta.indexOf('orderConfirmedBuyerTemplate({') + 900);
    expect(conferma).toMatch(/createdAt:\s*c\.creatoIl \? new Date\(c\.creatoIl\)/);
  });
});
