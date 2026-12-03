import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FASCE_DI_DOMANI } from '@/lib/quando-arriva';

/**
 * 2/12/2026 (ondata 2) — Sulla cassa in contanti l'email «Nuovo ordine» al negozio leggeva
 * l'indirizzo con `auth.admin.getUserById`, che non lancia: quando la lettura va storta risponde
 * `{ data: { user: null }, error }`, e il vecchio `if (!sellerEmail) return;` faceva saltare
 * l'email senza coda e senza avviso. E con la posta spenta la campanella diceva «avvisa tu il
 * negozio» anche se le due email dell'ordine erano già in coda: il negozio riceveva due avvisi.
 * Casi scelti da Nicola (2/12 17:15). Passa la rotta vera con la vera `sendEmail`.
 */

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
const coda = vi.hoisted(() => [] as Array<{ user_id: string; template: string; metadata: { subject?: string } }>);
const lettura = vi.hoisted(() => ({ guasta: false }));
// Gli avvisi scritti dal notifyAdmins vero: il mock di `comune` non sempre arriva all'import dinamico di posta-non-partita.
const scritte = vi.hoisted(() => [] as Array<{ titolo: string; corpo: string }>);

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
      eq: (colonna: string) => ({
        single: () => Promise.resolve({ data: venditori[0], error: null }),
        then: (r: (v: unknown) => unknown) => r({ data: colonna === 'role' ? [{ id: 'admin-1' }] : [], error: null }),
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
      return { insert: (righe: Array<{ user_id: string; title: string; body: string }>) => {
        for (const r of [righe].flat()) if (r.user_id === 'admin-1') scritte.push({ titolo: r.title, corpo: r.body });
        return Promise.resolve({ error: null });
      } };
    }
    if (table === 'email_queue') return { insert: (riga: (typeof coda)[number]) => { coda.push(riga); return Promise.resolve({ error: null }); } };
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
          // Come la vera: non lancia, risponde con l'utente vuoto e l'errore.
          getUserById: async (id: string) => lettura.guasta && id === NEGOZI[1]
            ? { data: { user: null }, error: Object.assign(new Error('Database error loading user'), { status: 500 }) }
            : { data: { user: { id, email: `${id}@test.it` } }, error: null },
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
  coda.length = 0;
  scritte.length = 0;
  lettura.guasta = false;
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
describe('contanti: l indirizzo del negozio che non si legge non fa saltare il «Nuovo ordine»', () => {
  it('lettura con errore: l email al negozio entra in coda e gli amministratori lo sanno', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_prova');
    vi.stubEnv('RESEND_FROM', 'ordini@mycity.example');
    lettura.guasta = true;
    await ordina();
    const alNegozio = coda.filter((r) => r.user_id === NEGOZI[1]);
    expect(alNegozio, 'l email «Nuovo ordine» saltava in silenzio: nessuna coda').toHaveLength(1);
    expect(alNegozio[0].template).toBe('posta_rimandata');
    expect(alNegozio[0].metadata.subject).toBeTruthy();
    const avvisi = [...campanelle, ...scritte].filter((c) => /indirizzo/i.test(c.titolo));
    expect(avvisi, 'nessun avviso agli amministratori').toHaveLength(1);
    expect(avvisi[0].corpo).toContain('Database error loading user');
    expect(avvisi[0].corpo).toMatch(/in coda/);
    // Gli altri due negozi ricevono l'email come sempre.
    expect(alServizioDiPosta.filter((p) => String(p.to).endsWith('@test.it') && String(p.to) !== 'cliente@test.it')).toHaveLength(2);
  });
});

describe('contanti: con la posta spenta l avviso non dice «avvisa tu»', () => {
  it('la campanella dice che le email sono in coda e partono entro 3 giorni', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('RESEND_FROM', 'ordini@mycity.example');
    await ordina();
    const spenta = campanelle.filter((c) => /posta/i.test(c.titolo) && /spenta/i.test(c.titolo));
    // Il notifyAdmins finto le conta tutte: la chiave `unaVoltaPer` fa una campanella per ordine.
    expect(new Set(spenta.map((c) => c.opzioni?.unaVoltaPer)).size).toBe(NEGOZI.length);
    expect(coda.length, 'negozio e cliente, per ogni ordine').toBe(NEGOZI.length * 2);
    for (const c of spenta) {
      expect(c.corpo).toContain('RESEND_API_KEY');
      expect(c.corpo).not.toMatch(/avvisa tu/i);
      expect(c.corpo).toMatch(/in coda/);
      expect(c.corpo).toMatch(/3 giorni/);
    }
  });
});
