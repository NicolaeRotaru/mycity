import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoDatabase, type FintoDatabase } from './aiuti/finto-database-dei-pagamenti';

/**
 * 28/11/2026 (R13-017, onda 3) — WEBHOOK RIPRESO DOPO IL RIMBORSO DELLA FASCIA: «ADESSO» COL NEGOZIO
 * RIAPERTO NON FA NASCERE L'ORDINE GIÀ RIMBORSATO.
 *
 * Il giro: la cliente paga la veloce («Adesso») alle 19:58, il negozio chiude alle 20:00, il
 * pagamento arriva alle 20:01 → rimborso, carrello CANCELED; poi l'avviso agli amministratori lancia
 * (lettura caduta) e Stripe ripete l'evento. La mattina dopo il negozio è aperto e «Adesso» torna
 * possibile: il gestore, che usciva solo per COMPLETED ed EXPIRED, rifaceva il controllo della
 * fascia, passava, e creava l'ordine PAID col bonifico al negozio, su soldi già tornati alla cliente.
 *
 * Verificato il 28/11: con la carta già rimborsata per intero questo giro era già fermato dal
 * controllo «carta già tornata» del 26/11 (oggi `cartaGiaTornata`, prima della fascia): il primo
 * caso qui sotto passa anche senza R13-016. Resta aperto il caso vicino, che R13-016 chiude: la banca
 * respinge il rimborso della fascia (la carta torna intatta), il carrello è CANCELED, la cliente ha
 * già letto «rimborsato, nessun ordine» e la merce è tornata in vendita — e il giro ripreso faceva
 * nascere l'ordine. Ora il carrello chiuso rimborsa di nuovo e non crea niente.
 */

const stato = vi.hoisted(() => ({
  db: null as unknown as FintoDatabase,
  carta: { id: 'ch_1', amount: 1800, amount_refunded: 1800, refunded: true, disputed: false } as Record<string, unknown>,
  rimborsi: [] as string[],
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/analytics/server', () => ({ contaAcquisto: vi.fn(async () => {}), analyticsConsentita: vi.fn(async () => false) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/api/dopo-la-risposta', () => ({ dopoLaRisposta: () => undefined }));
// La mattina dopo il negozio è aperto: «Adesso» si può servire.
vi.mock('@/lib/quando-arriva', async (o) => ({ ...((await o()) as object), motivoFasciaRifiutata: () => null }));
vi.mock('@/lib/ordini/fascia-leggibile', async (o) => ({ ...((await o()) as object), fasciaAlGiornoDellOrdine: (f: string) => f }));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => ({
    refunds: {
      create: async (_p: unknown, o: { idempotencyKey: string }) => {
        if (stato.carta.refunded) throw Object.assign(new Error('already refunded'), { code: 'charge_already_refunded' });
        stato.rimborsi.push(o.idempotencyKey);
        return { id: `re_${o.idempotencyKey}` };
      },
    },
    paymentIntents: { retrieve: async () => ({ latest_charge: { ...stato.carta } }) },
  }),
  isStripeConfigured: () => true,
  computeOrderSplit: () => ({ subtotalCents: 1500, applicationFeeCents: 150, sellerPayoutCents: 1350 }),
}));

import { handleCheckoutCompleted } from '@/lib/stripe/webhook/ordini';
import { ETICHETTA_ADESSO } from '@/lib/quando-arriva';

const sessione = {
  id: 'cs_a', client_reference_id: 'pc_a', payment_status: 'paid', status: 'complete', created: Math.floor(Date.now() / 1000) - 13 * 3600,
  amount_total: 1800, payment_intent: 'pi_a', customer_email: 'cliente@example.com', customer_details: { email: 'cliente@example.com', name: 'Maria' }, metadata: {},
} as never;

beforeEach(() => {
  // La carta è già tornata per intero: l'aveva rimborsata il primo passaggio, per la fascia.
  stato.carta = { id: 'ch_1', amount: 1800, amount_refunded: 1800, refunded: true, disputed: false };
  stato.rimborsi = [];
  stato.db = fintoDatabase({
    pending_checkouts: [{
      id: 'pc_a', buyer_id: 'u1', status: 'CANCELED', coupon_code: null, pickup_in_store: false, total_cents: 1800,
      stripe_session_id: 'cs_a', expires_at: '2999-01-01T00:00:00Z',
      delivery: { full_name: 'Maria', address: 'Via Roma 1', city: 'Piacenza', zip: '29121', phone: '3330000000', notes: null, lat: null, lng: null, slot: ETICHETTA_ADESSO },
      groups: [{
        sellerId: 'fornaio', storeName: 'Il fornaio', subtotalCents: 1500, shippingCents: 0, deliveryFeeCents: 300,
        couponPortionCents: 0, pickupPortionCents: 0, totalCents: 1800,
        items: [{ productId: 'p1', variantId: null, quantity: 1, name: 'Focaccia', unitAmountCents: 1500 }],
      }],
    }],
    orders: [],
    order_items: [],
    profiles: [{ id: 'admin1', role: 'admin' }, { id: 'fornaio', role: 'seller', store_hours: null }],
    notifications: [],
  });
  stato.db.unici.notifications = [['id']];
  stato.db.unici.orders = [['stripe_session_id', 'seller_id']];
  Object.assign(stato.db.client, {
    auth: { admin: { getUserById: async () => ({ data: { user: { email: 'negozio@example.com' } } }) } },
  });
});

describe('R13-017 — il carrello rimborsato per la fascia, ripreso quando «Adesso» torna possibile', () => {
  it('carta già rimborsata per intero: nessun ordine nasce (già fermato dal controllo «carta già tornata»)', async () => {
    await expect(handleCheckoutCompleted(sessione)).resolves.toBeUndefined();
    expect(stato.db.tabelle.orders, 'nasce un ordine PAID su soldi già tornati alla cliente').toEqual([]);
    expect(stato.db.tabelle.pending_checkouts![0].status).toBe('CANCELED');
  });

  it('IL CASO VICINO CHE ROMPEVA — la banca ha respinto il rimborso della fascia: nessun ordine, la carta torna al cliente', async () => {
    stato.carta = { id: 'ch_1', amount: 1800, amount_refunded: 0, refunded: false, disputed: false };
    await expect(handleCheckoutCompleted(sessione)).resolves.toBeUndefined();
    expect(stato.db.tabelle.orders, 'nasce un ordine dopo aver detto alla cliente «rimborsato, nessun ordine»').toEqual([]);
    expect(stato.rimborsi).toEqual(['refund_carrello_chiuso_pc_a']);
  });
});
