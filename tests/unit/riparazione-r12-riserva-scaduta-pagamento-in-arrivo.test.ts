import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fintoDatabase, type FintoDatabase, type Riga } from './aiuti/finto-database-dei-pagamenti';

/**
 * R12-003 — LA RISERVA SCADE MENTRE IL PAGAMENTO ARRIVA: L'ULTIMO PEZZO NON SI VENDE DUE VOLTE.
 *
 * Martedì 9/12, l'ultima torta da 20 € di Pane Quotidiano. Il cliente paga con la carta alle 17:59:58
 * (ora di Roma), la riserva scade alle 18:00:00. Il webhook del pagamento legge il carrello PENDING e
 * va a chiedere la carta a Stripe; intanto parte il giro dei carrelli scaduti, non trova ordini (non
 * sono ancora nati), scade il carrello e rimette la torta a scaffale. Il webhook torna e crea l'ordine
 * pagato lo stesso, poi COMPLETED copre EXPIRED: un ordine pagato E la torta di nuovo in vendita.
 *
 * Il gestore del pagamento e il giro sono quelli veri, sullo stesso finto database (che applica
 * davvero `eq`, `in`, `is`, `lt`). Stripe è finto: il giro parte mentre il webhook è dentro Stripe
 * (o mentre sta scrivendo l'ordine, o fra la lettura del giro e la sua scrittura). L'orologio è finto.
 *
 * La torta è una sola: pezzi negli ordini + pezzi a scaffale devono fare 1, sempre.
 */

const stato = vi.hoisted(() => ({
  db: null as unknown as FintoDatabase,
  rimborsi: [] as string[],
  /** Cosa succede mentre il webhook aspetta la carta da Stripe. */
  mentreStripeRisponde: null as null | (() => Promise<unknown>),
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/analytics/server', () => ({ contaAcquisto: vi.fn(async () => {}), analyticsConsentita: vi.fn(async () => false) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/api/dopo-la-risposta', () => ({ dopoLaRisposta: () => {} }));
vi.mock('@/lib/api/middleware', () => ({ withCronAuth: (h: (r: unknown) => unknown) => (r: unknown) => h(r) }));
vi.mock('@/lib/cron/fermo-dei-lavori', () => ({ chiamataDelCalendarioFerma: () => false, rispostaDelFermo: () => null }));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => ({
    paymentIntents: {
      retrieve: async () => {
        const intanto = stato.mentreStripeRisponde;
        stato.mentreStripeRisponde = null;
        if (intanto) await intanto();
        return { latest_charge: { id: 'ch_torta', amount: 2000, amount_refunded: 0, refunded: false, disputed: false } };
      },
    },
    refunds: {
      create: async (_p: unknown, o: { idempotencyKey: string }) => {
        stato.rimborsi.push(o.idempotencyKey);
        return { id: `re_${o.idempotencyKey}` };
      },
    },
  }),
  isStripeConfigured: () => true,
  computeOrderSplit: () => ({ subtotalCents: 2000, applicationFeeCents: 200, sellerPayoutCents: 1800 }),
}));

import { handleCheckoutCompleted } from '@/lib/stripe/webhook/ordini';
import { POST } from '@/app/api/cron/expire-checkouts/route';

/** 18:00 di Roma del 9/12/2026: la riserva della torta e la pagina di Stripe scadono qui. */
const SCADENZA = '2026-12-09T17:00:00.000Z';
const alle = (iso: string) => vi.setSystemTime(new Date(iso));

const sessione = {
  id: 'cs_torta', client_reference_id: 'pc_torta', payment_status: 'paid', status: 'complete',
  created: Date.parse('2026-12-09T15:00:00.000Z') / 1000, amount_total: 2000, payment_intent: 'pi_torta',
  customer_email: 'cliente@example.com', customer_details: { email: 'cliente@example.com', name: 'Maria' }, metadata: {},
} as never;

async function giroDeiCarrelliScaduti(): Promise<Record<string, unknown>> {
  const risposta = await (POST as unknown as (r: Request) => Promise<Response>)(
    new Request('http://x/api/cron/expire-checkouts', { method: 'POST' }),
  );
  return (await risposta.json()) as Record<string, unknown>;
}

const carrello = () => stato.db.tabelle.pending_checkouts![0];
const pezziNegliOrdini = () =>
  (stato.db.tabelle.order_items ?? []).filter((r) => r.product_id === 'torta').reduce((s, r) => s + Number(r.quantity ?? 0), 0);
const pezziAScaffale = () => Number(stato.db.tabelle.products!.find((p) => p.id === 'torta')!.stock);
const avvisiDelGiro = () => (stato.db.tabelle.notifications ?? []).filter((n) => n.title === 'Carrello scaduto con ordini gia creati');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  alle('2026-12-09T16:59:58.000Z');
  stato.rimborsi = [];
  stato.mentreStripeRisponde = null;
  stato.db = fintoDatabase({
    pending_checkouts: [{
      id: 'pc_torta', buyer_id: 'cliente1', status: 'PENDING', coupon_code: null, pickup_in_store: true, total_cents: 2000,
      stripe_session_id: 'cs_torta', expires_at: SCADENZA, processed_at: null,
      delivery: { full_name: 'Maria', address: 'Via Roma 1', city: 'Piacenza', zip: '29121', phone: '333', notes: null, lat: null, lng: null, slot: null },
      groups: [{
        sellerId: 'pane-quotidiano', storeName: 'Pane Quotidiano', subtotalCents: 2000, shippingCents: 0, deliveryFeeCents: 0,
        couponPortionCents: 0, pickupPortionCents: 0, totalCents: 2000,
        items: [{ productId: 'torta', variantId: null, quantity: 1, name: 'Torta', unitAmountCents: 2000 }],
      }],
    }],
    // L'ultima torta: la riserva del carrello l'ha già tolta dallo scaffale.
    products: [{ id: 'torta', stock: 0 }],
    orders: [],
    order_items: [],
    profiles: [{ id: 'admin1', role: 'admin' }, { id: 'pane-quotidiano', role: 'seller', store_hours: null }],
    notifications: [],
    operational_alert_log: [],
  });
  stato.db.unici.orders = [['stripe_session_id', 'seller_id']];
  stato.db.unici.notifications = [['id']];
  // `restore_stock` rimette davvero i pezzi sullo scaffale.
  stato.db.rispostaRpc = (nome, argomenti) => {
    if (nome === 'restore_stock') {
      for (const it of (argomenti.p_items ?? []) as Array<{ product_id: string; qty: number }>) {
        const p = stato.db.tabelle.products!.find((r) => r.id === it.product_id);
        if (p) p.stock = Number(p.stock) + it.qty;
      }
    }
    return { data: null, error: null };
  };
  Object.assign(stato.db.client, {
    auth: { admin: { getUserById: async () => ({ data: { user: { email: 'negozio@example.com' } } }) } },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('R12-003 — il giro dei carrelli scaduti e il pagamento che arriva all ultimo secondo', () => {
  it('IL CASO CHE ROMPEVA — il giro passa mentre il webhook è dentro Stripe: la torta non finisce in un ordine E a scaffale', async () => {
    stato.mentreStripeRisponde = async () => {
      alle('2026-12-09T17:00:01.000Z');
      await giroDeiCarrelliScaduti();
    };

    await handleCheckoutCompleted(sessione);

    expect(pezziNegliOrdini() + pezziAScaffale(), 'una torta sola, venduta due volte: un ordine pagato e la torta di nuovo in vendita').toBe(1);
    // Il giro è arrivato prima: la torta è tornata in vendita, quindi l'ordine non nasce e il cliente è rimborsato.
    expect(stato.db.tabelle.orders, 'l ordine è nato su una riserva già rimessa a scaffale').toHaveLength(0);
    expect(pezziAScaffale()).toBe(1);
    expect(stato.rimborsi).toEqual(['refund_scaduto_pc_torta']);
    expect(carrello().status, 'COMPLETED ha coperto EXPIRED: carrello e scorta sembrano normali').toBe('EXPIRED');
  });

  it('IL CASO CHE ROMPEVA — il giro passa mentre l ordine pagato sta nascendo: la torta resta al cliente che l ha pagata', async () => {
    alle('2026-12-09T17:00:00.500Z');
    // Il giro parte proprio mentre il webhook scrive l'ordine.
    const daccapo = stato.db.client.from;
    let giroFatto = false;
    stato.db.client.from = (tabella: string) => {
      const q = daccapo(tabella) as unknown as { insert: (v: unknown) => PromiseLike<unknown> & Record<string, unknown> };
      if (tabella !== 'orders' || giroFatto) return q as never;
      const inserisci = q.insert.bind(q);
      q.insert = (v: unknown) => {
        const scrittura = inserisci(v);
        const poi = scrittura.then.bind(scrittura);
        scrittura.then = ((ok: never, ko: never) => {
          giroFatto = true;
          alle('2026-12-09T17:00:01.000Z');
          return giroDeiCarrelliScaduti().then(() => poi(ok, ko));
        }) as never;
        return scrittura;
      };
      return q as never;
    };

    await handleCheckoutCompleted(sessione);

    expect(giroFatto, 'la prova non ha fatto passare il giro').toBe(true);
    expect(pezziNegliOrdini() + pezziAScaffale(), 'una torta sola, venduta due volte').toBe(1);
    expect(stato.db.tabelle.orders).toHaveLength(1);
    expect(pezziAScaffale(), 'il giro ha rimesso in vendita la torta di un ordine pagato').toBe(0);
    expect(stato.db.rpc.map((c) => c.nome)).not.toContain('restore_stock');
    expect(carrello().status).toBe('COMPLETED');
    expect(stato.rimborsi).toEqual([]);
  });

  it('IL CASO CHE ROMPEVA — il giro legge il carrello libero, il pagamento lo prende, poi il giro scrive: la scrittura non scade un carrello preso', async () => {
    alle('2026-12-09T17:00:01.000Z');
    // Il giro ha già letto il carrello (PENDING, scaduto, processed_at vuoto) e il suo filtro in memoria ha detto sì:
    // sta per scrivere EXPIRED. Proprio lì parte il webhook, PRENDE il carrello, rilegge PENDING e si ferma sull'ordine.
    // Solo dopo scrive il giro: a fermarlo resta la condizione dentro la sua scrittura. Poi l'ordine nasce.
    let lasciaNascereLOrdine!: () => void;
    const ordineInAttesa = new Promise<void>((r) => { lasciaNascereLOrdine = r; });
    let avvisaChEPreso!: () => void;
    const preso = new Promise<void>((r) => { avvisaChEPreso = r; });
    let pagamento: Promise<void> | null = null;
    let presoQuandoIlGiroHaLetto: unknown = 'mai';
    let presoQuandoIlGiroScrive: unknown = 'mai';
    const daccapo = stato.db.client.from;
    stato.db.client.from = (tabella: string) => {
      const q = daccapo(tabella) as unknown as {
        insert: (v: unknown) => PromiseLike<unknown> & Record<string, unknown>;
        update: (v: Riga) => PromiseLike<unknown> & Record<string, unknown>;
      };
      if (tabella === 'pending_checkouts') {
        const aggiorna = q.update.bind(q);
        q.update = (v: Riga) => {
          const scrittura = aggiorna(v);
          if (v.status !== 'EXPIRED' || pagamento) return scrittura;
          const poi = scrittura.then.bind(scrittura);
          scrittura.then = ((ok: never, ko: never) => {
            presoQuandoIlGiroHaLetto = carrello().processed_at;
            pagamento = handleCheckoutCompleted(sessione);
            return Promise.race([preso, pagamento]).then(() => {
              presoQuandoIlGiroScrive = carrello().processed_at;
              return poi(ok, ko);
            });
          }) as never;
          return scrittura;
        };
      }
      if (tabella === 'orders') {
        const inserisci = q.insert.bind(q);
        q.insert = (v: unknown) => {
          const scrittura = inserisci(v);
          const poi = scrittura.then.bind(scrittura);
          scrittura.then = ((ok: never, ko: never) => {
            avvisaChEPreso();
            return ordineInAttesa.then(() => poi(ok, ko));
          }) as never;
          return scrittura;
        };
      }
      return q as never;
    };

    const esito = await giroDeiCarrelliScaduti();
    lasciaNascereLOrdine();
    await pagamento;

    expect(pagamento, 'la prova non ha fatto passare il pagamento fra la lettura e la scrittura del giro').not.toBeNull();
    expect(presoQuandoIlGiroHaLetto, 'il giro doveva leggere il carrello ancora libero').toBeNull();
    expect(presoQuandoIlGiroScrive, 'il giro doveva scrivere a carrello già preso').toEqual(expect.any(String));
    expect(pezziNegliOrdini() + pezziAScaffale(), 'una torta sola, venduta due volte: un ordine pagato e la torta di nuovo in vendita').toBe(1);
    expect(stato.db.tabelle.orders).toHaveLength(1);
    expect(pezziAScaffale(), 'il giro ha rimesso a scaffale un carrello preso dal pagamento').toBe(0);
    expect(stato.db.rpc.map((c) => c.nome)).not.toContain('restore_stock');
    expect(esito.expired).toBe(0);
    expect(carrello().status).toBe('COMPLETED');
    expect(stato.rimborsi).toEqual([]);
  });

  it('un carrello preso dal pagamento da pochi secondi: il giro non lo scade e non avvisa nessuno', async () => {
    Object.assign(carrello(), { processed_at: '2026-12-09T16:59:59.000Z' });
    alle('2026-12-09T17:00:01.000Z');

    const esito = await giroDeiCarrelliScaduti();

    expect(carrello().status).toBe('PENDING');
    expect(pezziAScaffale()).toBe(0);
    expect(esito.expired).toBe(0);
    expect(avvisiDelGiro()).toHaveLength(0);
  });

  it('un carrello preso dal pagamento e rimasto a metà da più di dieci minuti: merce ferma e avviso agli amministratori', async () => {
    Object.assign(carrello(), { expires_at: '2026-12-09T15:00:00.000Z', processed_at: '2026-12-09T15:10:00.000Z' });
    alle('2026-12-09T17:00:01.000Z');

    const esito = await giroDeiCarrelliScaduti();

    expect(carrello().status, 'pagato e senza ordine: rimetterlo in vendita lo fa vendere due volte alla riconsegna').toBe('PENDING');
    expect(pezziAScaffale()).toBe(0);
    expect(esito.saltati).toBe(1);
    expect(avvisiDelGiro().map((n: Riga) => n.user_id)).toEqual(['admin1']);
  });

  it('controprova: un carrello scaduto che nessun pagamento ha preso torna a scaffale come sempre', async () => {
    alle('2026-12-09T17:00:01.000Z');

    const esito = await giroDeiCarrelliScaduti();

    expect(carrello().status).toBe('EXPIRED');
    expect(pezziAScaffale()).toBe(1);
    expect(esito.expired).toBe(1);
  });

  it('controprova: il pagamento in tempo, senza giro di mezzo, fa nascere l ordine e chiude il carrello', async () => {
    await handleCheckoutCompleted(sessione);

    expect(stato.db.tabelle.orders).toHaveLength(1);
    expect(pezziNegliOrdini()).toBe(1);
    expect(pezziAScaffale()).toBe(0);
    expect(carrello().status).toBe('COMPLETED');
    expect(stato.rimborsi).toEqual([]);
  });
});
