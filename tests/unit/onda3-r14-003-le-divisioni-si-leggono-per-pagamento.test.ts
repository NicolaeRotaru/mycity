import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoDatabase, type FintoDatabase, type Riga } from './aiuti/finto-database-dei-pagamenti';

/**
 * Onda 3, R14-003 — Il conto dei rimborsi divisi non legge tutto il registro e non si ferma a mille righe.
 *
 * Carrello di due negozi sullo stesso pagamento (o1 da 40 €, o2 da 60 €). Dal cruscotto escono 30 €,
 * divisi 5 € a o1 e 25 € a o2. Poi un reso da 20 € su o1: Stripe rimborsa, al negozio si stornano
 * 18 €, un passo dopo cade, e il negozio riprova con la stessa chiave.
 *
 * Nel registro ci sono già 1.500 rimborsi di altri ordini, scritti prima della divisione. PostgREST
 * risponde al massimo mille righe: leggendo tutto il registro `order.refund` la divisione di questo
 * pagamento restava fuori, i 30 € si contavano per intero, il reso sembrava «non contato» e si
 * registrava di nuovo (altri 13,50 € stornati al negozio, o1 rimborsato per intero).
 */

const MAX_RIGHE = 1000;
type RimborsoSuStripe = { id: string; amount: number; status: string; metadata: Record<string, string>; chiave: string | null };
const stato: { db: FintoDatabase; suStripe: RimborsoSuStripe[]; creati: number[]; storni: Array<{ amount: number; chiave: string }> } = {
  db: fintoDatabase(), suStripe: [], creati: [], storni: [],
};

/**
 * Il registro come lo legge PostgREST: i filtri sulla colonna o sul campo JSON (`metadata->>chiave`)
 * li applica il database, poi si ferma a `MAX_RIGHE` righe.
 */
function registroConTetto() {
  const filtri: Array<(r: Riga) => boolean> = [];
  const valoreDi = (r: Riga, colonna: string) => {
    const [base, campo] = colonna.split('->>');
    return campo ? (r[base] as Record<string, unknown> | null)?.[campo] ?? null : r[colonna];
  };
  const q = {
    select: () => q,
    eq: (colonna: string, valore: unknown) => {
      filtri.push((r) => valoreDi(r, colonna) === valore);
      return q;
    },
    then: (risolvi: (v: { data: Riga[]; error: null }) => unknown) =>
      Promise.resolve({
        data: (stato.db.tabelle.audit_logs ?? []).filter((r) => filtri.every((f) => f(r))).slice(0, MAX_RIGHE).map((r) => ({ metadata: r.metadata })),
        error: null,
      }).then(risolvi),
  };
  return q;
}

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    ...stato.db.client,
    from: (tabella: string) => (tabella === 'audit_logs' ? registroConTetto() : stato.db.client.from(tabella)),
  }),
}));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({
    refunds: {
      create: async (p: { amount: number; metadata?: Record<string, string> }, o: { idempotencyKey: string }) => {
        const gia = stato.suStripe.find((r) => r.chiave === o.idempotencyKey);
        if (gia) return { ...gia };
        stato.creati.push(p.amount);
        const nuovo = { id: `re_${stato.suStripe.length + 1}`, amount: p.amount, status: 'succeeded', metadata: p.metadata ?? {}, chiave: o.idempotencyKey };
        stato.suStripe.push(nuovo);
        return { ...nuovo };
      },
      list: async () => ({ data: [...stato.suStripe].reverse().map((r) => ({ ...r, metadata: { ...r.metadata } })), has_more: false }),
    },
    transfers: {
      createReversal: async (_t: string, p: { amount: number }, o: { idempotencyKey: string }) => {
        if (!stato.storni.some((s) => s.chiave === o.idempotencyKey)) stato.storni.push({ amount: p.amount, chiave: o.idempotencyKey });
        return { id: `trr_${o.idempotencyKey}` };
      },
    },
  }),
}));

import { refundOrder } from '@/lib/stripe/payout';

function ordine(id: string, lordo: number, rimborsato: number): Riga {
  return {
    id, user_id: 'cliente1', seller_id: `negozio-${id}`,
    total_price: lordo / 100, gross_total_cents: lordo, refunded_amount_cents: rimborsato,
    payment_method: 'card', payment_status: 'PARTIALLY_REFUNDED', delivery_status: 'DELIVERED',
    payout_status: 'TRANSFERRED', seller_payout_cents: Math.round(lordo * 0.9), seller_payout_reversed_cents: 0,
    stripe_payment_intent: 'pi_1', stripe_transfer_id: `tr_${id}`, stripe_reversal_id: null, stripe_refund_id: 're_cruscotto',
    internal_dispute_status: null, wallet_applied_cents: 0,
    rider_id: null, rider_transfer_id: null, rider_payout_status: null, rider_payout_reversed_cents: 0, rider_fee_cents: null,
    shipping_cost: 0,
  };
}

const o1 = () => stato.db.tabelle.orders!.find((r) => r.id === 'o1')!;
const reso = () => refundOrder({ orderId: 'o1', amountCents: 2000, reason: 'reso', metadata: { return_id: 'r1' }, idempotencyKey: 'return_r1' });
const sommaStorni = () => stato.storni.reduce((s, x) => s + x.amount, 0);

beforeEach(() => {
  stato.suStripe = [{ id: 're_cruscotto', amount: 3000, status: 'succeeded', metadata: { mycity_registrato: '1' }, chiave: null }];
  stato.creati = [];
  stato.storni = [];
  // 1.500 rimborsi di altri ordini, più vecchi: vengono prima nella lettura.
  const altri: Riga[] = Array.from({ length: 1500 }, (_, i) => ({
    id: `altro-${i}`, action: 'order.refund', target_table: 'orders', target_id: `ordine-${i}`,
    metadata: { motivo: 'reso', importo_cents: 1000 + i },
  }));
  stato.db = fintoDatabase({
    orders: [ordine('o1', 4000, 500), ordine('o2', 6000, 2500)],
    profiles: [{ id: 'admin1', role: 'admin' }],
    notifications: [],
    audit_logs: [
      ...altri,
      {
        id: 'divisione-1', action: 'order.refund', target_table: 'orders', target_id: null,
        metadata: { origine: 'divisione_del_rimborso_dal_cruscotto', pagamento: 'pi_1', rimborsi: ['re_cruscotto'], parti: { o1: 500, o2: 2500 } },
      },
    ],
  });
  stato.db.rispostaRpc = (nome, a) => {
    const riga = stato.db.tabelle.orders!.find((r) => r.id === a.p_order_id);
    if (nome === 'accumula_rimborso' && riga) {
      const tot = Number(riga.gross_total_cents);
      const nuovo = Number(riga.refunded_amount_cents ?? 0) + Number(a.p_delta);
      if (nuovo > tot) return { data: [], error: null };
      riga.refunded_amount_cents = nuovo;
      return { data: [{ totale_rimborsato: nuovo, totale_ordine: tot }], error: null };
    }
    if (nome === 'storna_rimborso' && riga) riga.refunded_amount_cents = Number(riga.refunded_amount_cents ?? 0) - Number(a.p_delta);
    return { data: null, error: null };
  };
});

describe('onda 3 · R14-003 — le divisioni si leggono per pagamento, non tutto il registro', () => {
  it('IL CASO CHE ROMPEVA — con 1.500 righe prima della divisione, il reso ripreso non toglie la quota due volte', async () => {
    await reso();
    expect(o1().refunded_amount_cents).toBe(2500);
    await reso();
    expect(stato.creati, 'un secondo rimborso è uscito').toEqual([2000]);
    expect(sommaStorni(), 'al negozio la quota si è tolta due volte: la divisione è rimasta oltre le mille righe').toBe(1800);
    expect(o1().refunded_amount_cents, 'o1 risulta rimborsato per intero').toBe(2500);
  });

  it('una divisione di un altro pagamento non si conta per questo', async () => {
    const divisione = stato.db.tabelle.audit_logs!.find((r) => r.id === 'divisione-1')!;
    (divisione.metadata as Record<string, unknown>).pagamento = 'pi_altro';
    await reso();
    await reso();
    // Senza una divisione di questo pagamento i 30 € si contano per intero, come prima: il reso
    // risulta non contato e si registra di nuovo (il caso che R03-006 lascia all'avviso).
    expect(stato.creati).toEqual([2000]);
  });
});
