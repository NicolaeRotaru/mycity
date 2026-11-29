import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { creaLibro, creaStripe, ordineConCarta, type Libro, type StripeFinto } from './aiuti/riparazione-r17-libro-dei-rimborsi-finto';
import type { Riga } from './aiuti/finto-database-dei-pagamenti';

/**
 * Onda 3, R14-012 — Un rimborso pieno che arriva mentre parte il compenso del fattorino non gli lascia
 * il compenso.
 *
 * Ordine con la carta da 30 €, consegnato; il bonifico al forno è già partito, il giro sta versando i
 * 3 € del fattorino (PROCESSING). Nello stesso secondo l'amministrazione chiude un reclamo col rimborso
 * pieno. Prima: il rimborso guardava il compenso letto all'inizio (PROCESSING) e non lo stornava; il
 * giro scriveva TRANSFERRED filtrando solo per id, senza guardare il rimborso. MyCity rendeva 30 € al
 * cliente e il fattorino teneva i suoi 3 €. Vale nei due ordini possibili: il giro che registra il
 * compenso dopo il rimborso, o un attimo prima che il rimborso scriva «rimborsato».
 */

type Bonifico = { id: string; amount: number };
const stato: { libro: Libro; stripe: StripeFinto; bonifici: Bonifico[]; durante: null | (() => Promise<void>) } = {
  libro: creaLibro({}), stripe: creaStripe(), bonifici: [], durante: null,
};

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.libro.client }));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => {
    const base = stato.stripe.client() as { refunds: unknown; transfers: Record<string, unknown> };
    return {
      ...base,
      transfers: {
        ...base.transfers,
        list: async () => ({ data: [] }),
        create: async (p: { amount: number }) => {
          const durante = stato.durante;
          stato.durante = null;
          if (durante) await durante();
          const nuovo = { id: `tr_rider_${stato.bonifici.length + 1}`, amount: p.amount };
          stato.bonifici.push(nuovo);
          return { id: nuovo.id };
        },
      },
    };
  },
}));

import { refundOrder, releaseRiderPayout } from '@/lib/stripe/payout';

const ordine = () => stato.libro.db.tabelle.orders!.find((r) => r.id === 'o1')!;
const stornoDelFattorino = () => stato.stripe.storni.filter((s) => s.chiave.startsWith('reversal_rider_')).reduce((t, s) => t + s.amount, 0);
const rimborsoPieno = () => refundOrder({ orderId: 'o1', amountCents: 3000, reason: 'reclamo', idempotencyKey: 'dispute_d1' });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-20T10:00:00.000Z'));
  stato.stripe = creaStripe();
  stato.bonifici = [];
  stato.durante = null;
  stato.libro = creaLibro({
    orders: [
      ordineConCarta({
        total_price: 30, gross_total_cents: 3000, seller_payout_cents: 2400, stripe_transfer_id: 'tr_1',
        rider_id: 'rider1', rider_fee_cents: 300, shipping_cost: 3, rider_payout_status: null, rider_payout_tentativo: 0,
        rider_payout_claimed_at: null, stripe_charge_id: 'ch_1', stripe_transfer_group: 'order_o1', pickup_in_store: false,
        cash_confirmed_at: null, coupon_code: null,
      }),
    ],
    profiles: [
      { id: 'admin1', role: 'admin' },
      { id: 'rider1', role: 'rider', stripe_account_id: 'acct_rider', stripe_payouts_enabled: true },
    ],
    notifications: [],
  });
});
afterEach(() => vi.useRealTimers());

describe('onda 3 · R14-012 — il rimborso pieno mentre parte il compenso del fattorino', () => {
  it('IL CASO CHE ROMPEVA — il rimborso arriva mentre il bonifico al fattorino è in viaggio: il giro registra e storna', async () => {
    stato.durante = async () => {
      expect(ordine().rider_payout_status, 'la prova non ricrea il caso: il turno non è preso').toBe('PROCESSING');
      await rimborsoPieno();
    };

    const esito = await releaseRiderPayout('o1');

    expect(esito).toMatchObject({ ok: true, transferId: 'tr_rider_1' });
    expect(ordine().payment_status).toBe('REFUNDED');
    expect(stornoDelFattorino(), 'il fattorino tiene il compenso di un ordine rimborsato per intero').toBe(300);
    expect(ordine().rider_payout_status).toBe('REVERSED');
    expect(ordine().rider_payout_reversed_cents).toBe(300);
  });

  it('IL CASO CHE ROMPEVA, al contrario — il giro registra il compenso un attimo prima che il rimborso scriva «rimborsato»: storna il rimborso', async () => {
    // Il turno è preso quando il rimborso legge l'ordine; il giro scrive TRANSFERRED proprio prima
    // della scrittura dello stato del rimborso.
    Object.assign(ordine(), { rider_payout_status: 'PROCESSING', rider_payout_claimed_at: '2026-11-20T09:59:00.000Z' });
    let fatto = false;
    stato.libro.db.guasto = (s) => {
      const v = s.valori as Riga | null;
      if (!fatto && s.tabella === 'orders' && s.operazione === 'update' && v && v.payment_status === 'REFUNDED') {
        fatto = true;
        stato.bonifici.push({ id: 'tr_rider_9', amount: 300 });
        Object.assign(ordine(), { rider_payout_status: 'TRANSFERRED', rider_transfer_id: 'tr_rider_9' });
      }
      return null;
    };

    await rimborsoPieno();

    expect(stornoDelFattorino(), 'il compenso registrato mentre usciva il rimborso resta al fattorino').toBe(300);
    expect(ordine().rider_payout_status).toBe('REVERSED');
  });

  it('il giro e il rimborso che lo vedono tutti e due stornano una volta sola (stessa chiave)', async () => {
    stato.durante = async () => {
      await rimborsoPieno();
      // Il rimborso rilegge ancora PROCESSING; poi il giro registra e storna. Un secondo storno
      // dello stesso compenso (per esempio dal webhook) usa la stessa chiave.
    };
    await releaseRiderPayout('o1');
    await rimborsoPieno().catch(() => undefined);
    expect(stornoDelFattorino()).toBe(300);
  });

  it('controprova: rimborso pieno PRIMA del turno — il giro versa la consegna fatta e non la storna (com era)', async () => {
    await rimborsoPieno();
    const esito = await releaseRiderPayout('o1');
    expect(esito).toMatchObject({ ok: true });
    expect(stato.bonifici.map((b) => b.amount)).toEqual([300]);
    expect(stornoDelFattorino()).toBe(0);
    expect(ordine().rider_payout_status).toBe('TRANSFERRED');
  });

  it('controprova: nessun rimborso — il compenso si registra e resta', async () => {
    const esito = await releaseRiderPayout('o1');
    expect(esito).toMatchObject({ ok: true, transferId: 'tr_rider_1' });
    expect(ordine().rider_payout_status).toBe('TRANSFERRED');
    expect(ordine().rider_transfer_id).toBe('tr_rider_1');
    expect(stornoDelFattorino()).toBe(0);
  });
});
