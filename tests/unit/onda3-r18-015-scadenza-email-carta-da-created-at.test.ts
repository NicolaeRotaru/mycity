import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * 28/11/2026 (onda 3, R18-015) — SULLA STRADA DELLA CARTA LA SCADENZA DELL'EMAIL «NUOVO ORDINE» SI CONTA
 * DA `created_at`, NON DA `new Date()`.
 *
 * La rotta dei contanti lo fa già (scheda 2398). Il webhook della carta passava al modello l'ora del
 * processo, presa dopo l'inserimento: a cavallo del minuto l'email e la pagina dell'ordine (che conta da
 * `orders.created_at`) dicevano due scadenze diverse. Qui l'ordine nasce alle 18:04:59,9 secondo il
 * database e il webhook gira alle 18:05:00,4, con la veloce: l'email deve dire la scadenza di chi è nato
 * alle 18:04:59,9. Stessa impalcatura di l-email-nuovo-ordine-dalla-carta-dice-la-scadenza-vera.
 */
const nato = vi.hoisted(() => ({ il: '2026-10-30T17:04:59.900Z' as string | undefined }));

const dopoLaRisposta: Array<() => Promise<void>> = [];
vi.mock('next/server', () => ({
  after: (fn: () => Promise<void>) => { dopoLaRisposta.push(fn); },
  NextResponse: { json: (b: unknown, i?: ResponseInit) => new Response(JSON.stringify(b), i) },
}));

const spedite: Array<{ to: string; text?: string; html?: string }> = [];
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({
  sendEmail: async (m: { to: string; text?: string; html?: string }) => { spedite.push(m); return { ok: true }; },
}));
vi.mock('@/lib/email/templates', async (originale) => ({
  ...(await originale<Record<string, unknown>>()),
  orderConfirmedBuyerTemplate: () => ({ subject: 's', html: 'h', text: 't' }),
}));
vi.mock('@/lib/analytics/server', () => ({ analyticsConsentita: async () => true, contaAcquisto: async () => {} }));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => ({ paymentIntents: { retrieve: async () => ({ latest_charge: 'ch_1' }) } }),
  computeOrderSplit: () => ({ applicationFeeCents: 100, sellerPayoutCents: 900 }),
}));

const fascia: { slot: string | null } = { slot: null };
const PENDING = () => ({
  id: 'pc_1', buyer_id: 'buyer-1', status: 'PENDING', total_cents: 1800, stripe_session_id: 'cs_1', coupon_code: null,
  pickup_in_store: false,
  delivery: { full_name: 'Maria Rossi', phone: '333', address: 'Via Verdi 10', city: 'Piacenza', zip: '29121', notes: null, lat: null, lng: null, slot: fascia.slot },
  groups: [{
    sellerId: 'pane-quotidiano', storeName: 'Pane Quotidiano', totalCents: 1800, shippingCents: 0, deliveryFeeCents: 300,
    riderFeeCents: 300, couponPortionCents: 0, pickupPortionCents: 0,
    items: [{ productId: 'p1', quantity: 1, unitAmountCents: 1500 }],
  }],
});

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
          single: async () => ({ data: PENDING(), error: null }),
          maybeSingle: async () => ({ data: PENDING(), error: null }),
          then: undefined,
        }),
      }),
      insert: () => ({
        select: () => ({ single: async () => ({ data: { id: 'o1', created_at: nato.il }, error: null }) }),
        then: (r: (v: { error: null }) => unknown) => r({ error: null }),
      }),
      update: () => ({ eq: async () => ({ error: null }) }),
      delete: () => ({ eq: async () => ({ error: null }) }),
    }),
    auth: { admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id}@negozio.test` } } }) } },
  }),
}));

import { handleCheckoutCompleted } from '@/lib/stripe/webhook/ordini';
import { newOrderSellerTemplate } from '@/lib/email/templates';

const sessione = {
  id: 'cs_1', payment_status: 'paid', client_reference_id: 'pc_1', amount_total: 1800, payment_intent: 'pi_1',
  customer_details: { email: 'cliente@test.it', name: 'Maria Rossi' }, metadata: {},
} as never;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  spedite.length = 0;
  dopoLaRisposta.length = 0;
});
afterEach(() => vi.useRealTimers());

const VELOCE = 'Adesso · arrivo in 30-60 min';
const testoPer = (createdAt: Date) =>
  newOrderSellerTemplate({ sellerName: null, orderId: 'o1', total: 18, itemsCount: 1, deliverySlot: VELOCE, createdAt, storeHours: undefined }).text;

async function paga(ora: string) {
  fascia.slot = VELOCE;
  vi.setSystemTime(new Date(ora));
  await handleCheckoutCompleted(sessione);
  for (const lavoro of dopoLaRisposta) await lavoro();
  return spedite.find((m) => m.to === 'pane-quotidiano@negozio.test');
}

describe('R18-015 · la scadenza dell email «Nuovo ordine» della carta parte dalla nascita scritta dal database', () => {
  it('nato alle 18:04:59,9, webhook alle 18:05:00,4: l email dice la scadenza di created_at', async () => {
    nato.il = '2026-10-30T17:04:59.900Z';
    const daCreatedAt = testoPer(new Date(nato.il));
    const dallOrologio = testoPer(new Date('2026-10-30T17:05:00.400Z'));
    expect(daCreatedAt, 'il caso non è sul confine: la prova non distingue').not.toBe(dallOrologio);

    const alNegozio = await paga('2026-10-30T17:05:00.400Z');
    expect(alNegozio?.text).toBe(daCreatedAt);
  });

  it('senza created_at nella risposta (database vecchio) si usa l ora di adesso, come prima', async () => {
    nato.il = undefined;
    const alNegozio = await paga('2026-10-30T17:05:00.400Z');
    expect(alNegozio?.text).toBe(testoPer(new Date('2026-10-30T17:05:00.400Z')));
  });
});
