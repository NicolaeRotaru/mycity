import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { FintoDatabase, Riga } from './aiuti/finto-database-dei-rimborsi';
import { creaFintoDatabase } from './aiuti/finto-database-dei-rimborsi';

/**
 * Onda 3, R14-013 — Un rimborso pieno letto come HELD un attimo prima che Nicola segni il bonifico a
 * mano non dice la cosa sbagliata e non scrive sopra stati che non ha visto.
 *
 * Ordine in contanti di Pane Quotidiano da 23 € (al negozio 18 €), bonifico del lunedì ancora da fare
 * (HELD). Parte il rimborso pieno di un reclamo; mentre esce, Nicola preme «Bonifico fatto» (HELD →
 * PAID_MANUALLY, 18 € versati). La quota del negozio si scrive sull'ordine già pagato (la scrittura
 * condizionata se ne accorge e rilegge), ma l'avviso si sceglieva con lo stato letto all'inizio:
 * «18,00 € già tolti da Da versare, versa quello che c'è scritto», cioè non riprendere niente, su 18 €
 * appena versati al negozio per un ordine rimborsato tutto.
 *
 * La sorella con la carta: il giro dei bonifici registra e storna (REVERSED) mentre il rimborso pieno
 * esce; la scrittura degli stati, che filtrava solo sul rimborsato, ci scriveva sopra REFUNDED.
 */

const finto = vi.hoisted(() => ({ db: null as unknown as FintoDatabase, primaDellaQuota: null as null | (() => void), primaDelloStato: null as null | (() => void) }));

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => {
    const client = finto.db.client;
    return {
      ...client,
      from: (tabella: string) => {
        const q = client.from(tabella) as unknown as { update: (v: Riga) => unknown };
        if (tabella !== 'orders') return q;
        const update = q.update.bind(q);
        q.update = (v: Riga) => {
          // Quello che succede proprio prima di una scrittura precisa del rimborso.
          if ('seller_payout_reversed_cents' in v && finto.primaDellaQuota) {
            const f = finto.primaDellaQuota;
            finto.primaDellaQuota = null;
            f();
          }
          if ('payment_status' in v && 'payout_status' in v && finto.primaDelloStato) {
            const f = finto.primaDelloStato;
            finto.primaDelloStato = null;
            f();
          }
          return update(v);
        };
        return q;
      },
    };
  },
  getServerSupabase: async () => finto.db.client,
}));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({
    refunds: { create: vi.fn(async (p: { amount: number }) => ({ id: 're_1', amount: p.amount, status: 'succeeded' })) },
    transfers: { createReversal: vi.fn(async () => ({ id: 'trr_1' })) },
  }),
}));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: vi.fn(async () => {}) }));

import { refundOrder, VAR_CONTANTI_DA_STRIPE } from '@/lib/stripe/payout';

const ORDINE = 'c3d4e5f6-9999-4999-8999-999999999999';
const ordine = () => finto.db.tabelle.orders[0];
const titoli = () => (finto.db.tabelle.notifications ?? []).map((n) => String(n.title ?? ''));

function ordineInContanti(extra: Riga = {}): Riga {
  return {
    id: ORDINE, user_id: 'anna', seller_id: 'pane',
    total_price: 23, gross_total_cents: 2300, wallet_applied_cents: 0,
    seller_payout_cents: 1800, seller_payout_reversed_cents: 0, payout_status: 'HELD', payout_at: null,
    stripe_payment_intent: null, stripe_transfer_id: null, stripe_reversal_id: null, stripe_refund_id: null,
    refunded_amount_cents: 0, payment_method: 'cod',
    rider_id: null, rider_transfer_id: null, rider_payout_status: null, rider_payout_reversed_cents: 0,
    rider_fee_cents: 0, shipping_cost: 3,
    delivery_status: 'DELIVERED', delivered_at: new Date(Date.now() - 9 * 86_400_000).toISOString(),
    created_at: new Date(Date.now() - 10 * 86_400_000).toISOString(),
    payment_status: 'PAID', cash_confirmed_at: new Date(Date.now() - 9 * 86_400_000).toISOString(),
    internal_dispute_status: null,
    ...extra,
  };
}

function prepara(o: Riga) {
  finto.db = creaFintoDatabase({
    orders: [o],
    profiles: [
      { id: 'admin-1', role: 'admin' },
      { id: 'pane', role: 'seller', store_name: 'Pane Quotidiano' },
      { id: 'anna', role: 'buyer' },
    ],
    notifications: [],
  });
  finto.db.email.anna = 'anna@example.it';
}

/** «Bonifico fatto» (segna_bonifico_manuale, 916): HELD → PAID_MANUALLY col versato di quel momento. */
const nicolaSegnaIlBonifico = () => Object.assign(ordine(), { payout_status: 'PAID_MANUALLY', payout_at: new Date().toISOString() });

beforeEach(() => {
  delete process.env[VAR_CONTANTI_DA_STRIPE];
  finto.primaDellaQuota = null;
  finto.primaDelloStato = null;
  prepara(ordineInContanti());
});

describe('onda 3 · R14-013 — rimborso pieno e bonifico a mano segnato nello stesso momento', () => {
  it('IL CASO CHE ROMPEVA — il bonifico è segnato prima della quota: l avviso dice «riprendi 18,00 €», non «già tolti»', async () => {
    finto.primaDellaQuota = nicolaSegnaIlBonifico;

    await refundOrder({ orderId: ORDINE, amountCents: 2300, reason: 'reclamo', idempotencyKey: 'dispute_d1' });

    expect(Number(ordine().seller_payout_reversed_cents)).toBe(1800);
    expect(titoli().some((t) => t.includes('Riprendi') && t.includes('18,00')), 'nessun avviso dice di riprendere i 18 € appena versati').toBe(true);
    expect(titoli().some((t) => t.includes('già tolti')), 'l avviso dice a Nicola che non c è niente da riprendere').toBe(false);
    // Come per il bonifico trovato già segnato (R03-007): il rimborso pieno lo porta a REFUNDED, e la pagina
    // dei bonifici conta il versato in «Da recuperare» (contanti_da_recuperare, 916).
    expect(ordine().payout_status).toBe('REFUNDED');
  });

  it('il bonifico è segnato dopo la quota (già tolta da «Da versare»): l avviso «già tolti» resta giusto', async () => {
    finto.primaDelloStato = nicolaSegnaIlBonifico;

    await refundOrder({ orderId: ORDINE, amountCents: 2300, reason: 'reclamo', idempotencyKey: 'dispute_d1' });

    expect(titoli().some((t) => t.includes('già tolti'))).toBe(true);
    expect(titoli().some((t) => t.includes('Riprendi'))).toBe(false);
    expect(ordine().payout_status).toBe('REFUNDED');
  });

  it('IL CASO CHE ROMPEVA, con la carta — il giro storna tutto (REVERSED) mentre il rimborso pieno esce: REFUNDED non ci passa sopra', async () => {
    prepara(ordineInContanti({
      payment_method: 'card', stripe_payment_intent: 'pi_1', payout_status: 'PROCESSING', cash_confirmed_at: null,
    }));
    finto.primaDelloStato = () => Object.assign(ordine(), {
      payout_status: 'REVERSED', stripe_transfer_id: 'tr_9', stripe_reversal_id: 'trr_9', seller_payout_reversed_cents: 1800,
    });

    await refundOrder({ orderId: ORDINE, amountCents: 2300, reason: 'reclamo', idempotencyKey: 'dispute_d2' });

    expect(ordine().payment_status).toBe('REFUNDED');
    expect(ordine().payout_status, 'lo stato scritto dal giro (bonifico partito e ripreso) è stato cancellato').toBe('REVERSED');
  });

  it('controprova: nessuno tocca il bonifico — HELD diventa REFUNDED e l avviso è «già tolti»', async () => {
    await refundOrder({ orderId: ORDINE, amountCents: 2300, reason: 'reclamo', idempotencyKey: 'dispute_d1' });
    expect(ordine().payout_status).toBe('REFUNDED');
    expect(titoli().some((t) => t.includes('già tolti'))).toBe(true);
  });
});
