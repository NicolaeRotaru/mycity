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
const stato: { libro: Libro; bonifici: Bonifico[]; storni: Array<{ transfer: string; amount: number }>; avvisi: string[]; contoChiuso: boolean } = {
  libro: creaLibro({}), bonifici: [], storni: [], avvisi: [], contoChiuso: false,
};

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
      createReversal: async (id: string, p: { amount: number }) => {
        if (stato.contoChiuso) throw new Error('This account cannot receive reversals');
        const b = stato.bonifici.find((x) => x.id === id)!;
        if (p.amount > b.amount - b.amount_reversed) throw new Error(`Amount ${p.amount} exceeds the unreversed amount of the transfer`);
        b.amount_reversed += p.amount;
        stato.storni.push({ transfer: id, amount: p.amount });
        return { id: `trr_${stato.storni.length}` };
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
    expect(stato.storni).toEqual([{ transfer: 'tr_1', amount: 1800 }, { transfer: 'tr_restituzione', amount: 900 }]);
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
