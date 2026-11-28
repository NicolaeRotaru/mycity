import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FASCE_DI_DOMANI } from '@/lib/quando-arriva';

/**
 * Onda 3, R14-006 — Con la carta accesa non si può pagare un negozio che non ha finito la verifica Stripe.
 *
 * L'interruttore CARTA_ACCESA vale per tutto il sito; la regola viva dice che la carta si accende per
 * un negozio dopo la verifica del suo conto Stripe. A dicembre entra un secondo negozio che non l'ha
 * finita: la cassa leggeva solo nome, posizione e orari, i clienti pagavano con la carta, MyCity teneva
 * i soldi e il negozio non vedeva bonifici (PENDING_SELLER_ONBOARDING) finché non la completava.
 * Adesso la cassa con carta risponde 409 «accetta solo i contanti», col nome del negozio.
 */

const { P1, P2, S1, S2, NEGOZIO } = vi.hoisted(() => ({
  P1: '11111111-1111-1111-1111-111111111111',
  P2: '33333333-3333-3333-3333-333333333333',
  S1: '22222222-2222-2222-2222-222222222222',
  S2: '44444444-4444-4444-4444-444444444444',
  NEGOZIO: { lat: 45.0526, lng: 9.6929 },
}));

const stato = vi.hoisted(() => ({
  conti: [] as Array<Record<string, unknown>>,
  contiInErrore: false,
}));
const createSession = vi.fn(async (_input: unknown) => ({ id: 'cs_test', url: 'https://stripe.test/cs_test' }));

vi.mock('@/lib/funzioni-al-lancio', async (originale) => ({
  ...((await originale()) as Record<string, unknown>),
  CARTA_ACCESA: true,
}));
vi.mock('@/lib/api/middleware', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/middleware')>();
  return {
    ...actual,
    withAuthRateLimit:
      (_opts: unknown, handler: (ctx: { user: unknown; profile: unknown; req: Request }) => unknown) =>
      (req: Request) =>
        handler({
          user: { id: 'buyer-1', email: 'b@x.com', email_confirmed_at: '2020-01-01T00:00:00Z' },
          profile: { id: 'buyer-1', role: 'buyer', is_approved: true },
          req,
        }),
  };
});
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  createMultiSellerCheckoutSession: (input: unknown) => createSession(input),
}));
vi.mock('@/lib/coupons', () => ({ validateCoupon: vi.fn(async () => ({ ok: false, reason: 'no' })) }));
vi.mock('@/lib/shipping-coordinate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/shipping-coordinate')>();
  return { ...actual, coordinateDaIndirizziSalvati: vi.fn(async () => ({ lat: NEGOZIO.lat, lng: NEGOZIO.lng })) };
});
vi.mock('@/lib/geocodifica', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/geocodifica')>();
  return { ...actual, coordinateDiUnIndirizzo: vi.fn(async () => null) };
});
vi.mock('@/lib/supabase/server', () => {
  const prodotti = [
    { id: P1, name: 'Pane', price: 10, images: ['a.jpg'], seller_id: S1, stock: 50, status: 'available' },
    { id: P2, name: 'Mele', price: 5, images: ['b.jpg'], seller_id: S2, stock: 50, status: 'available' },
  ];
  // La vetrina pubblica: tutti e due i negozi ci sono (senza conto Stripe: non è pubblico).
  const vetrina = [
    { id: S1, store_name: 'Forno Verificato', store_lat: NEGOZIO.lat, store_lng: NEGOZIO.lng, store_hours: null },
    { id: S2, store_name: 'Frutta Nuova', store_lat: NEGOZIO.lat, store_lng: NEGOZIO.lng, store_hours: null },
  ];
  const serverFrom = vi.fn((table: string) => {
    if (table === 'products') return { select: () => ({ in: (_c: string, ids: string[]) => Promise.resolve({ data: prodotti.filter((p) => ids.includes(p.id)), error: null }) }) };
    return { select: () => ({ in: (_c: string, ids: string[]) => Promise.resolve({ data: vetrina.filter((v) => ids.includes(v.id)), error: null }) }) };
  });
  const adminFrom = vi.fn((table: string) => {
    if (table === 'pending_checkouts') {
      return {
        select: () => {
          const b: Record<string, unknown> = {
            eq: () => b, gt: () => b, filter: () => b, order: () => b, limit: () => b,
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
          };
          return b;
        },
        insert: () => ({
          select: () => ({
            single: () => Promise.resolve({ data: { id: 'pc_1', expires_at: new Date(Date.now() + 2 * 3600_000).toISOString() }, error: null }),
          }),
        }),
        update: () => ({ eq: () => Promise.resolve({ error: null }) }),
      };
    }
    if (table === 'user_addresses') return { select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) };
    // Il conto Stripe dei negozi, letto col client di servizio.
    if (table === 'profiles') {
      return {
        select: () => ({
          in: (_c: string, ids: string[]) =>
            Promise.resolve(
              stato.contiInErrore
                ? { data: null, error: { message: 'timeout' } }
                : { data: stato.conti.filter((c) => ids.includes(String(c.id))), error: null },
            ),
        }),
      };
    }
    return { insert: () => Promise.resolve({ error: null }) };
  });
  const rpc = vi.fn((fn: string) => (fn === 'claim_coupon' ? Promise.resolve({ data: true, error: null }) : Promise.resolve({ data: 0, error: null })));
  return {
    getServerSupabase: vi.fn(() => ({ from: serverFrom, rpc })),
    getAdminSupabase: vi.fn(() => ({ from: adminFrom, rpc })),
  };
});

import { POST } from '@/app/api/stripe/checkout/route';

function richiesta(negozi: Array<[string, string]>): never {
  return new Request('http://localhost/api/stripe/checkout', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      groups: negozi.map(([sellerId, productId]) => ({ sellerId, items: [{ productId, quantity: 1 }], shippingCents: 0 })),
      delivery: { fullName: 'Mario Rossi', address: 'Via Roma 1', city: 'Piacenza', zip: '29121', phone: '3330000000' },
      couponDiscountCents: 0,
      pickupDiscountCents: 0,
      pickupInStore: false,
      deliverySlot: FASCE_DI_DOMANI[0],
    }),
  }) as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  stato.contiInErrore = false;
  stato.conti = [
    { id: S1, store_name: 'Forno Verificato', stripe_account_id: 'acct_forno', stripe_payouts_enabled: true },
    { id: S2, store_name: 'Frutta Nuova', stripe_account_id: 'acct_frutta', stripe_payouts_enabled: false },
  ];
});

describe('onda 3 · R14-006 — la carta si paga solo ai negozi col conto Stripe verificato', () => {
  it('IL CASO CHE ROMPEVA — Frutta Nuova non ha finito la verifica: 409 «accetta solo i contanti», nessun pagamento', async () => {
    const res = await POST(richiesta([[S2, P2]]));
    const corpo = await res.json();
    expect(res.status, 'si apre il pagamento con la carta di un negozio non verificato').toBe(409);
    expect(JSON.stringify(corpo)).toContain('Frutta Nuova');
    expect(JSON.stringify(corpo)).toContain('contanti');
    expect(createSession).not.toHaveBeenCalled();
  });

  it('IL CASO CHE ROMPEVA — carrello di due negozi, uno senza conto collegato: 409 col suo nome', async () => {
    stato.conti[1] = { id: S2, store_name: 'Frutta Nuova', stripe_account_id: null, stripe_payouts_enabled: null };
    const res = await POST(richiesta([[S1, P1], [S2, P2]]));
    expect(res.status).toBe(409);
    expect(JSON.stringify(await res.json())).toContain('Frutta Nuova');
    expect(createSession).not.toHaveBeenCalled();
  });

  it('lettura del conto caduta: il pagamento non si apre (503), non si indovina', async () => {
    stato.contiInErrore = true;
    const res = await POST(richiesta([[S1, P1]]));
    expect(res.status).toBe(503);
    expect(createSession).not.toHaveBeenCalled();
  });

  it('controprova: il negozio verificato si paga con la carta', async () => {
    const res = await POST(richiesta([[S1, P1]]));
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    expect(createSession).toHaveBeenCalledTimes(1);
  });
});
