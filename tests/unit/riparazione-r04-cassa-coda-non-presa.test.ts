import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { FASCE_DI_DOMANI } from '@/lib/quando-arriva';

/**
 * R04 — Con la posta spenta la campanella della cassa in contanti diceva «sono in coda» anche quando
 * la scrittura in email_queue era fallita.
 *
 * La rotta VERA dei contanti, con lo stesso scaffale finto di riparazione-r04-campanella-del-contante:
 * con RESEND_API_KEY assente sul sito vero `sendEmail` prova a mettere le due email di ogni ordine in
 * coda («Nuovo ordine» al negozio, conferma al cliente); quando la coda rifiuta la riga risponde
 * `inCoda: false`. Qui la coda può rifiutare le righe del negozio, quelle del cliente, tutte o nessuna.
 *
 * Il notifyAdmins finto scarta i doppioni come quello vero (lib/stripe/webhook/comune.ts, `unaVoltaPer`:
 * la seconda riga con la stessa chiave non si scrive, vince chi scrive per primo). Lo prendono tutti: la
 * rotta, posta-non-partita e lib/email/client.ts. Quello che vale in ognuno dei quattro casi:
 * - nessuna campanella che resta dice «in coda» per un'email che non c'è;
 * - nemmeno una scartata come doppione: chi vince la chiave dipende da chi scrive per primo;
 * - per ogni email non messa in coda resta almeno una campanella che dice di avvisare a mano;
 * - con tutte e due in coda resta una campanella per ordine, come prima.
 */

/** La coda della posta (email_queue) rifiuta la riga: quella del «Nuovo ordine» al negozio, quella della conferma al cliente. */
const codaRifiuta = vi.hoisted(() => ({ negozio: false, cliente: false }));
const righeInCoda = vi.hoisted(() => [] as Array<Record<string, unknown>>);
type Campanella = { titolo: string; corpo: string; chiave: string | null; scartata: boolean };
/** Ogni chiamata a notifyAdmins, anche quelle scartate come doppione. */
const tentate = vi.hoisted(() => [] as Campanella[]);
vi.mock('@/lib/stripe/webhook/comune', async (originale) => ({
  ...(await originale<typeof import('@/lib/stripe/webhook/comune')>()),
  notifyAdmins: async (titolo: string, corpo: string, _link: string, opzioni?: { unaVoltaPer?: string }) => {
    const chiave = opzioni?.unaVoltaPer?.trim() || null;
    const scartata = chiave !== null && tentate.some((c) => !c.scartata && c.chiave === chiave);
    tentate.push({ titolo, corpo, chiave, scartata });
    return scartata ? 'gia-mandato' : 'scritto';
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
          const delCliente = riga.user_id === 'cliente-1';
          if (delCliente ? codaRifiuta.cliente : codaRifiuta.negozio) {
            return Promise.resolve({ error: { message: 'coda della posta irraggiungibile' } });
          }
          righeInCoda.push(riga);
          return Promise.resolve({ error: null });
        },
      };
    }
    // Qui arrivano solo le notifiche al negozio e al cliente: le campanelle agli amministratori le prende il finto.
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
  tentate.length = 0;
  codaRifiuta.negozio = false;
  codaRifiuta.cliente = false;
  righeInCoda.length = 0;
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

const tenute = () => tentate.filter((c) => !c.scartata);
const testi = (campanelle: Campanella[]) =>
  campanelle.map((c) => `${c.scartata ? '[scartata] ' : ''}${c.titolo} · ${c.corpo}`).join('\n');

/** Quali email una campanella dice «in coda». «Non può andare in coda» dice il contrario. */
function detteInCoda(corpo: string): { negozio: boolean; cliente: boolean } {
  const resto = corpo.replace(/non può andare in coda/g, '');
  if (!/in coda/.test(resto)) return { negozio: false, cliente: false };
  return { negozio: /Nuovo ordine/.test(resto), cliente: /conferma/.test(resto) };
}

/** Le campanelle che dicono che un'email dell'account non è partita e va avvisato a mano. */
const daAvvisareAMano = (account: string) => tenute().filter((c) => /Avvisa tu/.test(c.corpo) && c.corpo.includes(account));

describe('R04 · cassa in contanti, posta spenta: «in coda» solo per le email che la coda ha preso', () => {
  beforeEach(() => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('RESEND_FROM', 'ordini@mycity.example');
  });

  it.each([
    { caso: 'tutte e due in coda', negozio: true, cliente: true },
    { caso: 'il negozio in coda, il cliente no', negozio: true, cliente: false },
    { caso: 'il cliente in coda, il negozio no', negozio: false, cliente: true },
    { caso: 'nessuna delle due in coda', negozio: false, cliente: false },
  ])('$caso', async ({ negozio, cliente }) => {
    codaRifiuta.negozio = !negozio;
    codaRifiuta.cliente = !cliente;
    await ordina();
    expect(alServizioDiPosta, 'con la posta spenta Resend non va chiamato').toHaveLength(0);
    expect(righeInCoda.filter((r) => r.user_id !== 'cliente-1')).toHaveLength(negozio ? NEGOZI.length : 0);
    expect(righeInCoda.filter((r) => r.user_id === 'cliente-1')).toHaveLength(cliente ? NEGOZI.length : 0);
    expect(tentate.some((c) => /posta del sito è spenta/.test(c.titolo)), 'nessuna campanella: la prova girerebbe a vuoto').toBe(true);

    // Nessuna campanella dice «in coda» per un'email che non c'è: né quelle che restano, né quelle
    // scartate come doppione (chi vince la chiave dipende solo da chi scrive per primo).
    for (const c of tentate) {
      const dette = detteInCoda(c.corpo);
      if (dette.negozio) expect(negozio, `«Nuovo ordine» detto in coda e non c'è:\n${testi([c])}`).toBe(true);
      if (dette.cliente) expect(cliente, `conferma detta in coda e non c'è:\n${testi([c])}`).toBe(true);
    }

    // Ogni email non messa in coda ha la sua campanella che dice di avvisare a mano.
    if (!negozio) {
      for (const n of NEGOZI) expect(daAvvisareAMano(n), `«Nuovo ordine» a ${n} perso in silenzio:\n${testi(tenute())}`).toHaveLength(1);
    }
    expect(daAvvisareAMano('cliente-1'), testi(tenute())).toHaveLength(cliente ? 0 : NEGOZI.length);

    // Con almeno un'email in coda resta una campanella per ordine che lo dice.
    const diconoInCoda = tenute().filter((c) => {
      const dette = detteInCoda(c.corpo);
      return dette.negozio || dette.cliente;
    });
    expect(new Set(diconoInCoda.map((c) => c.chiave)).size, testi(tenute())).toBe(negozio || cliente ? NEGOZI.length : 0);
    if (negozio && cliente) {
      // Come prima: una campanella per ordine, e nessuna che chieda di avvisare a mano.
      expect(tenute().filter((c) => /posta del sito è spenta/.test(c.titolo)), testi(tenute())).toHaveLength(NEGOZI.length);
      expect(testi(tenute())).not.toMatch(/Avvisa tu|Email persa/);
    }
  });
});
