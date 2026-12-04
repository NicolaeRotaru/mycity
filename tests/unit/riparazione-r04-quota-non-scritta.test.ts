import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { FintoDatabase, Riga } from './aiuti/finto-database-dei-rimborsi';
import { creaFintoDatabase } from './aiuti/finto-database-dei-rimborsi';

/**
 * R04-005 — Dopo un rimborso parziale, se la quota del negozio non si scrive, il negozio veniva pagato per
 * intero e nessuno lo sapeva.
 *
 * `refundOrder` (lib/stripe/payout.ts) toglie la quota del negozio dal bonifico non ancora partito
 * scrivendola in `seller_payout_reversed_cents`. Se quella scrittura cadeva (un timeout del database) la
 * funzione rispondeva come «niente da togliere»: nessun avviso; sui contanti l'avviso diceva pure «già
 * tolti da Da versare»; sul rimborso solo in credito si scriveva il segno `wallet:<chiave>` e un nuovo
 * tentativo usciva subito senza toglierla. Adesso la scrittura caduta è un lavoro dichiarato: un avviso
 * agli amministratori, niente «già tolti», niente segno.
 *
 * Il database finto (tests/unit/aiuti/finto-database-dei-rimborsi.ts) con un guasto sopra: la scrittura
 * della quota va in timeout. Dati finti.
 */

const finto = vi.hoisted(() => ({ db: null as unknown as FintoDatabase, quotaCade: false }));

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => finto.db.client,
  getServerSupabase: async () => finto.db.client,
}));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({
    refunds: { create: vi.fn(async () => ({ id: 're_finto' })) },
    transfers: { createReversal: vi.fn(async () => ({ id: 'trr_finto' })) },
  }),
}));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: vi.fn(async () => {}) }));

import { refundOrder, VAR_CONTANTI_DA_STRIPE } from '@/lib/stripe/payout';

const ORDINE = 'b4c5d6e7-1212-4121-8121-121212121212';

const giorniFa = (g: number) => new Date(Date.now() - g * 86_400_000).toISOString();

const base: Riga = {
  id: ORDINE, user_id: 'cliente', seller_id: 'negozio',
  stripe_transfer_id: null, stripe_reversal_id: null, stripe_refund_id: null,
  refunded_amount_cents: 0, seller_payout_reversed_cents: 0,
  rider_id: null, rider_transfer_id: null, rider_payout_status: null, rider_payout_reversed_cents: 0,
  rider_fee_cents: 0, delivery_status: 'DELIVERED', delivered_at: giorniFa(3), created_at: giorniFa(4),
  payment_status: 'PAID', internal_dispute_status: null,
};

/** Contanti di Pane Quotidiano da 23 € (al negozio 18 €), rimessa confermata, bonifico del lunedì da fare. */
const contanti: Riga = {
  ...base, total_price: 23, gross_total_cents: 2300, wallet_applied_cents: 0, seller_payout_cents: 1800,
  payout_status: 'HELD', stripe_payment_intent: null, payment_method: 'cod', shipping_cost: 3, cash_confirmed_at: giorniFa(3),
};
/** Carta da 50 € (al negozio 45 €), consegnato, bonifico non ancora partito. */
const carta: Riga = {
  ...base, total_price: 50, gross_total_cents: 5000, wallet_applied_cents: 0, seller_payout_cents: 4500,
  payout_status: 'HELD', stripe_payment_intent: 'pi_finto', payment_method: 'card', shipping_cost: 0, cash_confirmed_at: null,
};
/** Contanti da 40 € pagati tutti col credito MyCity (al negozio 36 €). */
const coiCrediti: Riga = {
  ...base, total_price: 0, gross_total_cents: 4000, wallet_applied_cents: 4000, seller_payout_cents: 3600,
  payout_status: 'AWAITING_REMITTANCE', stripe_payment_intent: null, payment_method: 'cod', shipping_cost: 0, cash_confirmed_at: giorniFa(1),
};

/** La scrittura della quota del negozio sull'ordine va in timeout (e non scrive niente). */
function conLaQuotaCheCade(db: FintoDatabase) {
  const from = db.client.from.bind(db.client) as unknown as (t: string) => Record<string, unknown>;
  const timeout = () => {
    const catena: Record<string, unknown> = {};
    for (const m of ['eq', 'is', 'in', 'neq']) catena[m] = () => catena;
    catena.select = async () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } });
    catena.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { code: '57014', message: 'timeout' } }).then(ok);
    return catena;
  };
  (db.client as unknown as { from: (t: string) => unknown }).from = (t: string) => {
    const q = from(t);
    if (t !== 'orders') return q;
    return new Proxy(q, {
      get(obj, prop, recv) {
        if (prop !== 'update') return Reflect.get(obj, prop, recv);
        const update = (Reflect.get(obj, prop, recv) as (p: Record<string, unknown>) => unknown).bind(obj);
        return (p: Record<string, unknown>) => (finto.quotaCade && 'seller_payout_reversed_cents' in p ? timeout() : update(p));
      },
    });
  };
}

function prepara(ordine: Riga) {
  finto.db = creaFintoDatabase({
    orders: [{ ...ordine }],
    profiles: [
      { id: 'admin-1', role: 'admin' },
      { id: 'negozio', role: 'seller', store_name: 'Pane Quotidiano' },
      { id: 'cliente', role: 'buyer' },
    ],
    notifications: [],
    wallet_ledger: [],
  });
  finto.db.email.cliente = 'cliente@esempio.invalid';
  conLaQuotaCheCade(finto.db);
}

const avvisi = () => (finto.db.tabelle.notifications ?? []).filter((n) => n.user_id === 'admin-1');
const quotaNonTolta = () => avvisi().filter((n) => /quota del negozio non tolta/i.test(String(n.title)));

beforeEach(() => {
  delete process.env[VAR_CONTANTI_DA_STRIPE];
  finto.quotaCade = true;
});

describe('R04-005 — la quota del negozio che non si scrive dopo un rimborso parziale non passa in silenzio', () => {
  it('contanti da versare, reso di 11,50 €: niente «già tolti», e un avviso dice che i 9 € vanno tolti a mano', async () => {
    prepara(contanti);
    await refundOrder({ orderId: ORDINE, amountCents: 1150, reason: 'reso', idempotencyKey: 'return_r1', notifyBuyer: false });

    expect(finto.db.tabelle.orders[0].seller_payout_reversed_cents, 'il guasto della prova non ha preso la scrittura').toBe(0);
    const testi = avvisi().map((n) => `${n.title} ${n.body}`);
    expect(testi.some((t) => /già tolt/.test(t)), 'l avviso dice «già tolti» ma la quota non è scritta').toBe(false);
    expect(quotaNonTolta()).toHaveLength(1);
    expect(String(quotaNonTolta()[0].body)).toContain('9,00');
  });

  it('carta, bonifico non ancora partito, rimborso di 20 €: un avviso dice che il giro verserebbe il netto pieno', async () => {
    prepara(carta);
    await refundOrder({ orderId: ORDINE, amountCents: 2000, reason: 'reso', idempotencyKey: 'return_r2', notifyBuyer: false });

    expect(finto.db.tabelle.orders[0].seller_payout_reversed_cents).toBe(0);
    expect(quotaNonTolta()).toHaveLength(1);
    expect(String(quotaNonTolta()[0].body)).toContain('18,00');
  });

  it('rimborso solo in credito: il segno «wallet:<chiave>» non si scrive senza la quota, e l avviso parte', async () => {
    prepara(coiCrediti);
    await refundOrder({ orderId: ORDINE, amountCents: 1000, reason: 'reso', idempotencyKey: 'return_r3', notifyBuyer: false });

    expect(finto.db.tabelle.orders[0].seller_payout_reversed_cents).toBe(0);
    expect(String(finto.db.tabelle.orders[0].stripe_refund_id ?? ''), 'il segno dice «quota compresa» ma la quota non c è').not.toContain('wallet:return_r3');
    expect(quotaNonTolta()).toHaveLength(1);
  });

  it('senza guasto resta come prima: la quota si scrive e l avviso «non tolta» non parte', async () => {
    finto.quotaCade = false;
    prepara(contanti);
    await refundOrder({ orderId: ORDINE, amountCents: 1150, reason: 'reso', idempotencyKey: 'return_r4', notifyBuyer: false });

    expect(finto.db.tabelle.orders[0].seller_payout_reversed_cents).toBe(900);
    expect(quotaNonTolta()).toHaveLength(0);
    expect(avvisi().some((n) => /già tolt/.test(`${n.title} ${n.body}`))).toBe(true);
  });
});
