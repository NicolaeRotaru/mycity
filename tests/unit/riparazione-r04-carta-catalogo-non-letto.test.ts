import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FASCE_DI_DOMANI } from '@/lib/quando-arriva';

/**
 * R04 — CON LA CARTA, SE IL DATABASE NON RISPONDE, LA CASSA DICE «RIPROVA».
 *
 * La lettura dei prodotti caduta rispondeva 404 «Prodotti non trovati.»; l'errore della lettura delle
 * varianti non era mai guardato: la mappa restava vuota e la cassa rispondeva 400 «Variante non valida
 * per <prodotto>». Il cliente leggeva che il carrello era sbagliato, e toglieva un prodotto che c'è.
 * Una lettura caduta è un guasto passeggero: 503, «riprova fra poco». Solo la mappa degli errori:
 * importi, stati e chiavi del pagamento non si toccano.
 *
 * Lo stesso scaffale finto di la-carta-si-ferma-se-la-lettura-dei-negozi-torna-corta.
 */

const P1 = '11111111-1111-1111-1111-111111111111';
const S1 = '22222222-2222-2222-2222-222222222222';
const V1 = '33333333-3333-3333-3333-333333333333';
const NEGOZIO = { lat: 45.0526, lng: 9.6929, nome: 'Magliette di prova' };
const GIU = { code: '08006', message: 'connessione persa' };

type Lettura = { data: unknown[] | null; error: { code?: string; message: string } | null };
const state: { prodotti: Lettura; varianti: Lettura; sellers: Lettura } = {
  prodotti: { data: [], error: null },
  varianti: { data: [], error: null },
  sellers: { data: [], error: null },
};

const createSession = vi.fn(async (_input: unknown) => ({ id: 'cs_test', url: 'https://stripe.test/cs_test' }));

// Al lancio la carta è spenta (CARTA_ACCESA): la prova misura il percorso della carta e la accende per finta.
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
  const serverFrom = vi.fn((table: string) => {
    if (table === 'products') return { select: () => ({ in: () => Promise.resolve(state.prodotti) }) };
    if (table === 'product_variants') return { select: () => ({ in: () => Promise.resolve(state.varianti) }) };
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
    if (table === 'profiles') {
      return { select: () => ({ in: () => Promise.resolve({ data: [], error: null }) }) };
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
      groups: [{ sellerId: S1, items: [{ productId: P1, quantity: 1, variantId: V1 }], shippingCents: 0 }],
      delivery: { fullName: 'Mario Rossi', address: 'Via Roma 1', city: 'Piacenza', zip: '29121', phone: '3330000000' },
      couponDiscountCents: 0,
      pickupDiscountCents: 0,
      pickupInStore: false,
      deliverySlot: FASCE_DI_DOMANI[0],
    }),
  }) as never;
}

async function messaggio(res: Response): Promise<string> {
  const j = (await res.clone().json()) as { error?: { message?: string } | string };
  return typeof j.error === 'string' ? j.error : (j.error?.message ?? '');
}

describe('R04 · la cassa con la carta e il catalogo che non si legge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z'));
    state.prodotti = {
      data: [{ id: P1, name: 'Maglietta', price: 15, images: ['a.jpg'], seller_id: S1, stock: 50, status: 'available', has_variants: true }],
      error: null,
    };
    state.varianti = { data: [{ id: V1, product_id: P1, label: 'M', stock: 5 }], error: null };
    state.sellers = {
      data: [{ id: S1, store_name: NEGOZIO.nome, full_name: null, store_lat: NEGOZIO.lat, store_lng: NEGOZIO.lng }],
      error: null,
    };
  });
  afterEach(() => vi.useRealTimers());

  it('controllo: con tutto letto il pagamento si apre (il finto database funziona)', async () => {
    const res = await POST(richiesta());
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    expect(createSession).toHaveBeenCalledTimes(1);
  });

  it('la lettura dei prodotti cade: 503 «riprova», non «Prodotti non trovati»', async () => {
    state.prodotti = { data: null, error: GIU };
    const res = await POST(richiesta());
    expect(res.status).toBe(503);
    const m = await messaggio(res);
    expect(m).not.toMatch(/non trovati/);
    expect(m).toMatch(/riprova/i);
    expect(createSession).not.toHaveBeenCalled();
  });

  it('la lettura delle varianti cade: 503 «riprova», non «Variante non valida»', async () => {
    state.varianti = { data: null, error: GIU };
    const res = await POST(richiesta());
    expect(res.status).toBe(503);
    const m = await messaggio(res);
    expect(m).not.toMatch(/Variante non valida/);
    expect(m).toMatch(/riprova/i);
    expect(createSession).not.toHaveBeenCalled();
  });

  it('controprova: i prodotti non ci sono davvero: resta 404 «Prodotti non trovati.»', async () => {
    state.prodotti = { data: [], error: null };
    const res = await POST(richiesta());
    expect(res.status).toBe(404);
    expect(await messaggio(res)).toBe('Prodotti non trovati.');
  });

  it('controprova: la variante non c è davvero: resta 400 «Variante non valida»', async () => {
    state.varianti = { data: [], error: null };
    const res = await POST(richiesta());
    expect(res.status).toBe(400);
    expect(await messaggio(res)).toMatch(/Variante non valida/);
  });
});
