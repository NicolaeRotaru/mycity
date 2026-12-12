import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FASCE_DI_DOMANI } from '@/lib/quando-arriva';

/**
 * Sul sito vero mancava la chiave della posta: l'ordine in contanti nasceva, il negozio non
 * riceveva «Nuovo ordine» e il cliente nessuna conferma, e nessuno lo sapeva. `sendEmail`
 * risponde «skipped» e lascia una riga nel registro; l'avviso della posta rifiutata salta apposta
 * i «skipped». Qui si esegue la rotta VERA dei contanti (scaffale finto del database come in
 * `la-conferma-in-contanti-esce-senza-il-tasto-per-smettere.test.ts`) e si pretende che, sul sito
 * vero e con la posta spenta, gli amministratori ricevano la campanella dell'ordine senza email.
 * Le variabili su Vercel restano da mettere (Nicola): questa prova guarda solo il segnale.
 */

// Il lavoro dopo la risposta (la posta) si raccoglie qui e lo aspetta la prova: si aspetta il fatto,
// non un tempo a orologio vero (R08-008).
const dopoLaRisposta = vi.hoisted(() => [] as Array<() => Promise<void>>);
vi.mock('@/lib/api/dopo-la-risposta', () => ({
  dopoLaRisposta: (lavoro: () => Promise<void>) => { dopoLaRisposta.push(lavoro); },
}));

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
        return { data: { id: 'msg-1' }, error: null };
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
    if (table === 'notifications') return { insert: () => Promise.resolve({ error: null }) };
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
  dopoLaRisposta.length = 0;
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
  // La posta parte dopo la risposta: si aspetta che il lavoro registrato sia finito, anche quello
  // che ne registra altro, senza attese a tempo.
  while (dopoLaRisposta.length > 0) await dopoLaRisposta.shift()!();
}
const dellaPostaSpenta = () => campanelle.filter((c) => /posta/i.test(c.titolo) && /spenta/i.test(c.titolo));

describe('sul sito vero, con la posta spenta, l ordine non nasce in silenzio', () => {
  it('senza RESEND_API_KEY: una campanella per ordine, che dice di avvisare il negozio', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('RESEND_FROM', 'ordini@mycity.example');
    await ordina();
    expect(alServizioDiPosta, 'senza chiave non deve partire niente').toHaveLength(0);
    const viste = dellaPostaSpenta();
    // Le due email dell'ordine (negozio e cliente) chiedono la stessa campanella: la chiave
    // `unaVoltaPer` fa sì che notifyAdmins la scriva una volta sola per ordine.
    expect(viste.length, 'gli ordini nascevano senza email e nessuno lo sapeva').toBeGreaterThan(0);
    expect(viste.every((c) => !!c.opzioni?.unaVoltaPer), 'senza chiave la campanella suona a ogni email').toBe(true);
    expect(new Set(viste.map((c) => c.opzioni?.unaVoltaPer)).size, 'una campanella per ordine').toBe(NEGOZI.length);
    for (const c of viste) {
      expect(c.corpo).toContain('RESEND_API_KEY');
      // 2/12/2026 (ondata 2) — Le due email sono in coda: la campanella lo dice e non chiede più di avvisare a mano.
      expect(c.corpo).toContain('in coda');
    }
  });

  it('senza RESEND_FROM: lo stesso', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('RESEND_API_KEY', 're_prova');
    vi.stubEnv('RESEND_FROM', '');
    await ordina();
    expect(new Set(dellaPostaSpenta().map((c) => c.opzioni?.unaVoltaPer)).size).toBe(NEGOZI.length);
    expect(dellaPostaSpenta()[0].corpo).toContain('RESEND_FROM');
  });

  it('con la posta accesa: nessuna campanella', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('RESEND_API_KEY', 're_prova');
    vi.stubEnv('RESEND_FROM', 'ordini@mycity.example');
    await ordina();
    expect(alServizioDiPosta.length).toBeGreaterThan(0);
    expect(dellaPostaSpenta()).toHaveLength(0);
  });

  it('in anteprima o in locale, dove la posta può mancare apposta: nessuna campanella', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('RESEND_API_KEY', '');
    await ordina();
    expect(dellaPostaSpenta()).toHaveLength(0);
  });
});
