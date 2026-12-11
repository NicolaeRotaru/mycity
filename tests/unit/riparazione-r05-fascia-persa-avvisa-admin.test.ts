import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fintoDatabase, type FintoDatabase } from './aiuti/finto-database-dei-pagamenti';

/**
 * R05-009 — LA FASCIA PERSA CON L'ORDINE GIÀ NATO LO DICE AGLI AMMINISTRATORI.
 *
 * Il carrello scaduto con ordini già nati non rimborsa e manda agli amministratori «Carrello scaduto
 * con ordini gia creati». La fascia persa con ordini già nati non rimborsava (giusto) ma scriveva
 * solo nel registro: un ordine nato su una fascia che il negozio non può più servire, e nessuno che
 * lo guardasse.
 *
 * Il caso: sabato Maria sceglie «Oggi · 13:00–16:30», paga; il primo passaggio del webhook crea
 * l'ordine e muore prima di chiudere il carrello; Stripe riconsegna alle 13:05, a forno chiuso.
 * Adesso: nessun rimborso (come prima), il gestore prosegue (come prima), e gli amministratori
 * ricevono un avviso, una volta sola. Se l'avviso non parte, la risposta resta quella di prima.
 * Controprove: senza ordini nati parte il rimborso e non questo avviso; con la fascia ancora buona
 * (webhook vero, database e Stripe finti) nessun avviso sulla fascia.
 */

const { ORARI_PQ } = vi.hoisted(() => {
  const giorno = [['09:00', '13:00'], ['16:30', '19:30']];
  return {
    ORARI_PQ: { mon: giorno, tue: giorno, wed: giorno, thu: [['09:00', '13:00']], fri: giorno, sat: giorno, sun: [] },
  };
});

const stato = vi.hoisted(() => ({
  db: null as unknown as FintoDatabase,
  rimborsi: [] as Array<{ payment_intent: string; chiave: string | undefined }>,
  avvisi: [] as Array<{ titolo: string; corpo: string; link: string; opzioni: unknown }>,
  avvisoRotto: null as null | 'rifiuta' | 'lancia',
  ordini: [] as Array<Record<string, unknown>>,
  fascia: null as string | null,
}));

const logger = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() }));
const dopoLaRisposta = vi.hoisted(() => [] as Array<() => Promise<void>>);

vi.mock('next/server', () => ({
  after: (fn: () => Promise<void>) => { dopoLaRisposta.push(fn); },
  NextResponse: { json: (b: unknown, i?: ResponseInit) => new Response(JSON.stringify(b), i) },
}));
vi.mock('@/lib/logger', () => ({ logger }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/email/templates', async (originale) => ({
  ...(await originale<Record<string, unknown>>()),
  orderConfirmedBuyerTemplate: () => ({ subject: 's', html: 'h', text: 't' }),
}));
vi.mock('@/lib/analytics/server', () => ({ analyticsConsentita: async () => false, contaAcquisto: async () => {} }));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => ({
    paymentIntents: { retrieve: async () => ({ latest_charge: 'ch_1' }) },
    refunds: {
      create: async (p: { payment_intent: string }, o?: { idempotencyKey?: string }) => {
        stato.rimborsi.push({ payment_intent: p.payment_intent, chiave: o?.idempotencyKey });
        return { id: `re_${stato.rimborsi.length}` };
      },
    },
  }),
  computeOrderSplit: () => ({ applicationFeeCents: 150, sellerPayoutCents: 1350 }),
}));
vi.mock('@/lib/stripe/webhook/comune', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  notifyAdmins: vi.fn((titolo: string, corpo: string, link: string, opzioni?: unknown) => {
    stato.avvisi.push({ titolo, corpo, link, opzioni });
    if (stato.avvisoRotto === 'lancia') throw new Error('notifications: statement timeout');
    if (stato.avvisoRotto === 'rifiuta') return Promise.reject(new Error('amministratori non letti'));
    return Promise.resolve('scritto');
  }),
}));

/** Il webhook vero (ultimo caso) legge il database da qui: una query finta che risponde per tabella. */
function query(tabella: string) {
  const s = { op: 'select', colonne: '' };
  const carrello = () => ({
    id: 'pc_1', buyer_id: 'buyer-1', status: 'PENDING', total_cents: 1800, stripe_session_id: 'cs_1', coupon_code: null,
    pickup_in_store: false, expires_at: null,
    delivery: { full_name: 'Maria Rossi', phone: '333', address: 'Via Verdi 10', city: 'Piacenza', zip: '29121', notes: null, lat: null, lng: null, slot: stato.fascia },
    groups: [{
      sellerId: 'pane-quotidiano', storeName: 'Pane Quotidiano', totalCents: 1800, shippingCents: 0, deliveryFeeCents: 300,
      riderFeeCents: 300, couponPortionCents: 0, pickupPortionCents: 0, subtotalCents: 1500,
      items: [{ productId: 'p1', name: 'Pane', quantity: 1, unitAmountCents: 1500 }],
    }],
  });
  const risposta = () => {
    if (tabella === 'profiles') {
      return { data: /store_hours/.test(s.colonne) ? { store_name: 'Pane Quotidiano', store_hours: ORARI_PQ } : null, error: null };
    }
    if (tabella === 'pending_checkouts') return { data: s.op === 'update' ? [carrello()] : carrello(), error: null };
    if (tabella === 'orders') return { data: s.op === 'insert' ? { id: `o${stato.ordini.length}` } : [], error: null };
    return { data: null, error: null };
  };
  const c: Record<string, unknown> = {};
  for (const m of ['eq', 'neq', 'in', 'is', 'gt', 'lt', 'gte', 'lte', 'order', 'limit', 'filter', 'not', 'or', 'match']) c[m] = () => c;
  c.select = (colonne?: string) => { if (s.op === 'select') s.colonne = String(colonne ?? ''); return c; };
  c.insert = (riga: Record<string, unknown>) => { s.op = 'insert'; if (tabella === 'orders') stato.ordini.push(riga); return c; };
  c.update = () => { s.op = 'update'; return c; };
  c.upsert = () => { s.op = 'upsert'; return c; };
  c.delete = () => { s.op = 'delete'; return c; };
  c.single = async () => risposta();
  c.maybeSingle = async () => risposta();
  c.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(risposta()).then(ok, ko);
  return c;
}

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => query(tabella),
    rpc: async () => ({ data: null, error: null }),
    auth: { admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id}@negozio.test` } } }) } },
  }),
}));

import { rimborsaLaFasciaPersa } from '@/lib/stripe/webhook/fascia-al-pagamento';
import { handleCheckoutCompleted } from '@/lib/stripe/webhook/ordini';

const TITOLO = 'Fascia persa dopo il pagamento, con ordini già creati';
const sessione = { id: 'cs_maria', payment_intent: 'pi_maria', amount_total: 2400, customer_email: null, customer_details: null } as never;
const ordineDiUnAltraSessione = { id: 'ordine-altro', stripe_session_id: 'cs_altro', seller_id: 'negozio-x', status: 'NEW' };
const ordineDiMaria = { id: 'ordine-maria', stripe_session_id: 'cs_maria', seller_id: 'pane-quotidiano', status: 'NEW' };

function database(ordini: Array<Record<string, unknown>>) {
  stato.db = fintoDatabase({
    orders: ordini,
    pending_checkouts: [{
      id: 'pc_maria', buyer_id: 'maria', status: 'PENDING', total_cents: 2400, coupon_code: null, delivery: {},
      groups: [{ sellerId: 'pane-quotidiano', items: [{ productId: 'pane-1', quantity: 2 }] }],
    }],
    notifications: [],
  });
}

const persa = () =>
  rimborsaLaFasciaPersa(stato.db.client as never, sessione, 'pc_maria', 'Il negozio è chiuso alle 13:05.',
    { buyerId: 'maria', fascia: 'Oggi · 13:00–16:30' });

/** Quello che il gestore ha fatto oltre all'avviso: deve restare uguale con o senza avviso. */
function nienteRimborsatoNienteChiuso() {
  expect(stato.rimborsi, 'Maria rimborsata mentre il forno prepara il suo ordine').toEqual([]);
  expect(stato.db.tabelle.pending_checkouts![0].status, 'il carrello si chiude con un ordine in corso').toBe('PENDING');
  expect(stato.db.rpc.map((r) => r.nome), 'merce o codice rimessi mentre sono nell ordine').toEqual([]);
  expect(stato.db.tabelle.notifications, 'campanella «ti abbiamo rimborsato» a Maria').toEqual([]);
}

beforeEach(() => {
  stato.rimborsi = [];
  stato.avvisi = [];
  stato.avvisoRotto = null;
  stato.ordini = [];
  logger.error.mockClear();
  dopoLaRisposta.length = 0;
});

describe('R05-009 — fascia persa con l ordine già nato: gli amministratori lo sanno', () => {
  it('nessun rimborso, il gestore prosegue, e parte un avviso agli amministratori (una volta per carrello)', async () => {
    database([ordineDiUnAltraSessione, ordineDiMaria]);
    await expect(persa(), 'false = non rimborsato, il gestore va avanti').resolves.toBe(false);
    nienteRimborsatoNienteChiuso();
    expect(stato.avvisi.map((a) => a.titolo), 'ordine nato su una fascia persa e nessun amministratore lo sa').toEqual([TITOLO]);
    const [avviso] = stato.avvisi;
    expect(avviso.corpo).toContain('pc_maria');
    expect(avviso.corpo).toContain('Il negozio è chiuso alle 13:05.');
    expect(avviso.corpo, 'conta solo gli ordini di questa sessione').toContain('già 1 ordine/i');
    expect(avviso.corpo, 'gli ordini sono nati prima, da un altro passaggio').toContain('creati da un passaggio precedente del webhook');
    expect(avviso.corpo, 'il pagamento è venuto prima della fascia persa, non dopo').not.toMatch(/pagato quando/);
    expect(avviso.link).toBe('/admin/orders');
    expect(avviso.opzioni, 'una riconsegna lo ripeterebbe').toEqual({ unaVoltaPer: 'fascia-persa-ordini-nati:pc_maria' });
  });

  for (const modo of ['rifiuta', 'lancia'] as const) {
    it(`l avviso che ${modo === 'rifiuta' ? 'rifiuta la promessa' : 'lancia subito'}: la risposta resta false e niente cambia`, async () => {
      database([ordineDiMaria]);
      stato.avvisoRotto = modo;
      await expect(persa(), 'un avviso caduto fa ritentare Stripe o cambia la risposta').resolves.toBe(false);
      expect(stato.avvisi.map((a) => a.titolo), 'l avviso non è stato neanche provato').toEqual([TITOLO]);
      nienteRimborsatoNienteChiuso();
      expect(logger.error, 'un avviso che non parte resta nel registro').toHaveBeenCalledWith(
        expect.stringContaining('avviso agli amministratori non partito'),
        expect.objectContaining({ pendingCheckoutId: 'pc_maria' }),
      );
    });
  }

  it('controprova: nessun ordine di questa sessione (solo di un altra): rimborso, e non l avviso degli ordini già nati', async () => {
    database([ordineDiUnAltraSessione]);
    await expect(persa()).resolves.toBe(true);
    expect(stato.rimborsi).toEqual([{ payment_intent: 'pi_maria', chiave: 'refund_fascia_pc_maria' }]);
    expect(stato.avvisi.map((a) => a.titolo)).not.toContain(TITOLO);
    expect(stato.avvisi.map((a) => a.titolo)).toEqual(['⚠️ Pagamento rimborsato: fascia non più possibile']);
  });
});

describe('R05-009 — fascia ancora buona (webhook vero): nessun avviso sulla fascia', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => vi.useRealTimers());

  it('lunedì «Oggi · 13:00–16:30» scelto alle 12:00 e pagato alle 12:05: l ordine nasce, nessun rimborso, nessun avviso', async () => {
    stato.fascia = 'Oggi · 13:00–16:30';
    vi.setSystemTime(new Date('2026-11-02T11:05:00.000Z'));
    await handleCheckoutCompleted({
      id: 'cs_1', payment_status: 'paid', client_reference_id: 'pc_1', amount_total: 1800, payment_intent: 'pi_1',
      created: Math.floor(new Date('2026-11-02T11:00:00.000Z').getTime() / 1000),
      customer_details: { email: 'cliente@test.it', name: 'Maria Rossi' }, metadata: {},
    } as never);
    for (const lavoro of dopoLaRisposta) await lavoro();
    expect(stato.ordini.map((o) => o.delivery_slot), 'la fascia non è stata guardata: la prova girerebbe a vuoto').toEqual(['Oggi · 13:00–16:30']);
    expect(stato.rimborsi).toEqual([]);
    expect(stato.avvisi.map((a) => a.titolo).filter((t) => /fascia/i.test(t)), 'avviso sulla fascia con la fascia buona').toEqual([]);
  });
});
