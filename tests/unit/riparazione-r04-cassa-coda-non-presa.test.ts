import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FASCE_DI_DOMANI } from '@/lib/quando-arriva';

/**
 * R04 — Con la posta spenta la campanella della cassa in contanti diceva «sono in coda» anche quando
 * la scrittura in email_queue era fallita.
 *
 * La rotta VERA dei contanti, con lo stesso scaffale finto di riparazione-r04-campanella-del-contante:
 * con RESEND_API_KEY assente sul sito vero `sendEmail` prova a mettere le due email in coda; quando la
 * coda rifiuta la riga risponde `inCoda: false`, e la campanella «Ordine senza email» non deve dire
 * che il «Nuovo ordine» e la conferma sono in coda. Con la coda che le prende, la stessa campanella
 * suona ancora (la prova non gira a vuoto).
 */

const resendRifiuta = vi.hoisted(() => ({ si: false }));
/** La coda della posta (email_queue) rifiuta la riga. */
const codaRifiuta = vi.hoisted(() => ({ si: false }));
const righeInCoda = vi.hoisted(() => [] as Array<Record<string, unknown>>);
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
    if (table === 'email_queue') {
      return {
        ...risolvibile({ data: [], error: null }),
        insert: (riga: Record<string, unknown>) => {
          if (codaRifiuta.si) return Promise.resolve({ error: { message: 'coda della posta irraggiungibile' } });
          righeInCoda.push(riga);
          return Promise.resolve({ error: null });
        },
      };
    }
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
  codaRifiuta.si = false;
  righeInCoda.length = 0;
  avvisiScritti.length = 0;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-10T09:00:00Z'));
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://mycity.example');
  vi.stubEnv('UNSUBSCRIBE_SECRET', 'un-segreto-lungo-abbastanza');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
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

const ordineSenzaEmail = () => tutte().filter((c) => c.titolo === 'Ordine senza email: la posta del sito è spenta');

describe('R04 · cassa in contanti, posta spenta: «in coda» solo se la coda l ha presa', () => {
  beforeEach(() => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('RESEND_FROM', 'ordini@mycity.example');
  });

  it('la coda prende le email: la campanella dice che sono in coda', async () => {
    await ordina();
    expect(righeInCoda.length, 'nessuna riga in email_queue: la prova girerebbe a vuoto').toBeGreaterThan(0);
    const viste = ordineSenzaEmail();
    expect(viste.length, testi()).toBeGreaterThan(0);
    for (const c of viste) expect(c.corpo).toMatch(/sono in coda/);
  });

  it('la coda rifiuta la riga: nessuna campanella dice «sono in coda»', async () => {
    codaRifiuta.si = true;
    await ordina();
    expect(righeInCoda).toHaveLength(0);
    expect(alServizioDiPosta, 'con la posta spenta Resend non va chiamato').toHaveLength(0);
    expect(ordineSenzaEmail(), testi()).toHaveLength(0);
    expect(testi()).not.toMatch(/sono in coda/);
    // Resta la campanella che chiede di avvisare a mano (lib/stripe/webhook/posta-non-partita.ts).
    expect(tutte().some((c) => /non può andare in coda/.test(c.corpo)), testi()).toBe(true);
  });
});
