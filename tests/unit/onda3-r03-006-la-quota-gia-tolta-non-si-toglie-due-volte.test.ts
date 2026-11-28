import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { FintoDatabase, Riga } from './aiuti/finto-database-dei-rimborsi';
import { creaFintoDatabase } from './aiuti/finto-database-dei-rimborsi';
import { nettoDopoStorni } from '@/lib/guadagni/negozio';

/**
 * Onda 3, R03-006 — Un rimborso arrivato prima del bonifico del lunedì: l'avviso non fa togliere al
 * negozio la sua quota una seconda volta.
 *
 * Ordine in contanti di Pane Quotidiano da 23 € (al negozio 18 €), rimessa confermata e bonifico del
 * lunedì ancora da fare (HELD: dalla migrazione 916 un bonifico fatto si segna, e l'ordine diventa
 * PAID_MANUALLY). Un reso parziale di 11,50 € toglie 9 € di quota: il sito li scrive sull'ordine, e
 * «Da versare lunedì» della pagina dei bonifici (netto meno quote, `nettoDopoStorni`) scende da 18 € a
 * 9 €. Prima l'avviso diceva comunque «💶 Togli 9,00 € dal prossimo bonifico a Pane Quotidiano»: chi lo
 * seguiva versava 0 € invece di 9 €, e il negozio perdeva la sua parte. Il bonifico già fatto e segnato
 * ha il suo avviso, «riprendi» (onda3-r03-007).
 */

const finto = vi.hoisted(() => ({ db: null as unknown as FintoDatabase }));

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => finto.db.client,
  getServerSupabase: async () => finto.db.client,
}));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({
    refunds: { create: vi.fn(async () => ({ id: 're_1' })) },
    transfers: { createReversal: vi.fn(async () => ({ id: 'trr_1' })) },
  }),
}));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: vi.fn(async () => {}) }));

import { refundOrder, VAR_CONTANTI_DA_STRIPE } from '@/lib/stripe/payout';

const ORDINE = 'd4e5f6a7-9999-4999-8999-999999999999';

const daVersare: Riga = {
  id: ORDINE, user_id: 'anna', seller_id: 'pane',
  total_price: 23, gross_total_cents: 2300, wallet_applied_cents: 0,
  seller_payout_cents: 1800, seller_payout_reversed_cents: 0, payout_status: 'HELD',
  stripe_payment_intent: null, stripe_transfer_id: null, stripe_reversal_id: null, stripe_refund_id: null,
  refunded_amount_cents: 0, payment_method: 'cod',
  rider_id: null, rider_transfer_id: null, rider_payout_status: null, rider_payout_reversed_cents: 0,
  rider_fee_cents: 0, shipping_cost: 3,
  delivery_status: 'DELIVERED', delivered_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  created_at: new Date(Date.now() - 4 * 86_400_000).toISOString(),
  payment_status: 'PAID', cash_confirmed_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  internal_dispute_status: null,
};

beforeEach(() => {
  delete process.env[VAR_CONTANTI_DA_STRIPE];
  finto.db = creaFintoDatabase({
    orders: [{ ...daVersare }],
    profiles: [
      { id: 'admin-1', role: 'admin' },
      { id: 'pane', role: 'seller', store_name: 'Pane Quotidiano' },
      { id: 'anna', role: 'buyer' },
    ],
    notifications: [],
  });
  finto.db.email.anna = 'anna@example.it';
});

// Gli avvisi della quota del negozio: dal giro 3 dell'onda 3 i titoli non cominciano più con «💶»
// (CUC-R06-010), e si riconoscono dall'inizio della frase. «Togli» è la frase vecchia, sbagliata: se torna,
// la prova la vede.
const avvisiDellaQuota = () =>
  (finto.db.tabelle.notifications ?? []).filter((n) => {
    const titolo = String(n.title ?? '').replace(/^💶\s*/u, '');
    return titolo.includes('Pane Quotidiano') && /^(Riprendi|Rimborso su un contante|Togli)\b/.test(titolo);
  });

describe('onda 3 · R03-006 — la quota già tolta da «Da versare» non si toglie due volte', () => {
  it('IL CASO CHE ROMPEVA — reso di 11,50 € su un contante da versare: l avviso non dice «togli 9 € dal prossimo bonifico»', async () => {
    await refundOrder({ orderId: ORDINE, amountCents: 1150, reason: 'reso', idempotencyKey: 'return_r1', notifyBuyer: true });

    // Quello che la pagina dei bonifici dirà di versare per questo ordine: il netto meno la quota.
    const ordine = finto.db.tabelle.orders[0];
    expect(nettoDopoStorni(ordine as never), 'la quota non è stata tolta da «Da versare»').toBe(900);

    const avvisi = avvisiDellaQuota();
    expect(avvisi, 'l avviso della quota non è partito').toHaveLength(1);
    const testo = `${avvisi[0].title} ${avvisi[0].body}`;
    expect(testo, 'l avviso fa togliere la quota una seconda volta').not.toMatch(/Togli 9,00\s€ dal prossimo bonifico/);
    expect(testo).toContain('già tolt');
    expect(testo).toContain('9,00');
    // Il caso che il sito non vede (pagato a mano senza segnarlo) resta detto.
    expect(String(avvisi[0].body)).toContain('Bonifico fatto');
  });
});
