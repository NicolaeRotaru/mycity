import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { creaLibro, creaStripe, ordineConCarta, type Libro, type StripeFinto } from './aiuti/riparazione-r17-libro-dei-rimborsi-finto';
import type { Riga } from './aiuti/finto-database-dei-pagamenti';

/**
 * Onda 3, R03-005 — Un rimborso PARZIALE che arriva mentre il bonifico al negozio è in partenza
 * (PROCESSING) non lascia al negozio la sua quota.
 *
 * Ordine con la carta da 30 €, al forno 27 €. Il giro prende il turno e legge 27 € da versare; nello
 * stesso minuto parte un reso di 10 €, la cui quota del negozio è 9 €. Prima: il rimborso trovava
 * l'ordine non ancora TRANSFERRED, non stornava niente e scriveva i 9 € «tolti dal bonifico da fare»
 * (`seller_payout_reversed_cents`); il giro versava i 27 € letti col turno e scriveva TRANSFERRED. La
 * quota risultava ripresa, i 9 € restavano al forno, e nessun avviso lo diceva. Vale anche al contrario:
 * il giro che registra il bonifico un attimo prima che il rimborso scriva la quota.
 * La prova sorella del rimborso PIENO è riparazione-r17-rimborso-pieno-e-bonifico-in-corso.
 */

type Bonifico = { id: string; amount: number };
const stato: {
  libro: Libro;
  stripe: StripeFinto;
  bonifici: Bonifico[];
  durante: null | (() => Promise<void>);
  /** Il prossimo storno su Stripe cade (un errore passeggero): quelli dopo passano. */
  stornoCadeUnaVolta: boolean;
} = { libro: creaLibro({}), stripe: creaStripe(), bonifici: [], durante: null, stornoCadeUnaVolta: false };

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
        createReversal: async (t: string, p: { amount: number }, o: { idempotencyKey: string }) => {
          if (stato.stornoCadeUnaVolta) {
            stato.stornoCadeUnaVolta = false;
            throw new Error('Stripe: richiesta scaduta');
          }
          return (base.transfers.createReversal as (a: string, b: unknown, c: unknown) => Promise<unknown>)(t, p, o);
        },
        create: async (p: { amount: number }) => {
          // Mentre il bonifico è in viaggio succede qualcos'altro sullo stesso ordine.
          const durante = stato.durante;
          stato.durante = null;
          if (durante) await durante();
          const nuovo = { id: `tr_${stato.bonifici.length + 1}`, amount: p.amount };
          stato.bonifici.push(nuovo);
          return { id: nuovo.id };
        },
        list: async () => ({ data: [] }),
        retrieve: async (id: string) => {
          const b = stato.bonifici.find((x) => x.id === id);
          // Come Stripe: quanto del bonifico è già stato stornato (qui c'è un bonifico solo per volta).
          return { id, amount: b?.amount ?? 0, amount_reversed: stato.stripe.storni.reduce((t, x) => t + x.amount, 0) };
        },
      },
    };
  },
}));

import { refundOrder, releaseOrderPayout } from '@/lib/stripe/payout';

const ordine = () => stato.libro.db.tabelle.orders!.find((r) => r.id === 'o1')!;
const sommaStorni = () => stato.stripe.storni.reduce((s, x) => s + x.amount, 0);
const resoDaDieci = () => refundOrder({ orderId: 'o1', amountCents: 1000, reason: 'reso', metadata: { return_id: 'r1' }, idempotencyKey: 'return_r1' });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-20T10:00:00.000Z'));
  stato.stripe = creaStripe();
  stato.bonifici = [];
  stato.durante = null;
  stato.stornoCadeUnaVolta = false;
  stato.libro = creaLibro({
    orders: [
      ordineConCarta({
        total_price: 30, gross_total_cents: 3000, seller_payout_cents: 2700,
        payout_status: 'HELD', stripe_transfer_id: null, stripe_charge_id: 'ch_1', stripe_transfer_group: 'order_o1',
        payout_tentativo: 0, payout_claimed_at: null, delivered_at: '2026-11-20T08:00:00.000Z', coupon_code: null,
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

describe('onda 3 · R03-005 — il rimborso parziale col bonifico in partenza', () => {
  it('IL CASO CHE ROMPEVA — il reso da 10 € arriva mentre il bonifico da 27 € parte: i 9 € del negozio tornano con uno storno', async () => {
    stato.durante = async () => {
      expect(ordine().payout_status, 'la prova non ricrea il caso: il turno non è preso').toBe('PROCESSING');
      await resoDaDieci();
    };

    const esito = await releaseOrderPayout('o1');

    expect(esito).toMatchObject({ ok: true, transferId: 'tr_1' });
    expect(stato.bonifici.map((b) => b.amount), 'il giro versa l importo letto col turno').toEqual([2700]);
    expect(sommaStorni(), 'la quota del negozio risulta ripresa ma resta al negozio').toBe(900);
    expect(ordine().payout_status).toBe('TRANSFERRED');
    expect(ordine().seller_payout_reversed_cents).toBe(900);
    expect(ordine().refunded_amount_cents).toBe(1000);
  });

  it('IL CASO CHE ROMPEVA, al contrario — il giro registra il bonifico un attimo prima della quota: la quota si storna', async () => {
    // Il turno è preso (PROCESSING) quando il rimborso legge l'ordine; il giro scrive TRANSFERRED proprio
    // prima che il rimborso scriva la quota «tolta dal bonifico da fare».
    Object.assign(ordine(), { payout_status: 'PROCESSING', payout_claimed_at: '2026-11-20T09:59:00.000Z' });
    let fatto = false;
    stato.libro.db.guasto = (s) => {
      const v = s.valori as Riga | null;
      if (!fatto && s.tabella === 'orders' && s.operazione === 'update' && v && 'seller_payout_reversed_cents' in v) {
        fatto = true;
        stato.bonifici.push({ id: 'tr_9', amount: 2700 });
        Object.assign(ordine(), { payout_status: 'TRANSFERRED', stripe_transfer_id: 'tr_9' });
      }
      return null;
    };

    const esito = await resoDaDieci();

    expect(sommaStorni(), 'la quota scritta su un bonifico già partito resta al negozio').toBe(900);
    expect(esito.reversedCents).toBe(900);
    expect(ordine().payout_status).toBe('TRANSFERRED');
    expect(ordine().seller_payout_reversed_cents).toBe(900);
  });

  it('COLLAUDO — rimborso pieno, lo storno della quota cade una volta e quello R17-025 subito dopo riesce: niente «recupera a mano»', async () => {
    // Il turno è preso; il giro registra il bonifico (27 €) un attimo prima che il rimborso pieno scriva la
    // quota; lo storno della quota sul bonifico partito cade (errore passeggero); poi il controllo R17-025
    // rilegge, trova il bonifico sull'ordine rimborsato e lo storna tutto.
    Object.assign(ordine(), { payout_status: 'PROCESSING', payout_claimed_at: '2026-11-20T09:59:00.000Z' });
    let fatto = false;
    stato.libro.db.guasto = (s) => {
      const v = s.valori as Riga | null;
      if (!fatto && s.tabella === 'orders' && s.operazione === 'update' && v && 'seller_payout_reversed_cents' in v) {
        fatto = true;
        stato.bonifici.push({ id: 'tr_9', amount: 2700 });
        Object.assign(ordine(), { payout_status: 'TRANSFERRED', stripe_transfer_id: 'tr_9' });
        stato.stornoCadeUnaVolta = true;
      }
      return null;
    };

    await refundOrder({ orderId: 'o1', amountCents: 3000, reason: 'reso', metadata: { return_id: 'r1' }, idempotencyKey: 'return_r1' });

    expect(sommaStorni(), 'il bonifico non è stato stornato').toBe(2700);
    expect(ordine().payout_status, 'lo storno riuscito è stato coperto da REVERSAL_FAILED').toBe('REVERSED');
    const daRecuperare = (stato.libro.db.tabelle.notifications ?? []).filter((n) => /recuperati a mano|non riuscito/.test(`${n.title} ${n.body}`));
    expect(daRecuperare, 'agli amministratori arriva «da recuperare a mano» per soldi già rientrati').toHaveLength(0);
  });

  it('COLLAUDO — rimborso pieno, lo storno della quota sul bonifico partito riesce: l ordine finisce REVERSED, e una volta sola', async () => {
    Object.assign(ordine(), { payout_status: 'PROCESSING', payout_claimed_at: '2026-11-20T09:59:00.000Z' });
    let fatto = false;
    stato.libro.db.guasto = (s) => {
      const v = s.valori as Riga | null;
      if (!fatto && s.tabella === 'orders' && s.operazione === 'update' && v && 'seller_payout_reversed_cents' in v) {
        fatto = true;
        stato.bonifici.push({ id: 'tr_9', amount: 2700 });
        Object.assign(ordine(), { payout_status: 'TRANSFERRED', stripe_transfer_id: 'tr_9' });
      }
      return null;
    };

    await refundOrder({ orderId: 'o1', amountCents: 3000, reason: 'reso', metadata: { return_id: 'r1' }, idempotencyKey: 'return_r1' });

    expect(sommaStorni()).toBe(2700);
    expect(ordine().payout_status, 'bonifico partito e ripreso tutto, ma l ordine dice «rimborsato» col bonifico in mano').toBe('REVERSED');
  });

  it('controprova: il reso prima del turno toglie la quota dal bonifico, che parte già scontato, senza storni', async () => {
    await resoDaDieci();
    const esito = await releaseOrderPayout('o1');
    expect(esito).toMatchObject({ ok: true });
    expect(stato.bonifici.map((b) => b.amount)).toEqual([1800]);
    expect(sommaStorni()).toBe(0);
    expect(ordine().seller_payout_reversed_cents).toBe(900);
  });
});
