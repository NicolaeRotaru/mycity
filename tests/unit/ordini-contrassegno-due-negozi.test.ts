import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FASCE_DI_DOMANI } from '@/lib/quando-arriva';

/**
 * Spesa da due negozi pagata in contanti, e la merce del secondo finisce.
 *
 * Il difetto: il ciclo crea un ordine per negozio. Se la riserva della merce
 * fallisce sul secondo, si usciva con «alcuni articoli non sono più
 * disponibili» SENZA annullare l'ordine già creato per il primo. Il cliente
 * credeva di non aver ordinato niente; il primo negozio aveva un ordine vero da
 * preparare, con la merce scalata. Le altre due uscite di errore, poche righe
 * sotto, l'annullamento lo facevano: mancava solo questa.
 *
 * Questa suite copre anche il fatto che il compenso del fattorino venga scritto
 * sull'ordine (prima non lo scriveva nessuno) — la radiografia segnalava zero
 * test sui due percorsi che creano gli ordini.
 */

const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
const inseriti: Array<Record<string, unknown>> = [];
const cancellati: Array<{ tabella: string; valore: unknown }> = [];
// #159 — campanelle e posta partite davvero.
const campanelle: Array<Record<string, unknown>> = [];
const postaInviata: Array<Record<string, unknown>> = [];
// #208 — acquisti contati dal server.
const acquistiContati: Array<Record<string, unknown>> = [];

/** Fa fallire la riserva della merce a partire da questa chiamata (1-based). */
let riservaFallisceAllaChiamata = 0;
let chiamateRiserva = 0;

function risolvibile(valore: unknown) {
  const b: Record<string, unknown> = {
    select: () => b,
    eq: () => b,
    in: () => b,
    insert: () => b,
    update: () => b,
    delete: () => b,
    limit: () => b,
    single: () => Promise.resolve(valore),
    maybeSingle: () => Promise.resolve(valore),
    then: (res: (v: unknown) => unknown) => res(valore),
  };
  return b;
}

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/api/middleware', () => ({
  // Il wrapper vero prende (opzioni, gestore) e passa al gestore
  // { user, profile, req }: qui si salta autenticazione e limite di richieste.
  withAuthRateLimit: (
    _opts: unknown,
    h: (ctx: { user: { id: string; email: string; email_confirmed_at: string }; profile: unknown; req: unknown }) => unknown,
  ) => (req: unknown) => h({
    user: { id: 'cliente-1', email: 'cliente@test.it', email_confirmed_at: '2026-01-01T00:00:00Z' },
    profile: { role: 'buyer', is_approved: true },
    req,
  }),
  // Restituisce una risposta solo quando BLOCCA: null = via libera.
  assertCanPurchase: vi.fn(() => null),
}));
vi.mock('@/lib/coupons', () => ({ validateCoupon: vi.fn(async () => ({ ok: false, reason: 'nessuno' })) }));
vi.mock('@/lib/shipping', () => ({
  shippingCentsFor: vi.fn(() => 500),
  compensoRiderCents: vi.fn(() => 250),
}));
vi.mock('@/lib/shipping-coordinate', () => ({
  coordinateDaIndirizziSalvati: vi.fn(async () => null),
}));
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
vi.mock('@/lib/email/client', () => ({
  sendEmail: vi.fn(async (m: Record<string, unknown>) => { postaInviata.push(m); return { ok: true, id: 'e1' }; }),
}));
vi.mock('@/lib/email/templates', () => ({
  orderConfirmedBuyerTemplate: vi.fn(() => ({ subject: 's', html: 'h' })),
  newOrderSellerTemplate: vi.fn(() => ({ subject: 's', html: 'h' })),
}));
vi.mock('@/lib/stripe/client', () => ({
  computeOrderSplit: vi.fn(() => ({ applicationFeeCents: 100, sellerPayoutCents: 900 })),
}));
vi.mock('@/lib/analytics/server', () => ({
  contaAcquisto: vi.fn(async (a: Record<string, unknown>) => { acquistiContati.push(a); }),
  misuraAttiva: () => true,
  // 21/8/2026 — Il consenso all'analitica adesso lo legge il server prima di
  // contare: senza questa riga il finto non ha la funzione e la rotta cade.
  analyticsConsentita: vi.fn(async () => true),
}));

vi.mock('@/lib/supabase/server', () => {
  const prodotti = [
    { id: '11111111-1111-1111-1111-111111111111', seller_id: 'aaaaaaaa-0000-0000-0000-000000000001', name: 'Pane', price: 5, stock: 10, has_variants: false, images: [], status: 'available' },
    { id: '22222222-2222-2222-2222-222222222222', seller_id: 'bbbbbbbb-0000-0000-0000-000000000002', name: 'Fiori', price: 8, stock: 10, has_variants: false, images: [], status: 'available' },
  ];
  const venditori = [
    { id: 'aaaaaaaa-0000-0000-0000-000000000001', store_name: 'Forno', full_name: null, store_lat: 45.05, store_lng: 9.69, store_hours: null, email: 'a@b.it', role: 'seller', is_approved: true },
    { id: 'bbbbbbbb-0000-0000-0000-000000000002', store_name: 'Fiorista', full_name: null, store_lat: 45.06, store_lng: 9.70, store_hours: null, email: 'c@d.it', role: 'seller', is_approved: true },
  ];

  const from = (table: string): Record<string, unknown> => {
    if (table === 'products') return risolvibile({ data: prodotti, error: null });
    if (table === 'profiles') return risolvibile({ data: venditori, error: null });
    // Il ramo della cassa ora vuole ogni negozio del carrello in vetrina (o approvato
    // nel profilo): la vetrina finta restituisce i due negozi, come in produzione.
    if (table === 'seller_public_profiles') return risolvibile({ data: venditori, error: null });
    if (table === 'product_variants') return risolvibile({ data: [], error: null });
    if (table === 'orders') {
      return {
        insert: (valori: Record<string, unknown>) => {
          inseriti.push(valori);
          return {
            select: () => ({
              single: () => Promise.resolve({ data: { id: `ord-${inseriti.length}` }, error: null }),
            }),
          };
        },
        delete: () => ({
          eq: (_c: string, v: unknown) => {
            cancellati.push({ tabella: 'orders', valore: v });
            return Promise.resolve({ error: null });
          },
        }),
        select: () => risolvibile({ data: [], error: null }),
      };
    }
    if (table === 'order_items') {
      return {
        insert: () => Promise.resolve({ error: null }),
        delete: () => ({
          eq: (_c: string, v: unknown) => {
            cancellati.push({ tabella: 'order_items', valore: v });
            return Promise.resolve({ error: null });
          },
        }),
      };
    }
    if (table === 'notifications') {
      return {
        insert: (valori: Record<string, unknown> | Record<string, unknown>[]) => {
          // 22/8/2026 — le campanelle adesso si scrivono TUTTE INSIEME, con una
          // riga sola invece di una per volta: il finto deve saper accogliere
          // anche l'elenco.
          if (Array.isArray(valori)) campanelle.push(...valori);
          else campanelle.push(valori);
          return Promise.resolve({ error: null });
        },
      };
    }
    return risolvibile({ data: [], error: null });
  };

  const rpc = (name: string, args: Record<string, unknown>) => {
    rpcCalls.push({ name, args });
    if (name === 'reserve_stock') {
      chiamateRiserva++;
      if (riservaFallisceAllaChiamata > 0 && chiamateRiserva >= riservaFallisceAllaChiamata) {
        return Promise.resolve({ data: null, error: { message: 'merce finita' } });
      }
    }
    if (name === 'wallet_debit') return Promise.resolve({ data: 0, error: null });
    return Promise.resolve({ data: null, error: null });
  };

  return {
    getAdminSupabase: () => ({
      from,
      rpc,
      // Serve alla mail «Nuovo ordine» verso il venditore: senza, quel ramo
      // finiva nel catch e la posta al negozio non veniva nemmeno tentata.
      auth: { admin: { getUserById: async (id: string) => ({ data: { user: { id, email: `${id}@test.it` } } }) } },
    }),
    getServerSupabase: async () => ({
      auth: { getUser: async () => ({ data: { user: { id: 'cliente-1', email: 'cliente@test.it' } } }) },
      from,
    }),
  };
});

function richiesta(chiaveDelCheckout?: string): never {
  return new Request('http://localhost/api/orders/cod', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      // 30/8/2026 (R163) — la chiave nata nel browser all'ingresso in cassa,
      // quella che ha viaggiato con `checkout_started`.
      ...(chiaveDelCheckout ? { checkoutId: chiaveDelCheckout } : {}),
      groups: [
        { sellerId: 'aaaaaaaa-0000-0000-0000-000000000001', items: [{ productId: '11111111-1111-1111-1111-111111111111', quantity: 1 }], shippingCents: 0 },
        { sellerId: 'bbbbbbbb-0000-0000-0000-000000000002', items: [{ productId: '22222222-2222-2222-2222-222222222222', quantity: 1 }], shippingCents: 0 },
      ],
      delivery: {
        fullName: 'Maria Rossi', address: 'Via Verdi 10', city: 'Piacenza',
        zip: '29121', phone: '3331234567',
      },
      pickupInStore: false,
      deliverySlot: FASCE_DI_DOMANI[0],
      useCredit: false,
    }),
  }) as never;
}

async function esegui(chiaveDelCheckout?: string) {
  const { POST } = await import('@/app/api/orders/cod/route');
  return (POST as unknown as (req: never) => Promise<Response>)(richiesta(chiaveDelCheckout));
}

beforeEach(() => {
  rpcCalls.length = 0;
  inseriti.length = 0;
  cancellati.length = 0;
  campanelle.length = 0;
  postaInviata.length = 0;
  acquistiContati.length = 0;
  chiamateRiserva = 0;
  riservaFallisceAllaChiamata = 0;
  vi.resetModules();
});

describe('ordine in contanti da due negozi', () => {
  it('crea i due ordini quando la merce c e', async () => {
    const res = await esegui();
    expect(res.status).toBe(200);
    expect(inseriti.length).toBe(2);
    expect(cancellati.length).toBe(0);
  });

  it('scrive il compenso del fattorino su ogni ordine', async () => {
    await esegui();
    // Prima questa colonna non veniva popolata da nessuna parte, e al momento
    // del pagamento si ricadeva sul prezzo di spedizione: zero sopra soglia.
    for (const ordine of inseriti) {
      expect(ordine.rider_fee_cents).toBe(250);
    }
  });

  it('se la merce del secondo negozio finisce, annulla anche l ordine del primo', async () => {
    riservaFallisceAllaChiamata = 2;   // la seconda riserva fallisce

    const res = await esegui();
    expect(res.status).toBe(409);

    // L'ordine del primo negozio era stato creato: deve essere stato cancellato.
    expect(inseriti.length).toBe(1);
    expect(cancellati.some((c) => c.tabella === 'orders' && c.valore === 'ord-1')).toBe(true);
    // Onda 3, R03-009 — gli articoli se ne vanno con l'ordine (order_items.order_id ON DELETE CASCADE),
    // nella stessa istruzione: cancellarli prima, a parte, lasciava un ordine vuoto se l'ordine non si cancellava.
    expect(cancellati.some((c) => c.tabella === 'order_items' && c.valore === 'ord-1')).toBe(false);

    // E la merce del primo deve essere tornata disponibile.
    expect(rpcCalls.some((c) => c.name === 'restore_stock')).toBe(true);
  });

  it('se la merce manca subito, non crea nessun ordine', async () => {
    riservaFallisceAllaChiamata = 1;
    const res = await esegui();
    expect(res.status).toBe(409);
    expect(inseriti.length).toBe(0);
  });

  /**
   * #159 — Gli avvisi partivano dentro il ciclo, un negozio per volta. Se il
   * secondo falliva, l'annullamento cancellava gli ordini ma non poteva
   * richiamare indietro le email gia' uscite ne' le campanelle gia' scritte:
   * il negozio A si metteva a preparare pane e fiori per un ordine che non
   * esiste, e il cliente aveva in casella «Ordine ricevuto» dopo aver letto
   * «Alcuni articoli non sono piu' disponibili».
   */
  it('quando il secondo negozio fallisce, nessuno riceve avvisi del primo', async () => {
    riservaFallisceAllaChiamata = 2;
    const res = await esegui();
    expect(res.status).toBe(409);

    expect(campanelle.length, 'campanelle di un ordine annullato').toBe(0);
    expect(postaInviata.length, 'email di un ordine annullato').toBe(0);
  });

  /**
   * #208 — L'acquisto veniva contato solo se il cliente tornava sulla pagina
   * ordini. Chi chiudeva la scheda dopo aver pagato aveva un ordine nel
   * database e nessun acquisto nella misura: il fatturato misurato era più
   * basso del vero di una quantità che nessuno conosce.
   */
  it('conta un acquisto per ogni ordine creato, col negozio vero', async () => {
    await esegui();
    expect(acquistiContati.length).toBe(2);
    expect(acquistiContati.map((a) => a.sellerId)).toEqual([
      'aaaaaaaa-0000-0000-0000-000000000001',
      'bbbbbbbb-0000-0000-0000-000000000002',
    ]);
    expect(acquistiContati.every((a) => a.paymentMethod === 'cod')).toBe(true);
  });

  /**
   * 30/8/2026 (R163) — I DUE CAPI DEL FUNNEL DELLA CASSA.
   *
   * `checkout_started` parte una volta per carrello dal browser;
   * `order_placed` parte una volta per ORDINE dal server, e qui gli ordini sono
   * due. Finche' i due passi non portavano la stessa chiave, la conversione
   * «arriva alla cassa → paga» poteva superare il 100% e non si poteva
   * ricomporre a posteriori.
   */
  it('i due acquisti portano la chiave del checkout arrivata dal browser', async () => {
    const CHIAVE = '7f3c1a90-2b6e-4a11-9a0f-1c2d3e4f5a6b';
    await esegui(CHIAVE);
    expect(acquistiContati.length).toBe(2);
    for (const a of acquistiContati) {
      expect(
        a.checkoutId,
        'l acquisto porta un identificativo che il browser non ha mai visto: il funnel resta spezzato',
      ).toBe(CHIAVE);
    }
  });

  it('senza chiave dal browser si ripiega su quella del tentativo, come prima', async () => {
    await esegui();
    expect(acquistiContati.length).toBe(2);
    expect(new Set(acquistiContati.map((a) => a.checkoutId)).size).toBe(1);
    expect(String(acquistiContati[0].checkoutId)).toMatch(/^cod-/);
  });

  it('un ordine annullato non finisce nei conti', async () => {
    riservaFallisceAllaChiamata = 2;
    await esegui();
    expect(acquistiContati.length).toBe(0);
  });

  it('quando va tutto bene gli avvisi partono, uno per negozio', async () => {
    const res = await esegui();
    expect(res.status).toBe(200);

    // 22/8/2026 — LE EMAIL NON SI ASPETTANO PIU' PRIMA DI RISPONDERE.
    // Chi ordina vedeva la schermata ferma finche' non era partita tutta la
    // posta: con due negozi una decina di viaggi verso il servizio di posta,
    // dopo che l'ordine c'era gia'. Adesso partono per conto loro, quindi qui
    // si lascia girare un momento prima di contarle.
    await new Promise((r) => setTimeout(r, 0));

    // Due ordini: due campanelle al venditore + due al cliente. (R31-018: i negozi finti non hanno la
    // posizione, quindi partono anche gli avvisi «distanza non misurata» agli amministratori, 'system'.)
    expect(campanelle.filter((c) => c.category === 'order').length).toBe(4);
    expect(campanelle.filter((c) => c.category !== 'order').every((c) => /distanza non misurata/.test(String(c.title)))).toBe(true);
    // Due email al venditore + due di conferma al cliente.
    expect(postaInviata.length).toBe(4);
    // E i link puntano agli ordini veri, non a pagine cancellate.
    for (const c of campanelle) {
      expect(String(c.link)).toMatch(/ord-[12]/);
    }
  });
});
