import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FASCE_DI_DOMANI } from '@/lib/quando-arriva';

/**
 * 28/10/2026 — ANCHE LA ROTTA DELLA CARTA SI FERMA SE NON VEDE IL NEGOZIO.
 *
 * Stessa riga della rotta dei contanti: `const sellers = venditoriLetti.data`, senza guardare
 * l'errore né quanti negozi erano tornati. Con la lista vuota il controllo «negozio chiuso» e
 * quello «fuori zona» non hanno nessuno da controllare, e la consegna perde le coordinate del
 * negozio. Al lancio la carta è spenta, ma la regola è una sola: quando si riaccende, deve già
 * fermarsi come i contanti. Qui il pagamento non deve aprirsi.
 */

const P1 = '11111111-1111-1111-1111-111111111111';
const S1 = '22222222-2222-2222-2222-222222222222';
const NEGOZIO = { lat: 45.0526, lng: 9.6929, nome: 'Forno di prova' };

const state: { products: unknown[]; sellers: { data: unknown[] | null; error: { message: string } | null } } = {
  products: [],
  sellers: { data: [], error: null },
};

const createSession = vi.fn(async (_input: unknown) => ({ id: 'cs_test', url: 'https://stripe.test/cs_test' }));

// 31/10/2026 — Al lancio la carta è spenta (CARTA_ACCESA in lib/funzioni-al-lancio.ts) e la rotta
// la rifiuta anche con le chiavi. Questa prova misura il percorso della carta: la accende per finta.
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

const profilo = vi.hoisted(() => ({ risposta: { data: [] as unknown[] | null, error: null as unknown } }));
vi.mock('@/lib/supabase/server', () => {
  const serverFrom = vi.fn((table: string) => {
    if (table === 'products') {
      return { select: () => ({ in: () => Promise.resolve({ data: state.products, error: null }) }) };
    }
    return { select: () => ({ in: () => Promise.resolve(state.sellers) }) };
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
            single: () =>
              Promise.resolve({
                data: { id: 'pc_1', expires_at: new Date(Date.now() + 2 * 3600_000).toISOString() },
                error: null,
              }),
          }),
        }),
        update: () => ({ eq: () => Promise.resolve({ error: null }) }),
      };
    }
    if (table === 'user_addresses') {
      return { select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) };
    }
    // Il profilo, letto col client di servizio: qui il negozio non c'è (uscito, o mai stato negozio).
    if (table === 'profiles') {
      return { select: () => ({ in: () => Promise.resolve(profilo.risposta) }) };
    }
    return { insert: () => Promise.resolve({ error: null }) };
  });
  const rpc = vi.fn((fn: string) => {
    if (fn === 'claim_coupon') return Promise.resolve({ data: true, error: null });
    return Promise.resolve({ data: 0, error: null });
  });
  return {
    getServerSupabase: vi.fn(() => ({ from: serverFrom, rpc })),
    getAdminSupabase: vi.fn(() => ({ from: adminFrom, rpc })),
  };
});

import { POST } from '@/app/api/stripe/checkout/route';

function richiesta(): never {
  return new Request('http://localhost/api/stripe/checkout', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      groups: [{ sellerId: S1, items: [{ productId: P1, quantity: 1 }], shippingCents: 0 }],
      delivery: { fullName: 'Mario Rossi', address: 'Via Roma 1', city: 'Piacenza', zip: '29121', phone: '3330000000' },
      couponDiscountCents: 0,
      pickupDiscountCents: 0,
      pickupInStore: false,
      deliverySlot: FASCE_DI_DOMANI[0],
    }),
  }) as never;
}

/**
 * S01 — 2144: i tre casi del ripescaggio del negozio senza insegna che mancavano.
 * La vetrina pubblica non restituisce il negozio; il profilo letto col client di
 * servizio decide: approvato → si paga, non approvato → 409, illeggibile → 503.
 */
describe('S01 / 2144 — il negozio senza insegna si ripesca dal profilo', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.products = [{ id: P1, name: 'Pane', price: 10, images: ['a.jpg'], seller_id: S1, stock: 50, status: 'available' }];
    state.sellers = { data: [], error: null };
  });
  const negozio = (extra: Record<string, unknown>) => ({
    // Onda 3, R14-006 — col conto Stripe verificato: la carta si paga solo a lui.
    id: S1, store_name: null, store_lat: NEGOZIO.lat, store_lng: NEGOZIO.lng, store_hours: null, role: 'seller', is_approved: true,
    stripe_account_id: 'acct_s1', stripe_payouts_enabled: true, ...extra,
  });
  it('ripescaggio riuscito (negozio approvato): il pagamento si apre', async () => {
    profilo.risposta = { data: [negozio({})], error: null };
    const res = await POST(richiesta());
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    expect(createSession).toHaveBeenCalledTimes(1);
  });
  it('profilo non approvato: 409 e nessun pagamento', async () => {
    profilo.risposta = { data: [negozio({ is_approved: false })], error: null };
    const res = await POST(richiesta());
    expect(res.status).toBe(409);
    expect(createSession).not.toHaveBeenCalled();
  });
  it('profilo che non è un negozio: 409', async () => {
    profilo.risposta = { data: [negozio({ role: 'buyer' })], error: null };
    expect((await POST(richiesta())).status).toBe(409);
  });
  it('profilo illeggibile: 503', async () => {
    profilo.risposta = { data: null, error: { message: 'timeout' } };
    const res = await POST(richiesta());
    expect(res.status).toBe(503);
    expect(createSession).not.toHaveBeenCalled();
  });
});
