import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { creaLibro, ordineConCarta, type Libro } from './aiuti/riparazione-r17-libro-dei-rimborsi-finto';

/**
 * Onda 3, R14-009 — Lo storno del bonifico partito su un ordine rimborsato per intero non parte con due
 * importi diversi sotto la stessa chiave, e non manda falsi avvisi agli amministratori.
 *
 * Il caso (R17-025): il giro versa 27 € al forno mentre un rimborso pieno chiude l'ordine (REFUNDED);
 * il giro trova REFUNDED e storna il bonifico. La cifra la passava il giro («quello che ho versato»),
 * mentre l'altra strada che storna lo stesso bonifico (`refundOrder`) la chiede a Stripe («quello che
 * resta»), con la stessa chiave. Due chiamate, due importi, una chiave: Stripe rifiuta la seconda
 * («Keys for idempotent requests can only be used with the same parameters»), e l'ordine finiva
 * REVERSAL_FAILED con «⚠️ Bonifico partito su un ordine rimborsato per intero … storno non riuscito»
 * su un bonifico già ripreso tutto.
 *
 * Stripe finto: un bonifico ha importo e già stornato; una chiave già usata con un altro importo è un
 * errore, uno storno oltre il resto è un errore, la risposta di uno storno si può perdere.
 */

type Bonifico = { id: string; amount: number; amount_reversed: number };
const stato: {
  libro: Libro;
  bonifici: Bonifico[];
  chiavi: Map<string, { amount: number; id: string }>;
  durante: null | (() => Promise<void>);
  rispostaPersa: boolean;
  /** Stripe rifiuta ogni storno (il conto del negozio non li accetta): niente si muove. */
  rifiuta: boolean;
  avvisi: string[];
} = { libro: creaLibro({}), bonifici: [], chiavi: new Map(), durante: null, rispostaPersa: false, rifiuta: false, avvisi: [] };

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
    transfers: {
      list: async () => ({ data: [] }),
      create: async (p: { amount: number }) => {
        const durante = stato.durante;
        stato.durante = null;
        if (durante) await durante();
        const nuovo = { id: `tr_${stato.bonifici.length + 1}`, amount: p.amount, amount_reversed: 0 };
        stato.bonifici.push(nuovo);
        return { id: nuovo.id, amount: nuovo.amount };
      },
      retrieve: async (id: string) => ({ ...stato.bonifici.find((b) => b.id === id)! }),
      createReversal: async (id: string, p: { amount: number }, o: { idempotencyKey: string }) => {
        if (stato.rifiuta) throw new Error('This account cannot receive reversals');
        const gia = stato.chiavi.get(o.idempotencyKey);
        if (gia && gia.amount !== p.amount) throw new Error('Keys for idempotent requests can only be used with the same parameters they were first used with');
        if (gia) return { id: gia.id };
        const b = stato.bonifici.find((x) => x.id === id)!;
        if (p.amount > b.amount - b.amount_reversed) throw new Error('Amount exceeds the unreversed amount of the transfer');
        b.amount_reversed += p.amount;
        const storno = { id: `trr_${stato.chiavi.size + 1}`, amount: p.amount };
        stato.chiavi.set(o.idempotencyKey, storno);
        if (stato.rispostaPersa) {
          stato.rispostaPersa = false;
          throw new Error('socket hang up');
        }
        return { id: storno.id };
      },
    },
  }),
}));

import { releaseOrderPayout } from '@/lib/stripe/payout';

const ordine = () => stato.libro.db.tabelle.orders!.find((r) => r.id === 'o1')!;
/** Il rimborso pieno chiude il bonifico al negozio mentre il giro lo sta versando (come scrive `refundOrder`). */
const rimborsoPienoNelFrattempo = async () => {
  Object.assign(ordine(), { payout_status: 'REFUNDED', payment_status: 'REFUNDED', refunded_amount_cents: 3000 });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-20T10:00:00.000Z'));
  stato.bonifici = [];
  stato.chiavi = new Map();
  stato.durante = null;
  stato.rispostaPersa = false;
  stato.rifiuta = false;
  stato.avvisi = [];
  stato.libro = creaLibro({
    orders: [
      ordineConCarta({
        total_price: 30, gross_total_cents: 3000, seller_payout_cents: 2700, payout_status: 'HELD', stripe_transfer_id: null,
        stripe_charge_id: 'ch_1', stripe_transfer_group: 'order_o1', payout_tentativo: 0, payout_claimed_at: null,
        delivered_at: '2026-11-20T08:00:00.000Z', coupon_code: null,
      }),
    ],
    profiles: [
      { id: 'admin1', role: 'admin' },
      { id: 'negozio1', role: 'seller', stripe_account_id: 'acct_forno', stripe_payouts_enabled: true },
    ],
    notifications: [],
  });
});
afterEach(() => vi.useRealTimers());

describe('onda 3 · R14-009 — lo storno del bonifico di un ordine rimborsato tutto', () => {
  it('IL CASO CHE ROMPEVA — un altro storno ha già ripreso parte del bonifico: si storna il resto che dice Stripe, senza avvisi', async () => {
    stato.durante = async () => {
      await rimborsoPienoNelFrattempo();
    };
    // Mentre il giro registra, un'altra chiamata ha già ripreso 9 € dello stesso bonifico.
    const registra = stato.libro.db.guasto;
    stato.libro.db.guasto = (s) => {
      const b = stato.bonifici[0];
      if (b && b.amount_reversed === 0 && s.tabella === 'orders' && s.operazione === 'update') {
        b.amount_reversed = 900;
        stato.chiavi.set('altro-storno', { amount: 900, id: 'trr_altro' });
      }
      return registra(s);
    };

    const esito = await releaseOrderPayout('o1');

    expect(esito).toMatchObject({ ok: true, code: 'NOTHING_TO_PAY' });
    expect(stato.bonifici[0].amount_reversed, 'al forno restano soldi di un ordine rimborsato tutto').toBe(2700);
    expect(ordine().payout_status, 'lo storno con la cifra del giro è stato rifiutato').toBe('REVERSED');
    expect(stato.avvisi, 'falso avviso agli amministratori').toEqual([]);
  });

  it('IL CASO CHE ROMPEVA — lo storno riesce ma la risposta si perde: Stripe lo dà ripreso tutto, niente avviso né REVERSAL_FAILED', async () => {
    stato.durante = rimborsoPienoNelFrattempo;
    stato.rispostaPersa = true;

    await releaseOrderPayout('o1');

    expect(stato.bonifici[0].amount_reversed).toBe(2700);
    expect(ordine().payout_status, 'un bonifico ripreso tutto risulta «storno non riuscito»').toBe('REVERSED');
    expect(ordine().seller_payout_reversed_cents).toBe(2700);
    expect(stato.avvisi).toEqual([]);
  });

  it('controprova: Stripe rifiuta davvero lo storno e il bonifico resta al negozio — REVERSAL_FAILED e avviso', async () => {
    stato.durante = rimborsoPienoNelFrattempo;
    stato.rifiuta = true;

    await releaseOrderPayout('o1');

    expect(ordine().payout_status).toBe('REVERSAL_FAILED');
    expect(stato.avvisi).toContain('⚠️ Bonifico partito su un ordine rimborsato per intero');
  });

  it('onda 3, R14-007 (collaudo, nota minore) — dal giro, Stripe dà il bonifico già tutto ripreso: l ordine è REVERSED col bonifico scritto', async () => {
    stato.durante = rimborsoPienoNelFrattempo;
    // Un'altra chiamata ha già ripreso tutto il bonifico appena partito, prima che il giro lo registri.
    const prima = stato.libro.db.guasto;
    stato.libro.db.guasto = (s) => {
      const b = stato.bonifici[0];
      if (b && b.amount_reversed === 0 && s.tabella === 'orders' && s.operazione === 'update') b.amount_reversed = b.amount;
      return prima(s);
    };

    await releaseOrderPayout('o1');

    expect(ordine().stripe_transfer_id, 'l ordine resta REFUNDED senza il bonifico scritto').toBe('tr_1');
    expect(ordine().payout_status).toBe('REVERSED');
    expect(stato.avvisi).toEqual([]);
  });
});
