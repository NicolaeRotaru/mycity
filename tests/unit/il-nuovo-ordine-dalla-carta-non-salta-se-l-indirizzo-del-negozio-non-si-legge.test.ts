import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * 2/12/2026 (ondata 2) — Sulla strada della carta l'email «Nuovo ordine» al negozio leggeva
 * l'indirizzo con `auth.admin.getUserById`, che non lancia: quando la lettura va storta risponde
 * `{ data: { user: null }, error }`. Il codice guardava solo `user.email` e usciva con un `return`:
 * niente email, niente coda, niente avviso. Qui passa il webhook vero (`handleCheckoutCompleted`)
 * con la vera `sendEmail` e solo Resend e il database finti.
 *
 * Casi scelti da Nicola (2/12 17:15): lettura dell'indirizzo che dà errore → l'email al negozio è
 * in coda e c'è l'avviso agli amministratori; con la posta spenta l'avviso non dice «avvisa tu».
 */

const campanelle = vi.hoisted(() => [] as Array<{ id?: string; user_id: string; title: string; body: string }>);
const coda = vi.hoisted(() => [] as Array<{ user_id: string; template: string; metadata: { subject?: string; html?: string } }>);
const dopoLaRisposta = vi.hoisted(() => [] as Array<() => Promise<void>>);
const alServizioDiPosta = vi.hoisted(() => [] as Array<{ to?: unknown; subject?: string }>);
const lettura = vi.hoisted(() => ({ guasta: false, lancia: false }));

vi.mock('next/server', () => ({
  after: (fn: () => Promise<void>) => { dopoLaRisposta.push(fn); },
  NextResponse: { json: (b: unknown, i?: ResponseInit) => new Response(JSON.stringify(b), i) },
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('resend', () => ({
  Resend: class {
    emails = {
      send: async (p: { to?: unknown; subject?: string }) => {
        alServizioDiPosta.push(p);
        return { data: { id: 'msg-1' }, error: null };
      },
    };
  },
}));
vi.mock('@/lib/analytics/server', () => ({ analyticsConsentita: async () => false, contaAcquisto: async () => {} }));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => ({ paymentIntents: { retrieve: async () => ({ latest_charge: 'ch_1' }) } }),
  computeOrderSplit: () => ({ applicationFeeCents: 100, sellerPayoutCents: 900 }),
}));

const NEGOZIO = 'pane-quotidiano';
const PENDING = () => ({
  id: 'pc_1', buyer_id: 'buyer-1', status: 'PENDING', total_cents: 1800, stripe_session_id: 'cs_1', coupon_code: null,
  pickup_in_store: false,
  delivery: { full_name: 'Maria Rossi', phone: '333', address: 'Via Verdi 10', city: 'Piacenza', zip: '29121', notes: null, lat: null, lng: null, slot: null },
  groups: [{
    sellerId: 'pane-quotidiano', storeName: 'Pane Quotidiano', totalCents: 1800, shippingCents: 0, deliveryFeeCents: 300,
    riderFeeCents: 300, couponPortionCents: 0, pickupPortionCents: 0,
    items: [{ productId: 'p1', quantity: 1, unitAmountCents: 1500 }],
  }],
});

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => tabella === 'profiles' ? ({
      select: () => ({
        eq: (colonna: string) => ({
          maybeSingle: async () => ({ data: {}, error: null }),
          then: (r: (v: unknown) => unknown) => r({ data: colonna === 'role' ? [{ id: 'admin-1' }] : [], error: null }),
        }),
      }),
    }) : tabella === 'notifications' ? ({
      insert: (righe: Array<{ id?: string; user_id: string; title: string; body: string }> | { id?: string; user_id: string; title: string; body: string }) => {
        const elenco = Array.isArray(righe) ? righe : [righe];
        const doppia = elenco.some((r) => r.id && campanelle.some((c) => c.id === r.id));
        if (!doppia) campanelle.push(...elenco);
        const esito = { error: doppia ? { code: '23505', message: 'duplicate key' } : null };
        return { select: () => ({ single: async () => ({ data: null, ...esito }) }), then: (r: (v: unknown) => unknown) => r(esito) };
      },
    }) : tabella === 'email_queue' ? ({
      insert: async (riga: (typeof coda)[number]) => { coda.push(riga); return { error: null }; },
    }) : ({
      select: () => ({
        eq: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
          single: async () => ({ data: PENDING(), error: null }),
          maybeSingle: async () => ({ data: PENDING(), error: null }),
          then: undefined,
        }),
      }),
      insert: () => ({
        select: () => ({ single: async () => ({ data: { id: 'ordine-carta-1' }, error: null }) }),
        then: (r: (v: { error: null }) => unknown) => r({ error: null }),
      }),
      update: () => ({ eq: async () => ({ error: null }) }),
      delete: () => ({ eq: async () => ({ error: null }) }),
    }),
    auth: {
      admin: {
        getUserById: async (id: string) => {
          if (id === NEGOZIO && lettura.lancia) throw new Error('fetch failed');
          // Come la vera: non lancia, risponde con l'utente vuoto e l'errore.
          if (id === NEGOZIO && lettura.guasta) return { data: { user: null }, error: Object.assign(new Error('Database error loading user'), { status: 500 }) };
          return { data: { user: { email: `${id}@negozio.test` } }, error: null };
        },
      },
    },
  }),
}));

const sessione = (conEmailDellAccount: boolean) => ({
  id: 'cs_1', payment_status: 'paid', client_reference_id: 'pc_1', amount_total: 1800, payment_intent: 'pi_1',
  customer_details: { email: 'cliente@test.it', name: 'Maria Rossi' }, metadata: {},
  ...(conEmailDellAccount ? { customer_email: 'cliente@test.it' } : {}),
}) as never;

const agliAmministratori = () => campanelle.filter((c) => c.user_id === 'admin-1');

beforeEach(() => {
  campanelle.length = 0;
  coda.length = 0;
  dopoLaRisposta.length = 0;
  alServizioDiPosta.length = 0;
  lettura.guasta = false;
  lettura.lancia = false;
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-02T10:00:00.000Z'));
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://mycity.example');
  vi.stubEnv('UNSUBSCRIBE_SECRET', 'un-segreto-lungo-abbastanza');
  vi.stubEnv('RESEND_API_KEY', 're_prova');
  vi.stubEnv('RESEND_FROM', 'ordini@mycity.example');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function paga(conEmailDellAccount = false) {
  const { handleCheckoutCompleted } = await import('@/lib/stripe/webhook/ordini');
  await handleCheckoutCompleted(sessione(conEmailDellAccount));
  for (const lavoro of dopoLaRisposta) await lavoro();
}

describe('carta: l indirizzo del negozio che non si legge non fa saltare il «Nuovo ordine»', () => {
  it('lettura con errore: l email al negozio entra in coda e gli amministratori lo sanno', async () => {
    lettura.guasta = true;
    await paga();
    const alNegozio = coda.filter((r) => r.user_id === NEGOZIO);
    expect(alNegozio, 'l email «Nuovo ordine» saltava in silenzio: nessuna coda').toHaveLength(1);
    expect(alNegozio[0].template).toBe('posta_rimandata');
    expect(alNegozio[0].metadata.subject).toBeTruthy();
    expect(alNegozio[0].metadata.html).toContain('ordine');
    const avvisi = agliAmministratori().filter((c) => /indirizzo/i.test(c.title));
    expect(avvisi, 'nessun avviso agli amministratori').toHaveLength(1);
    expect(avvisi[0].body).toContain('#ordine-c');
    expect(avvisi[0].body).toContain('Database error loading user');
    expect(avvisi[0].body).toMatch(/in coda/);
    expect(avvisi[0].body).not.toMatch(/avvisa tu/i);
  });

  it('lettura che lancia: lo stesso, in coda e con l avviso', async () => {
    lettura.lancia = true;
    await paga();
    expect(coda.filter((r) => r.user_id === NEGOZIO)).toHaveLength(1);
    expect(agliAmministratori().filter((c) => /indirizzo/i.test(c.title))).toHaveLength(1);
  });

  it('lettura riuscita: l email parte e nessun avviso falso', async () => {
    await paga();
    expect(alServizioDiPosta.some((p) => p.to === `${NEGOZIO}@negozio.test`)).toBe(true);
    expect(coda).toHaveLength(0);
    expect(agliAmministratori()).toHaveLength(0);
  });
});

describe('carta: con la posta spenta l avviso non chiede di avvisare a mano quello che è in coda', () => {
  it('le due email sono in coda: la campanella dice in coda ed entro 3 giorni, non «avvisa tu»', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('RESEND_API_KEY', '');
    await paga(true);
    expect(coda.map((r) => r.user_id).sort(), 'le due email di servizio vanno in coda').toEqual(['buyer-1', NEGOZIO]);
    const spenta = agliAmministratori().filter((c) => /spenta/i.test(c.title));
    expect(spenta).toHaveLength(1);
    expect(spenta[0].body).toContain('RESEND_API_KEY');
    expect(spenta[0].body).not.toMatch(/avvisa tu/i);
    expect(spenta[0].body).toMatch(/in coda/);
    expect(spenta[0].body).toMatch(/3 giorni/);
  });

  // 3/12/2026 (collaudo dell'ondata 2) — La conferma al cliente partiva per prima, non poteva andare in
  // coda (indirizzo diverso dall'account) e si prendeva l'unica campanella dell'ordine
  // (`posta-spenta:<ordine>`) con «Avvisa tu il negozio e il cliente». Il «Nuovo ordine» al negozio
  // intanto era in coda, ma la sua campanella aveva la stessa chiave e non suonava più: gli
  // amministratori avrebbero avvisato a mano un negozio che riceveva l'email lo stesso.
  it('se la conferma al cliente non può andare in coda: il negozio è in coda e nessuno chiede di avvisarlo a mano', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('RESEND_API_KEY', '');
    await paga(false);
    expect(coda.map((r) => r.user_id), 'il «Nuovo ordine» va in coda, la conferma no').toEqual([NEGOZIO]);
    const spenta = agliAmministratori().filter((c) => /spenta/i.test(c.title));
    for (const c of spenta) expect(c.body, 'si chiedeva di avvisare a mano il negozio, la cui email è in coda').not.toMatch(/avvisa tu il negozio/i);
    const { idDellAvvisoAgliAmministratori } = await import('@/lib/stripe/webhook/comune');
    const dellOrdine = campanelle.find((c) => c.id === idDellAvvisoAgliAmministratori('posta-spenta:ordine-carta-1', 'admin-1'));
    expect(dellOrdine, 'la campanella dell ordine manca').toBeDefined();
    expect(dellOrdine!.body).toContain('avviso al negozio');
    expect(dellOrdine!.body).toMatch(/in coda/);
    expect(dellOrdine!.body).toMatch(/3 giorni/);
    expect(dellOrdine!.body).not.toMatch(/avvisa tu/i);
    const aMano = spenta.filter((c) => /avvisa tu/i.test(c.body));
    expect(aMano, 'la conferma al cliente, che non è in coda, va ancora avvisata a mano').toHaveLength(1);
    expect(aMano[0].body).toContain('conferma al cliente');
    expect(aMano[0].body).toContain('#ordine-c');
  });
});

describe('l avviso della posta rifiutata distingue in coda da persa', () => {
  it('esito con inCoda: niente «avvisa tu»; senza: resta', async () => {
    const { avvisaSeLaPostaNonParte } = await import('@/lib/stripe/webhook/posta-non-partita');
    await avvisaSeLaPostaNonParte('email «Nuovo ordine» al negozio', { orderId: 'ordine-in-coda' }, { ok: false, error: 'quota superata', inCoda: true });
    await avvisaSeLaPostaNonParte('email «Nuovo ordine» al negozio', { orderId: 'ordine-perso' }, { ok: false, error: 'quota superata' });
    const [inCoda, persa] = agliAmministratori();
    expect(inCoda.body).toMatch(/in coda/);
    expect(inCoda.body).not.toMatch(/avvisa tu/i);
    expect(persa.body).toMatch(/Avvisa tu il destinatario/);
  });
});
