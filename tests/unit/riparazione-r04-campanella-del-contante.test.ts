import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FASCE_DI_DOMANI } from '@/lib/quando-arriva';

/**
 * R04 — Con la posta spenta, la campanella del contante scriveva
 * «l'email «email «Nuovo ordine» al negozio»».
 *
 * La rotta dei contanti passava a `avvisaSeLaPostaNonParte` il nome «email «Nuovo ordine» al negozio»,
 * e il ramo della posta spenta (lib/stripe/webhook/posta-non-partita.ts) ci mette intorno «l'email «…»».
 * Qui la rotta VERA dei contanti, con lo stesso scaffale finto del database di
 * riparazione-r27-ordine-con-la-posta-spenta.test.ts: con la posta spenta la campanella dice
 * «l'email «Nuovo ordine»», e quando Resend rifiuta l'avviso resta «Email «Nuovo ordine» al negozio».
 */

const resendRifiuta = vi.hoisted(() => ({ si: false }));
/** Gli avvisi scritti dal notifyAdmins vero (posta-non-partita.ts lo prende da sé, fuori dal finto qui sotto). */
const avvisiScritti = vi.hoisted(() => [] as Array<{ title: string; body: string }>);
const campanelle = vi.hoisted(() => [] as Array<{ titolo: string; corpo: string; opzioni?: { unaVoltaPer?: string } }>);
vi.mock('@/lib/stripe/webhook/comune', async (originale) => ({
  ...(await originale<typeof import('@/lib/stripe/webhook/comune')>()),
  notifyAdmins: async (titolo: string, corpo: string, _link: string, opzioni?: { unaVoltaPer?: string }) => {
    campanelle.push({ titolo, corpo, opzioni });
    return 'scritto';
  },
}));

const NEGOZI = [
  'aaaaaaaa-0000-0000-0000-000000000001',
  'bbbbbbbb-0000-0000-0000-000000000002',
  'cccccccc-0000-0000-0000-000000000003',
];
const PRODOTTI = [
  '11111111-1111-1111-1111-111111111111',
  '22222222-2222-2222-2222-222222222222',
  '33333333-3333-3333-3333-333333333333',
];

const inseriti: Array<Record<string, unknown>> = [];

type Pacchetto = { to?: string | string[]; subject?: string; html?: string; headers?: Record<string, string> };
/** Il pacchetto vero, come lo riceve il servizio di posta: qui e' finto solo Resend. */
const alServizioDiPosta: Pacchetto[] = [];
vi.mock('resend', () => ({
  Resend: class {
    emails = {
      send: async (p: Pacchetto) => {
        alServizioDiPosta.push(p);
        return resendRifiuta.si
          ? { data: null, error: { name: 'validation_error', message: 'dominio non verificato' } }
          : { data: { id: 'msg-1' }, error: null };
      },
    };
  },
}));

function risolvibile(valore: unknown) {
  const b: Record<string, unknown> = {
    select: () => b,
    eq: () => b,
    in: () => b,
    is: () => b,
    insert: () => b,
    update: () => b,
    delete: () => b,
    order: () => b,
    limit: () => b,
    single: () => Promise.resolve(valore),
    maybeSingle: () => Promise.resolve(valore),
    then: (res: (v: unknown) => unknown) => res(valore),
  };
  return b;
}

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit: (
    _opts: unknown,
    h: (ctx: { user: { id: string; email: string; email_confirmed_at: string }; profile: unknown; req: unknown }) => unknown,
  ) => (req: unknown) => h({
    user: { id: 'cliente-1', email: 'cliente@test.it', email_confirmed_at: '2026-01-01T00:00:00Z' },
    profile: { role: 'buyer', is_approved: true },
    req,
  }),
  assertCanPurchase: vi.fn(() => null),
}));
vi.mock('@/lib/coupons', () => ({ validateCoupon: vi.fn(async () => ({ ok: false, reason: 'nessuno' })) }));
vi.mock('@/lib/shipping', () => ({ shippingCentsFor: vi.fn(() => 500), compensoRiderCents: vi.fn(() => 250) }));
vi.mock('@/lib/shipping-coordinate', () => ({ coordinateDaIndirizziSalvati: vi.fn(async () => null) }));
// 3/9/2026 — la rotta adesso decide con `negozioPuoServire`, che guarda la fascia
// scelta e non solo l'orologio (l'ordine serale per domani non si rifiuta piu').
vi.mock('@/lib/store-hours', () => ({
  negozioPuoServire: vi.fn(() => true),
  motivoNegozioChiuso: vi.fn((n: string) => `${n} è chiuso in questo momento.`),
}));
vi.mock('@/lib/promotions', () => ({
  fetchActiveDiscounts: vi.fn(async () => new Map()),
  discountedUnitCents: vi.fn((prezzo: number) => Math.round(prezzo * 100)),
}));
vi.mock('@/lib/stripe/client', () => ({
  computeOrderSplit: vi.fn(() => ({ applicationFeeCents: 100, sellerPayoutCents: 900 })),
}));
vi.mock('@/lib/analytics/server', () => ({
  contaAcquisto: vi.fn(async () => undefined),
  misuraAttiva: () => true,
  analyticsConsentita: vi.fn(async () => false),
}));

vi.mock('@/lib/supabase/server', () => {
  const prodotti = PRODOTTI.map((id, i) => ({
    id, seller_id: NEGOZI[i], name: `Roba ${i}`, price: 5, stock: 10, has_variants: false, images: [], status: 'available',
  }));
  const venditori = NEGOZI.map((id, i) => ({
    id, store_name: `Negozio ${i}`, store_lat: 45.05, store_lng: 9.69, store_hours: null,
  }));

  const tabellaProfili = () => ({
    select: () => ({
      // La lettura vecchia: una per ordine.
      eq: () => ({
        single: () => Promise.resolve({ data: venditori[0], error: null }),
        // Gli amministratori, per il notifyAdmins vero che la campanella della posta prende da sola.
        then: (res: (v: unknown) => unknown) => res({ data: [{ id: 'admin-1' }], error: null }),
      }),
      // Quella nuova: tutti i negozi del carrello in un colpo solo.
      in: () => Promise.resolve({ data: venditori, error: null }),
    }),
  });

  const from = (table: string): Record<string, unknown> => {
    if (table === 'profiles') return tabellaProfili() as unknown as Record<string, unknown>;
    if (table === 'products') return risolvibile({ data: prodotti, error: null });
    if (table === 'seller_public_profiles') return risolvibile({ data: venditori, error: null });
    if (table === 'product_variants') return risolvibile({ data: [], error: null });
    if (table === 'orders') {
      return {
        insert: (valori: Record<string, unknown>) => {
          inseriti.push(valori);
          return { select: () => ({ single: () => Promise.resolve({ data: { id: `ord-${inseriti.length}` }, error: null }) }) };
        },
        delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
      };
    }
    if (table === 'order_items') return { insert: () => Promise.resolve({ error: null }) };
    if (table === 'notifications') {
      return {
        insert: (righe: unknown) => {
          avvisiScritti.push(...([] as Array<{ title: string; body: string }>).concat(righe as never));
          return Promise.resolve({ error: null });
        },
      };
    }
    return risolvibile({ data: [], error: null });
  };

  const rpc = (name: string) => {
    if (name === 'wallet_debit') return Promise.resolve({ data: 0, error: null });
    return Promise.resolve({ data: null, error: null });
  };

  return {
    getAdminSupabase: () => ({
      from,
      rpc,
      auth: {
        admin: {
          getUserById: async (id: string) => ({ data: { user: { id, email: `${id}@test.it` } } }),
        },
      },
    }),
    getServerSupabase: async () => ({
      auth: { getUser: async () => ({ data: { user: { id: 'cliente-1', email: 'cliente@test.it' } } }) },
      from,
    }),
  };
});

function richiesta(): never {
  return new Request('http://localhost/api/orders/cod', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      groups: NEGOZI.map((sellerId, i) => ({
        sellerId,
        items: [{ productId: PRODOTTI[i], quantity: 1 }],
      })),
      delivery: { fullName: 'Maria Rossi', address: 'Via Verdi 10', city: 'Piacenza', zip: '29121', phone: '3331234567' },
      pickupInStore: false,
      deliverySlot: FASCE_DI_DOMANI[0],
      useCredit: false,
    }),
  }) as never;
}

beforeEach(() => {
  inseriti.length = 0;
  alServizioDiPosta.length = 0;
  campanelle.length = 0;
  resendRifiuta.si = false;
  avvisiScritti.length = 0;
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://mycity.example');
  vi.stubEnv('UNSUBSCRIBE_SECRET', 'un-segreto-lungo-abbastanza');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function ordina() {
  const { POST } = await import('@/app/api/orders/cod/route');
  const res = await (POST as unknown as (req: never) => Promise<Response>)(richiesta());
  expect(res.status).toBe(200);
  // La posta parte dopo la risposta: le si lascia il tempo di uscire.
  await new Promise((r) => setTimeout(r, 60));
}

/** Tutte le campanelle: quelle del finto di comune.ts e quelle scritte dal notifyAdmins vero. */
const tutte = () => [
  ...campanelle.map((c) => ({ titolo: c.titolo, corpo: c.corpo })),
  ...avvisiScritti.map((a) => ({ titolo: a.title, corpo: a.body })),
];
const testi = () => tutte().map((c) => `${c.titolo} · ${c.corpo}`).join('\n');
const dellaPosta = () => tutte().filter((c) => /posta/i.test(c.titolo) && /spenta/i.test(c.titolo));

describe('R04 · la campanella del contante nomina l email una volta sola', () => {
  it('posta spenta (manca RESEND_API_KEY): «l email «Nuovo ordine»», senza «email «email»', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('RESEND_FROM', 'ordini@mycity.example');
    await ordina();
    const viste = dellaPosta();
    expect(viste.length, 'la campanella della posta spenta non suona: la prova girerebbe a vuoto').toBeGreaterThan(0);
    expect(testi()).not.toMatch(/«email «/);
    expect(testi()).not.toMatch(/«l'email «email/);
    const delNegozio = viste.filter((c) => /Nuovo ordine/.test(c.corpo) && /l'email «/.test(c.corpo));
    expect(delNegozio.length, `nessuna campanella dice quale email: ${testi()}`).toBeGreaterThan(0);
    for (const c of delNegozio) expect(c.corpo).toContain("l'email «Nuovo ordine» non è partita");
  });

  it('posta spenta (manca RESEND_FROM): lo stesso', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('RESEND_API_KEY', 're_prova');
    vi.stubEnv('RESEND_FROM', '');
    await ordina();
    expect(dellaPosta().some((c) => c.corpo.includes("l'email «Nuovo ordine» non è partita")), testi()).toBe(true);
    expect(testi()).not.toMatch(/«email «/);
  });

  it('Resend rifiuta: l avviso dice ancora «Email «Nuovo ordine» al negozio non è partita»', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('RESEND_API_KEY', 're_prova');
    vi.stubEnv('RESEND_FROM', 'ordini@mycity.example');
    resendRifiuta.si = true;
    await ordina();
    const rifiuti = tutte().filter((c) => c.titolo === 'Email non partita');
    expect(rifiuti.some((c) => c.corpo.startsWith('Email «Nuovo ordine» al negozio non è partita')), testi()).toBe(true);
  });
});
