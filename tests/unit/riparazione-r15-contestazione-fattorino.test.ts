import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fintoDatabase, TIMEOUT, type FintoDatabase, type Riga } from './aiuti/finto-database-dei-pagamenti';
import { reverseRiderTransfer } from '@/lib/stripe/payout';

/**
 * R15-004 — NELLE CONTESTAZIONI CARTA I CONTI DEL FATTORINO NON AVEVANO PROVE.
 *
 * Tre controlli tengono il compenso del fattorino al riparo da un doppio storno
 * quando la banca contesta un pagamento, e nessuna prova li guardava: togliendone
 * uno, tutta la suite restava verde.
 *
 *   ① `fattorinoGiaStornato` in `lib/stripe/webhook/dispute.ts` (apertura): su una
 *     contestazione di una PARTE del pagamento lo storno al fattorino lascia il
 *     bonifico 'TRANSFERRED', e la chiave anti-doppione dello storno porta il
 *     totale già stornato. Al secondo passaggio dello stesso avviso la chiave è
 *     nuova e Stripe farebbe un secondo storno: lo ferma solo questo controllo.
 *     E i passaggi sono due quasi sempre: Stripe manda `charge.dispute.created` e
 *     `charge.dispute.funds_withdrawn`, e tutti e due arrivano allo stesso gestore.
 *   ② la chiave di `reverseRiderTransfer` in `lib/stripe/payout.ts`: stesso stato,
 *     stessa chiave. Se lo storno è fatto su Stripe ma non scritto sull'ordine (un
 *     timeout, una risposta persa), il passaggio dopo riceve da Stripe lo stesso
 *     storno invece di farne un secondo. E porta il totale, non l'importo: un
 *     secondo recupero dello stesso importo è un recupero vero, non un doppione.
 *   ③ alla contestazione vinta (dispute.ts) dal contatore del fattorino si toglie
 *     solo quello che la contestazione gli aveva stornato. Lasciato com'è, un
 *     rimborso dopo non gli riprende più niente e la perdita resta a MyCity;
 *     azzerato, gli si restituisce anche quello che aveva reso prima. E la
 *     vittoria ripetuta non lo rimette in coda una seconda volta.
 *
 * La rotta vera, i gestori veri, gli storni veri (`reverseOrderTransfer`,
 * `reverseRiderTransfer`), con un database finto che applica i filtri e sa far
 * cadere una scrittura, e uno Stripe finto fedele dove conta: la stessa chiave
 * restituisce lo stesso storno, e un bonifico non si storna oltre il suo importo.
 */

process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';

/** Quando è nata la contestazione, e quando nascono gli storni fatti adesso (secondi). */
const NATA_LA_CONTESTAZIONE = 1_700_000_000;
const ADESSO = 1_800_000_000;

type Storno = { id: string; transferId: string; amount: number; chiave: string | null; created: number; metadata: Record<string, string> };
const stato: {
  db: FintoDatabase;
  evento: { id: string; type: string; data: { object: Record<string, unknown> } };
  /** Importo di ogni bonifico su Stripe: oltre, Stripe rifiuta lo storno. */
  bonifici: Record<string, number>;
  storni: Storno[];
  /** Bonifici su cui la prossima risposta di Stripe a uno storno si perde per strada, a storno fatto. */
  rispostaPersa: Set<string>;
} = {
  db: fintoDatabase(),
  evento: { id: 'evt_x', type: 'noop', data: { object: {} } },
  bonifici: {},
  storni: [],
  rispostaPersa: new Set(),
};

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => ({
    webhooks: { constructEvent: () => stato.evento },
    transfers: {
      createReversal: async (
        transferId: string,
        params: { amount: number; metadata?: Record<string, string> },
        opzioni?: { idempotencyKey?: string },
      ) => {
        const chiave = opzioni?.idempotencyKey ?? null;
        // Stripe vero: la stessa chiave restituisce lo STESSO storno (con parametri diversi, un errore).
        let storno = chiave ? stato.storni.find((s) => s.chiave === chiave) : undefined;
        if (storno && storno.amount !== params.amount) {
          throw new Error('Keys for idempotent requests can only be used with the same parameters they were first used with.');
        }
        if (!storno) {
          // Stripe vero: un bonifico non si storna oltre quello che ne resta.
          const giaStornato = stato.storni.filter((s) => s.transferId === transferId).reduce((t, s) => t + s.amount, 0);
          if (giaStornato + params.amount > (stato.bonifici[transferId] ?? 0)) {
            throw new Error(`Stripe: lo storno di ${params.amount} supera quanto resta del bonifico ${transferId}`);
          }
          storno = {
            id: `trr_${stato.storni.length + 1}`, transferId, amount: params.amount, chiave,
            created: ADESSO, metadata: params.metadata ?? {},
          };
          stato.storni.push(storno);
        }
        if (stato.rispostaPersa.delete(transferId)) throw new Error('socket hang up');
        return { id: storno.id, amount: storno.amount, created: storno.created, metadata: storno.metadata };
      },
      listReversals: async (transferId: string) => ({
        data: stato.storni.filter((s) => s.transferId === transferId).map((s) => ({ ...s })),
        has_more: false,
      }),
      list: async () => ({ data: [], has_more: false }),
    },
  }),
  isStripeConfigured: () => true,
  computeOrderSplit: () => ({ subtotalCents: 0, applicationFeeCents: 0, sellerPayoutCents: 0 }),
}));

import { POST } from '@/app/api/stripe/webhook/route';

async function consegna(id: string, type: string, oggetto: Record<string, unknown>): Promise<number> {
  stato.evento = { id, type, data: { object: oggetto } };
  const risposta = await POST(
    new Request('http://localhost/api/stripe/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=ok' },
      body: '{}',
    }) as never,
  );
  return risposta.status;
}

/** Carrello da 30 € consegnato: al negozio 24 € già versati, al fattorino 3 €. */
function ordinePagato(extra: Riga = {}): Riga {
  return {
    id: 'o1',
    seller_id: 's1',
    user_id: 'u1',
    total_price: 30,
    gross_total_cents: 3000,
    refunded_amount_cents: 0,
    wallet_applied_cents: 0,
    payment_method: 'card',
    payment_status: 'PAID',
    delivery_status: 'DELIVERED',
    payout_status: 'TRANSFERRED',
    dispute_status: null,
    stripe_payment_intent: 'pi_1',
    stripe_charge_id: 'ch_1',
    stripe_transfer_group: 'order_o1',
    stripe_transfer_id: 'tr_1',
    stripe_reversal_id: null,
    stripe_refund_id: null,
    seller_payout_cents: 2400,
    seller_payout_reversed_cents: 0,
    dispute_seller_reversed_cents: 0,
    payout_tentativo: 0,
    rider_id: 'r1',
    rider_transfer_id: 'tr_rider',
    rider_payout_status: 'TRANSFERRED',
    rider_payout_reversed_cents: 0,
    dispute_rider_reversed_cents: 0,
    rider_payout_tentativo: 0,
    rider_fee_cents: 300,
    shipping_cost: 3,
    ...extra,
  };
}

const CONTESTAZIONE = { id: 'dp_1', payment_intent: 'pi_1', charge: 'ch_1', created: NATA_LA_CONTESTAZIONE };
/** La banca contesta metà del carrello: 15 € su 30. */
const META = { ...CONTESTAZIONE, amount: 1500, status: 'needs_response' };
/** La banca contesta tutto il carrello. */
const PIENA = { ...CONTESTAZIONE, amount: 3000, status: 'needs_response' };

const ordine = () => stato.db.tabelle.orders!.find((r) => r.id === 'o1')!;
const alFattorino = () => stato.storni.filter((s) => s.transferId === 'tr_rider').map((s) => s.amount);
const alNegozio = () => stato.storni.filter((s) => s.transferId === 'tr_1').map((s) => s.amount);
const avvisi = (titolo: string) => stato.db.tabelle.notifications!.filter((n) => n.title === titolo);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-01T10:00:00.000Z'));
  stato.storni = [];
  stato.rispostaPersa = new Set();
  stato.bonifici = { tr_1: 2400, tr_rider: 300 };
  stato.db = fintoDatabase({
    orders: [ordinePagato()],
    profiles: [{ id: 'admin1', role: 'admin' }],
    notifications: [],
    stripe_event_log: [],
  });
  stato.db.predefiniti.stripe_event_log = { processed: false, processed_at: null };
  stato.db.unici.stripe_event_log = [['event_id']];
});

afterEach(() => {
  vi.useRealTimers();
});

describe('① apertura ripetuta: al fattorino la sua fetta si storna una volta sola', () => {
  it('IL CASO DELLA VOCE — metà di un carrello da 30 €: l avviso agli amministratori cade, la rotta risponde 500, Stripe ripete: al fattorino 1,50 € tolti una volta', async () => {
    stato.db.guastoLettura = (tabella) => (tabella === 'profiles' ? TIMEOUT : null);
    expect(await consegna('evt_aperta', 'charge.dispute.created', META), 'l avviso caduto deve far riprovare Stripe').toBeGreaterThanOrEqual(500);
    expect(alFattorino()).toEqual([150]);

    stato.db.guastoLettura = () => null;
    expect(await consegna('evt_aperta', 'charge.dispute.created', META)).toBe(200);

    expect(alFattorino(), 'secondo storno al fattorino: la chiave porta il totale già stornato e al secondo passaggio è nuova').toEqual([150]);
    expect(alNegozio()).toEqual([1200]);
    expect(ordine()).toMatchObject({
      dispute_status: 'OPEN',
      rider_payout_status: 'TRANSFERRED', rider_payout_reversed_cents: 150, dispute_rider_reversed_cents: 150,
    });
  });

  it('charge.dispute.created e poi charge.dispute.funds_withdrawn della stessa contestazione: un solo storno al fattorino', async () => {
    expect(await consegna('evt_aperta', 'charge.dispute.created', META)).toBe(200);
    expect(await consegna('evt_prelievo', 'charge.dispute.funds_withdrawn', META)).toBe(200);

    expect(alFattorino(), 'il prelievo dei fondi ha stornato il fattorino una seconda volta').toEqual([150]);
    expect(alNegozio()).toEqual([1200]);
    expect(ordine()).toMatchObject({ rider_payout_reversed_cents: 150, dispute_rider_reversed_cents: 150 });
    expect(avvisi('Chargeback aperto')).toHaveLength(1);
  });
});

describe('② la chiave anti-doppione dello storno al fattorino (reverseRiderTransfer)', () => {
  it('storno fatto su Stripe e scrittura sull ordine in timeout, poi l avviso ripassa: Stripe restituisce lo stesso storno, non ne fa un secondo', async () => {
    let cadute = 0;
    stato.db.guasto = (s) => {
      const valori = s.valori as Riga | null;
      const eIlContatoreDelFattorino = s.tabella === 'orders' && !!valori && 'rider_payout_reversed_cents' in valori && 'rider_payout_status' in valori;
      if (eIlContatoreDelFattorino && cadute === 0) {
        cadute += 1;
        return TIMEOUT;
      }
      return null;
    };
    await consegna('evt_aperta', 'charge.dispute.created', META);
    expect(cadute).toBe(1);
    expect(alFattorino()).toEqual([150]);
    expect(ordine().rider_payout_reversed_cents, 'per il database il fattorino non ha ancora reso niente').toBe(0);

    expect(await consegna('evt_prelievo', 'charge.dispute.funds_withdrawn', META)).toBe(200);

    expect(alFattorino(), 'storno rifatto con una chiave diversa').toEqual([150]);
    expect(ordine()).toMatchObject({ rider_payout_reversed_cents: 150, dispute_rider_reversed_cents: 150 });
  });

  it('la risposta di Stripe allo storno del fattorino si perde per strada, poi l avviso ripassa: uno storno solo, e registrato', async () => {
    stato.rispostaPersa.add('tr_rider');
    await consegna('evt_aperta', 'charge.dispute.created', META);
    expect(alFattorino()).toEqual([150]);
    expect(ordine().rider_payout_reversed_cents).toBe(0);

    expect(await consegna('evt_prelievo', 'charge.dispute.funds_withdrawn', META)).toBe(200);

    expect(alFattorino(), 'storno rifatto con una chiave diversa').toEqual([150]);
    expect(ordine()).toMatchObject({ rider_payout_reversed_cents: 150, dispute_rider_reversed_cents: 150 });
  });

  it('la chiave porta il totale, non l importo: dopo un recupero di 1,50 €, la contestazione di metà ne riprende altri 1,50 davvero', async () => {
    await reverseRiderTransfer({ ...ordine() } as unknown as Parameters<typeof reverseRiderTransfer>[0], 150);
    expect(alFattorino()).toEqual([150]);

    expect(await consegna('evt_aperta', 'charge.dispute.created', META)).toBe(200);

    expect(alFattorino(), 'stessa chiave del primo recupero: Stripe ha restituito quello, e il secondo non è avvenuto').toEqual([150, 150]);
    expect(ordine()).toMatchObject({ rider_payout_status: 'REVERSED', rider_payout_reversed_cents: 300, dispute_rider_reversed_cents: 150 });
  });
});

describe('③ vittoria: al fattorino torna solo quello che la contestazione gli ha tolto, una volta', () => {
  it('contestazione piena aperta e vinta (la vittoria arriva due volte): 3 € stornati, rimesso in coda una volta, contatore a zero', async () => {
    expect(await consegna('evt_aperta', 'charge.dispute.created', PIENA)).toBe(200);
    expect(alFattorino()).toEqual([300]);
    expect(ordine()).toMatchObject({ rider_payout_status: 'REVERSED', rider_payout_reversed_cents: 300, dispute_rider_reversed_cents: 300 });

    expect(await consegna('evt_vinta', 'charge.dispute.closed', { ...PIENA, status: 'won' })).toBe(200);
    expect(await consegna('evt_vinta_2', 'charge.dispute.closed', { ...PIENA, status: 'won' })).toBe(200);

    expect(ordine(), 'contatore lasciato a 3 €: un rimborso dopo non riprenderebbe più niente al fattorino').toMatchObject({
      dispute_status: 'WON',
      rider_payout_status: 'HELD', rider_transfer_id: null,
      rider_payout_reversed_cents: 0, dispute_rider_reversed_cents: 0,
    });
    expect(ordine().rider_payout_tentativo, 'la vittoria ripetuta lo ha rimesso in coda due volte').toBe(1);
    expect(alFattorino()).toEqual([300]);
  });

  it('1 € già ripreso prima, fuori da questa contestazione: vinta, il contatore torna a 1 €, non a zero', async () => {
    stato.bonifici.tr_rider = 400;
    stato.storni.push({
      id: 'trr_prima', transferId: 'tr_rider', amount: 100, chiave: 'reversal_rider_o1_tot_100',
      created: NATA_LA_CONTESTAZIONE - 86_400, metadata: { order_id: 'o1', kind: 'rider_fee' },
    });
    stato.db.tabelle.orders = [ordinePagato({ rider_fee_cents: 400, shipping_cost: 4, rider_payout_reversed_cents: 100 })];

    expect(await consegna('evt_aperta', 'charge.dispute.created', PIENA)).toBe(200);
    expect(await consegna('evt_prelievo', 'charge.dispute.funds_withdrawn', PIENA)).toBe(200);
    expect(alFattorino(), 'la contestazione riprende solo quello che resta del compenso').toEqual([100, 300]);
    expect(ordine()).toMatchObject({ rider_payout_status: 'REVERSED', rider_payout_reversed_cents: 400, dispute_rider_reversed_cents: 300 });

    expect(await consegna('evt_vinta', 'charge.dispute.closed', { ...PIENA, status: 'won' })).toBe(200);

    expect(ordine(), 'il contatore scende solo di quanto ha tolto la contestazione (4 € − 3 € = 1 €): a zero gli si restituisce anche l euro già reso, fermo a 4 € un rimborso dopo non gli riprende niente').toMatchObject({
      rider_payout_status: 'HELD', rider_payout_reversed_cents: 100, dispute_rider_reversed_cents: 0, rider_payout_tentativo: 1,
    });
  });
});

describe('④ persa dopo il recupero: al fattorino niente storni in più', () => {
  it('contestazione di metà aperta (due avvisi) e persa (due volte): 1,50 € tolti una volta', async () => {
    expect(await consegna('evt_aperta', 'charge.dispute.created', META)).toBe(200);
    expect(await consegna('evt_prelievo', 'charge.dispute.funds_withdrawn', META)).toBe(200);
    expect(await consegna('evt_persa', 'charge.dispute.closed', { ...META, status: 'lost' })).toBe(200);
    expect(await consegna('evt_persa_2', 'charge.dispute.closed', { ...META, status: 'lost' })).toBe(200);

    expect(alFattorino()).toEqual([150]);
    expect(ordine()).toMatchObject({ dispute_status: 'LOST', rider_payout_reversed_cents: 150, dispute_rider_reversed_cents: 150 });
  });

  it('contestazione piena aperta e persa due volte: 3 € tolti una volta, il fattorino resta stornato', async () => {
    expect(await consegna('evt_aperta', 'charge.dispute.created', PIENA)).toBe(200);
    expect(await consegna('evt_persa', 'charge.dispute.closed', { ...PIENA, status: 'lost' })).toBe(200);
    expect(await consegna('evt_persa_2', 'charge.dispute.closed', { ...PIENA, status: 'lost' })).toBe(200);

    expect(alFattorino()).toEqual([300]);
    expect(ordine()).toMatchObject({ dispute_status: 'LOST', rider_payout_status: 'REVERSED', rider_payout_reversed_cents: 300 });
  });
});
