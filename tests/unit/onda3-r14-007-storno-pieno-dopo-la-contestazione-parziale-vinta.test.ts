import { describe, it, expect, vi, beforeEach } from 'vitest';
import { creaLibro, ordineConCarta, type Libro } from './aiuti/riparazione-r17-libro-dei-rimborsi-finto';

/**
 * Onda 3, R14-007 — Dopo una contestazione parziale vinta, uno storno pieno successivo non viene
 * rifiutato da Stripe.
 *
 * Ordine con la carta da 30 €, al forno 27 € col bonifico tr_1. Una contestazione parziale all'apertura
 * storna al forno 9 € da tr_1; vinta, i 9 € tornano al forno con un bonifico nuovo (tr_restituzione) e
 * sul sito lo stornato torna a zero. Poi il reso pieno: il sito vede 27 € da riprendere e li chiedeva
 * tutti a tr_1, a cui su Stripe ne restano 18. Stripe rifiutava, l'ordine finiva REVERSAL_FAILED con
 * «Storno al venditore non riuscito», da sistemare a mano: i 27 € restavano al forno.
 */

type Bonifico = { id: string; amount: number; amount_reversed: number; destination: string; transfer_group: string; metadata: Record<string, string> };
type Storno = { id: string; transfer: string; amount: number; metadata: Record<string, string>; chiave: string };
const stato: {
  libro: Libro;
  bonifici: Bonifico[];
  storni: Storno[];
  avvisi: string[];
  contoChiuso: boolean;
  /** Il prossimo storno lo fa Stripe, ma la risposta si perde (il tetto dei 10 secondi, un 5xx). */
  rispostaPersa: boolean;
  /** Stripe non sa elencare gli storni di un bonifico (come certi client vecchi). */
  senzaElencoDegliStorni: boolean;
} = { libro: creaLibro({}), bonifici: [], storni: [], avvisi: [], contoChiuso: false, rispostaPersa: false, senzaElencoDegliStorni: false };

/** Il rifiuto di Stripe sulla cifra, com'è davvero: richiesta non valida sul parametro `amount`. */
function rifiutoDellImporto(chiesti: number, resta: number): Error {
  return Object.assign(new Error(`The amount you requested to reverse (${chiesti}) is greater than the amount remaining on this transfer (${resta}).`), {
    type: 'StripeInvalidRequestError', rawType: 'invalid_request_error', param: 'amount', statusCode: 400,
  });
}

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.libro.client }));
vi.mock('@/lib/stripe/webhook/comune', async (originale) => ({
  ...(await originale<typeof import('@/lib/stripe/webhook/comune')>()),
  notifyAdmins: vi.fn(async (titolo: string) => {
    stato.avvisi.push(titolo);
    return 'mandato';
  }),
}));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({
    refunds: {
      create: async (p: { amount: number }) => ({ id: 're_1', amount: p.amount, status: 'succeeded', metadata: {} }),
      list: async () => ({ data: [], has_more: false }),
    },
    transfers: {
      retrieve: async (id: string) => ({ ...stato.bonifici.find((b) => b.id === id)! }),
      list: async (q: { transfer_group: string }) => ({ data: stato.bonifici.filter((b) => b.transfer_group === q.transfer_group).map((b) => ({ ...b })) }),
      createReversal: async (id: string, p: { amount: number; metadata?: Record<string, string> }, o: { idempotencyKey: string }) => {
        if (stato.contoChiuso) throw new Error('This account cannot receive reversals');
        // Stessa chiave entro 24 ore: lo storno di prima, senza rifarlo.
        const gia = stato.storni.find((x) => x.chiave === o.idempotencyKey);
        if (gia) return { id: gia.id, amount: gia.amount };
        const b = stato.bonifici.find((x) => x.id === id)!;
        if (p.amount > b.amount - b.amount_reversed) throw rifiutoDellImporto(p.amount, b.amount - b.amount_reversed);
        b.amount_reversed += p.amount;
        const nuovo = { id: `trr_${stato.storni.length + 1}`, transfer: id, amount: p.amount, metadata: { ...(p.metadata ?? {}) }, chiave: o.idempotencyKey };
        stato.storni.push(nuovo);
        if (stato.rispostaPersa) {
          stato.rispostaPersa = false;
          throw new Error('Request timed out (connection reset)');
        }
        return { id: nuovo.id, amount: nuovo.amount };
      },
      get listReversals() {
        if (stato.senzaElencoDegliStorni) return undefined;
        return async (id: string) => ({ data: stato.storni.filter((x) => x.transfer === id).map((x) => ({ id: x.id, amount: x.amount, metadata: { ...x.metadata } })) });
      },
    },
  }),
}));

import { refundOrder, reverseOrderTransfer } from '@/lib/stripe/payout';

const ordine = () => stato.libro.db.tabelle.orders!.find((r) => r.id === 'o1')!;
const ripresoAlForno = () => stato.storni.reduce((t, s) => t + s.amount, 0);

beforeEach(() => {
  stato.storni = [];
  stato.avvisi = [];
  stato.contoChiuso = false;
  stato.rispostaPersa = false;
  stato.senzaElencoDegliStorni = false;
  stato.bonifici = [
    // Il bonifico di partenza: 9 € stornati all'apertura della contestazione, mai «restituiti» su questo.
    { id: 'tr_1', amount: 2700, amount_reversed: 900, destination: 'acct_forno', transfer_group: 'order_o1', metadata: { order_id: 'o1', tentativo: '0' } },
    // La restituzione della contestazione vinta: un bonifico nuovo al forno.
    { id: 'tr_restituzione', amount: 900, amount_reversed: 0, destination: 'acct_forno', transfer_group: 'order_o1', metadata: { order_id: 'o1', kind: 'dispute_won_restore', dispute_id: 'dp_1' } },
    // Il compenso del fattorino, stesso gruppo: non è del negozio.
    { id: 'tr_rider', amount: 300, amount_reversed: 0, destination: 'acct_rider', transfer_group: 'order_o1', metadata: { order_id: 'o1', kind: 'rider_fee' } },
  ];
  stato.libro = creaLibro({
    orders: [ordineConCarta({ total_price: 30, gross_total_cents: 3000, seller_payout_cents: 2700, seller_payout_reversed_cents: 0, stripe_transfer_id: 'tr_1', payout_tentativo: 1 })],
    profiles: [{ id: 'admin1', role: 'admin' }],
    notifications: [],
  });
});

describe('onda 3 · R14-007 — lo storno pieno dopo una contestazione parziale vinta', () => {
  it('IL CASO CHE ROMPEVA — reso pieno: 18 € da tr_1 e 9 € dalla restituzione, ordine REVERSED, nessun avviso', async () => {
    await refundOrder({ orderId: 'o1', amountCents: 3000, reason: 'reso', idempotencyKey: 'return_r1' });

    expect(ripresoAlForno(), 'Stripe rifiuta lo storno e i 27 € restano al forno').toBe(2700);
    expect(stato.storni.map((x) => ({ transfer: x.transfer, amount: x.amount }))).toEqual([{ transfer: 'tr_1', amount: 1800 }, { transfer: 'tr_restituzione', amount: 900 }]);
    expect(ordine().payout_status).toBe('REVERSED');
    expect(ordine().seller_payout_reversed_cents).toBe(2700);
    expect(stato.avvisi).toEqual([]);
  });

  it('il compenso del fattorino dello stesso gruppo non si tocca, e se non basta si storna quello che c è e si avvisa', async () => {
    stato.bonifici[1].amount_reversed = 900; // la restituzione è già stata ripresa
    const esito = await reverseOrderTransfer(ordine() as never, 2700);
    expect(esito.reversedCents).toBe(1800);
    expect(stato.storni.map((s) => s.transfer)).toEqual(['tr_1']);
    expect(ordine().seller_payout_reversed_cents).toBe(1800);
    expect(ordine().payout_status, 'non è stato ripreso tutto').toBe('TRANSFERRED');
    expect(stato.avvisi).toContain('⚠️ Quota del negozio da recuperare a mano');
  });

  it('controprova: un rifiuto di Stripe che non dipende dall importo si rilancia com era', async () => {
    stato.bonifici[0].amount_reversed = 0; // tr_1 ha i 27 €: il rifiuto è per un altro motivo
    stato.contoChiuso = true;
    await expect(reverseOrderTransfer(ordine() as never, 2700)).rejects.toThrow();
    expect(ordine().payout_status).toBe('TRANSFERRED');
  });
});

describe('onda 3 · R14-007 (collaudo) — lo storno eseguito su Stripe con la risposta persa non si rifà', () => {
  it('IL CASO DEL COLLAUDO (a) — contestazione vinta, quota di 15 €: Stripe la storna da tr_1, la risposta si perde → 15 € e basta, registrati', async () => {
    stato.rispostaPersa = true;
    const esito = await reverseOrderTransfer(ordine() as never, 1500);

    expect(ripresoAlForno(), `al negozio si toglie due volte: ${JSON.stringify(stato.storni.map((x) => [x.transfer, x.amount]))}`).toBe(1500);
    expect(esito.reversedCents).toBe(1500);
    expect(ordine().seller_payout_reversed_cents, 'lo storno avvenuto non è registrato').toBe(1500);
    expect(ordine().payout_status).toBe('TRANSFERRED');
  });

  it('IL CASO DEL COLLAUDO (b) — un solo bonifico da 27 €, quota di 18 € con la risposta persa → 18 €, registrati', async () => {
    stato.bonifici = [{ id: 'tr_1', amount: 2700, amount_reversed: 0, destination: 'acct_forno', transfer_group: 'order_o1', metadata: { order_id: 'o1', tentativo: '0' } }];
    stato.rispostaPersa = true;
    const esito = await reverseOrderTransfer(ordine() as never, 1800);

    expect(ripresoAlForno(), `al negozio si toglie due volte: ${JSON.stringify(stato.storni.map((x) => [x.transfer, x.amount]))}`).toBe(1800);
    expect(esito.reversedCents).toBe(1800);
    expect(ordine().seller_payout_reversed_cents).toBe(1800);
    expect(ordine().payout_status).toBe('TRANSFERRED');
  });

  it('senza l elenco degli storni: la risposta persa non fa dividere (non è un rifiuto per l importo), l errore risale e niente si rifà', async () => {
    stato.senzaElencoDegliStorni = true;
    stato.rispostaPersa = true;
    await expect(reverseOrderTransfer(ordine() as never, 1500)).rejects.toThrow(/timed out/);
    expect(ripresoAlForno()).toBe(1500);
    // Il ritentativo (entro 24 ore, stessa chiave perché il totale sul sito non è cambiato) ritrova lo stesso storno.
    const ripreso = await reverseOrderTransfer(ordine() as never, 1500);
    expect(ripreso.reversedCents).toBe(1500);
    expect(ripresoAlForno(), 'il ritentativo ha stornato una seconda volta').toBe(1500);
    expect(ordine().seller_payout_reversed_cents).toBe(1500);
  });

  it('un pezzo della divisione con la risposta persa si ritrova fra gli storni del suo bonifico: niente doppioni', async () => {
    // Reso pieno: 27 € chiesti a tr_1, che ne ha 18 → rifiuto per l'importo (niente storno); poi il pezzo
    // da 18 € su tr_1 lo fa Stripe ma la risposta si perde; il pezzo da 9 € sulla restituzione va.
    stato.rispostaPersa = true;

    const esito = await reverseOrderTransfer(ordine() as never, 2700);

    expect(stato.storni.map((x) => [x.transfer, x.amount])).toEqual([['tr_1', 1800], ['tr_restituzione', 900]]);
    expect(esito.reversedCents).toBe(2700);
    expect(ordine().payout_status).toBe('REVERSED');
    expect(stato.avvisi).toEqual([]);
  });
});
