import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoDatabase, type FintoDatabase, type Riga } from './aiuti/finto-database-dei-pagamenti';

/**
 * 28/11/2026 (R13-016 e R13-017, onda 3) — UN CARRELLO GIÀ CHIUSO NON RIFÀ IL GIRO.
 *
 * Il gestore usciva subito solo per COMPLETED ed EXPIRED. Un carrello chiuso (CANCELED) dal
 * rimborso della fascia non più possibile, al ritorno dello stesso evento rifaceva tutto: un altro
 * rimborso (che dopo le 24 ore della chiave stabile Stripe rifiuta, e si lanciava), un altro avviso,
 * e — R13-017 — se intanto la fascia tornava possibile («Adesso» col negozio riaperto) l'ordine
 * NASCEVA, PAID e con il bonifico al negozio, su soldi già tornati al cliente.
 *
 * Il gestore è quello vero (`handleCheckoutCompleted`); database e Stripe sono finti.
 */

const stato = vi.hoisted(() => ({
  db: null as unknown as FintoDatabase,
  rimborsi: [] as string[],
  carta: { id: 'ch_1', amount: 1800, amount_refunded: 1800, refunded: true, disputed: false } as Record<string, unknown>,
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/analytics/server', () => ({ contaAcquisto: vi.fn(async () => {}), analyticsConsentita: vi.fn(async () => false) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/api/dopo-la-risposta', () => ({ dopoLaRisposta: () => undefined }));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => ({
    refunds: {
      create: async (_p: unknown, o: { idempotencyKey: string }) => {
        if (stato.carta.refunded) throw Object.assign(new Error('already refunded'), { code: 'charge_already_refunded' });
        stato.rimborsi.push(o.idempotencyKey);
        stato.carta = { ...stato.carta, refunded: true, amount_refunded: stato.carta.amount };
        return { id: `re_${o.idempotencyKey}` };
      },
    },
    paymentIntents: { retrieve: async () => ({ latest_charge: { ...stato.carta } }) },
  }),
  isStripeConfigured: () => true,
  computeOrderSplit: () => ({ subtotalCents: 1800, applicationFeeCents: 180, sellerPayoutCents: 1620 }),
}));

import { handleCheckoutCompleted } from '@/lib/stripe/webhook/ordini';

const sessione = {
  id: 'cs_f', client_reference_id: 'pc_f', payment_status: 'paid', status: 'complete', created: Math.floor(Date.now() / 1000),
  amount_total: 1800, payment_intent: 'pi_f', customer_email: 'cliente@example.com', customer_details: { email: 'cliente@example.com', name: 'Maria' }, metadata: {},
} as never;

function carrello(extra: Riga = {}): Riga {
  return {
    id: 'pc_f', buyer_id: 'u1', status: 'CANCELED', coupon_code: null, pickup_in_store: true, total_cents: 1800,
    stripe_session_id: 'cs_f', expires_at: '2999-01-01T00:00:00Z',
    delivery: { full_name: 'Maria', address: 'Via Roma 1', city: 'Piacenza', zip: '29121', phone: '3330000000', notes: null, lat: null, lng: null, slot: null },
    groups: [{
      sellerId: 'fornaio', storeName: 'Il fornaio', subtotalCents: 1800, shippingCents: 0, deliveryFeeCents: 0,
      couponPortionCents: 0, pickupPortionCents: 0, totalCents: 1800,
      items: [{ productId: 'p1', variantId: null, quantity: 1, name: 'Torta', unitAmountCents: 1800 }],
    }],
    ...extra,
  };
}

const avvisiAgliAmministratori = () => stato.db.tabelle.notifications!.filter((n) => n.user_id === 'admin1');
const allaCliente = () => stato.db.tabelle.notifications!.filter((n) => n.user_id === 'u1');

beforeEach(() => {
  stato.rimborsi = [];
  stato.carta = { id: 'ch_1', amount: 1800, amount_refunded: 1800, refunded: true, disputed: false };
  stato.db = fintoDatabase({
    pending_checkouts: [carrello()],
    orders: [],
    order_items: [],
    profiles: [{ id: 'admin1', role: 'admin' }],
    notifications: [],
  });
  stato.db.unici.notifications = [['id']];
  stato.db.unici.orders = [['stripe_session_id', 'seller_id']];
  Object.assign(stato.db.client, {
    auth: { admin: { getUserById: async () => ({ data: { user: { email: 'negozio@example.com' } } }) } },
  });
});

describe('R13-016 — il carrello chiuso per la fascia, già rimborsato, quando l\'evento torna', () => {
  it('IL CASO CHE ROMPEVA — niente secondo rimborso, niente eccezione, niente avviso nuovo, nessun ordine', async () => {
    await expect(handleCheckoutCompleted(sessione), 'il rimborso rifiutato lancia e Stripe ripete per tre giorni').resolves.toBeUndefined();
    expect(stato.rimborsi).toEqual([]);
    expect(avvisiAgliAmministratori()).toHaveLength(0);
    expect(stato.db.tabelle.orders, 'nasce un ordine su un carrello già rimborsato').toEqual([]);
    expect(stato.db.tabelle.pending_checkouts![0].status).toBe('CANCELED');
  });

  it('carrello chiuso dalla cassa ma pagato lo stesso (carta intatta): torna tutto al cliente, un avviso e un messaggio soli', async () => {
    stato.carta = { id: 'ch_1', amount: 1800, amount_refunded: 0, refunded: false, disputed: false };
    await handleCheckoutCompleted(sessione);
    await handleCheckoutCompleted(sessione);
    expect(stato.rimborsi).toEqual(['refund_carrello_chiuso_pc_f']);
    expect(stato.db.tabelle.orders).toEqual([]);
    expect(avvisiAgliAmministratori()).toHaveLength(1);
    expect(String(avvisiAgliAmministratori()[0].body)).toMatch(/già chiuso/);
    expect(allaCliente()).toHaveLength(1);
  });

  it('MISMATCH (incasso diverso dal preventivo già lavorato) con la carta già rimborsata: niente di nuovo', async () => {
    stato.db.tabelle.pending_checkouts![0].status = 'MISMATCH';
    await handleCheckoutCompleted(sessione);
    expect(stato.rimborsi).toEqual([]);
    expect(stato.db.tabelle.orders).toEqual([]);
    expect(avvisiAgliAmministratori()).toHaveLength(0);
  });
});
