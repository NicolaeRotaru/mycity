import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fintoDatabase, type FintoDatabase } from './aiuti/finto-database-dei-pagamenti';

/**
 * Onda 3, R14-008 — Il turno del compenso del fattorino si restituisce con una condizione, e l'esito si legge.
 *
 * Il giro A prende il turno (PROCESSING, ora T1) e chiede il bonifico da 3 € a Stripe, che è lento.
 * Il giro dei bonifici crede il turno appeso e lo rimette in coda; il giro B lo riprende (PROCESSING,
 * ora T2) e sta versando. Poi a Stripe il bonifico di A non riesce, e A rimetteva HELD filtrando solo
 * per id: il turno di B spariva, e un terzo giro poteva riprenderlo mentre B stava ancora versando.
 * Stessa cosa sul compenso che, riletto col turno, risulta nullo.
 */

const T2 = '2026-11-20T10:20:00.000Z';
const stato: { db: FintoDatabase; durante: null | (() => void); fallisce: boolean; bonifici: number[] } = {
  db: fintoDatabase(), durante: null, fallisce: true, bonifici: [],
};

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({
    transfers: {
      list: async () => ({ data: [] }),
      create: async (p: { amount: number }) => {
        const durante = stato.durante;
        stato.durante = null;
        if (durante) durante();
        if (stato.fallisce) throw new Error('Stripe non risponde');
        stato.bonifici.push(p.amount);
        return { id: `tr_rider_${stato.bonifici.length}` };
      },
    },
  }),
}));

import { releaseRiderPayout } from '@/lib/stripe/payout';

const ordine = () => stato.db.tabelle.orders!.find((r) => r.id === 'o1')!;
/** Il giro dei bonifici rimette in coda il turno di A, e il giro B lo riprende. */
const ilGiroBRiprendeIlTurno = () => Object.assign(ordine(), { rider_payout_status: 'PROCESSING', rider_payout_claimed_at: T2 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-20T10:00:00.000Z'));
  stato.durante = null;
  stato.fallisce = true;
  stato.bonifici = [];
  stato.db = fintoDatabase({
    orders: [{
      id: 'o1', rider_id: 'rider1', shipping_cost: 3, rider_fee_cents: 300, payment_method: 'card', delivery_status: 'DELIVERED',
      rider_payout_status: null, rider_payout_tentativo: 0, rider_payout_claimed_at: null, stripe_charge_id: 'ch_1',
      stripe_transfer_group: 'order_o1', total_price: 30, pickup_in_store: false, cash_confirmed_at: null, payment_status: 'PAID',
      rider_transfer_id: null, rider_payout_reversed_cents: 0,
    }],
    profiles: [{ id: 'rider1', role: 'rider', stripe_account_id: 'acct_rider', stripe_payouts_enabled: true }],
    notifications: [],
  });
});
afterEach(() => vi.useRealTimers());

describe('onda 3 · R14-008 — il turno del fattorino si restituisce solo se è ancora di questo giro', () => {
  it('IL CASO CHE ROMPEVA — il bonifico di A non riesce dopo che B ha ripreso il turno: il turno di B resta suo', async () => {
    stato.durante = ilGiroBRiprendeIlTurno;
    const esito = await releaseRiderPayout('o1');

    expect(esito).toMatchObject({ ok: false, code: 'TRANSFER_FAILED' });
    expect(ordine().rider_payout_status, 'A ha rimesso HELD sopra il turno di B').toBe('PROCESSING');
    expect(ordine().rider_payout_claimed_at).toBe(T2);
  });

  it('IL CASO CHE ROMPEVA — compenso nullo sulla riga presa col turno, mentre il turno è già di B: non si tocca', async () => {
    // Il turno di A restituisce la riga con il compenso azzerato, e subito dopo B riprende il turno.
    const lettura = stato.db.client.from.bind(stato.db.client);
    let turnoPreso = false;
    stato.db.client.from = (tabella: string) => {
      const q = lettura(tabella);
      if (tabella !== 'orders' || turnoPreso) return q;
      const update = q.update.bind(q);
      q.update = (valori: Record<string, unknown>) => {
        if (valori.rider_payout_status === 'PROCESSING') {
          turnoPreso = true;
          ordine().rider_fee_cents = 0;
          ordine().shipping_cost = 0;
          const fatto = update(valori);
          const then = fatto.then.bind(fatto);
          (fatto as unknown as { then: typeof then }).then = ((ok, ko) =>
            then((r) => {
              ilGiroBRiprendeIlTurno();
              return r;
            }).then(ok, ko)) as typeof then;
          return fatto;
        }
        return update(valori);
      };
      return q;
    };

    const esito = await releaseRiderPayout('o1');

    expect(esito).toMatchObject({ ok: false, code: 'BAD_STATE' });
    expect(ordine().rider_payout_status, 'A ha rimesso HELD sopra il turno di B').toBe('PROCESSING');
    expect(ordine().rider_payout_claimed_at).toBe(T2);
  });

  it('controprova: il bonifico non riesce e il turno è ancora di A: torna HELD, e il giro dopo lo riprende', async () => {
    const esito = await releaseRiderPayout('o1');
    expect(esito).toMatchObject({ ok: false, code: 'TRANSFER_FAILED' });
    expect(ordine().rider_payout_status).toBe('HELD');

    stato.fallisce = false;
    const dopo = await releaseRiderPayout('o1');
    expect(dopo).toMatchObject({ ok: true });
    expect(stato.bonifici).toEqual([300]);
    expect(ordine().rider_payout_status).toBe('TRANSFERRED');
  });

  it('controprova: database senza la 126 (niente ora del turno): si restituisce da PROCESSING', async () => {
    stato.db.colonneMancanti = { orders: ['rider_payout_claimed_at'] };
    const esito = await releaseRiderPayout('o1');
    expect(esito).toMatchObject({ ok: false, code: 'TRANSFER_FAILED' });
    expect(ordine().rider_payout_status).toBe('HELD');
  });
});
