import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { FintoDatabase, Guasti, Riga } from './aiuti/finto-database-dei-rimborsi';
import { creaFintoDatabase } from './aiuti/finto-database-dei-rimborsi';

/**
 * Ondata 2 (Nicola, 2/12/2026) — Un rimborso arrivato dopo il bonifico del lunedì diventa un debito del negozio.
 *
 * Ordine in contanti di Pane Quotidiano da 23 € (al negozio 18 €). Lunedì Nicola fa il bonifico e lo segna
 * «Bonifico fatto» (PAID_MANUALLY). Martedì un reso da 11,50 € rimborsa la cliente: la parte del negozio,
 * 9 €, è già nel bonifico partito. Prima si scriveva solo sull'ordine, come se il bonifico fosse da fare:
 * nessun bonifico la toglieva e il negozio non la vedeva. Adesso è una riga fra i debiti del negozio
 * (999zl), una per rimborso, e l'avviso agli amministratori lo dice. Senza la tabella il rimborso va
 * avanti lo stesso e l'avviso dice che il debito non è scritto.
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

function contante(extra: Riga = {}): Riga {
  return {
    id: ORDINE, user_id: 'anna', seller_id: 'pane',
    total_price: 23, gross_total_cents: 2300, wallet_applied_cents: 0,
    seller_payout_cents: 1800, seller_payout_reversed_cents: 0, payout_status: 'PAID_MANUALLY',
    payout_at: new Date(Date.now() - 1 * 86_400_000).toISOString(),
    stripe_payment_intent: null, stripe_transfer_id: null, stripe_reversal_id: null, stripe_refund_id: null,
    refunded_amount_cents: 0, payment_method: 'cod',
    rider_id: null, rider_transfer_id: null, rider_payout_status: null, rider_payout_reversed_cents: 0,
    rider_fee_cents: 0, shipping_cost: 3,
    delivery_status: 'DELIVERED', delivered_at: new Date(Date.now() - 8 * 86_400_000).toISOString(),
    created_at: new Date(Date.now() - 9 * 86_400_000).toISOString(),
    payment_status: 'PAID', cash_confirmed_at: new Date(Date.now() - 8 * 86_400_000).toISOString(),
    internal_dispute_status: null,
    ...extra,
  };
}

function preparaDatabase(ordine: Riga, guasti: Guasti = {}) {
  finto.db = creaFintoDatabase(
    {
      orders: [ordine],
      profiles: [
        { id: 'admin-1', role: 'admin' },
        { id: 'pane', role: 'seller', store_name: 'Pane Quotidiano' },
        { id: 'anna', role: 'buyer' },
      ],
      notifications: [],
    },
    guasti,
  );
  finto.db.email.anna = 'anna@example.it';
}

const debiti = () => finto.db.tabelle.debiti_dei_negozi ?? [];
const daRiprendere = () =>
  (finto.db.tabelle.notifications ?? []).filter((n) => String(n.title ?? '').includes('Riprendi'));

const resoDelMartedi = () =>
  refundOrder({ orderId: ORDINE, amountCents: 1150, reason: 'reso', idempotencyKey: 'return_r1', notifyBuyer: true });

beforeEach(() => {
  delete process.env[VAR_CONTANTI_DA_STRIPE];
  preparaDatabase(contante());
});

describe('ondata 2 — rimborso dopo il bonifico del lunedì: il debito del negozio è scritto e si vede', () => {
  it('IL CASO CHE ROMPEVA — bonifico partito lunedì, reso martedì: 9,00 € fra i debiti di Pane Quotidiano, una volta', async () => {
    await resoDelMartedi();
    expect(debiti(), 'il debito del negozio non è scritto da nessuna parte che il negozio veda').toHaveLength(1);
    expect(debiti()[0]).toMatchObject({ seller_id: 'pane', order_id: ORDINE, chiave: 'return_r1', importo_cents: 900 });

    const avvisi = daRiprendere();
    expect(avvisi).toHaveLength(1);
    expect(avvisi[0].user_id).toBe('admin-1');
    expect(String(avvisi[0].body)).toContain('fra i debiti di Pane Quotidiano');
    expect(String(avvisi[0].body)).toContain('Il prossimo bonifico non la toglie da solo');
    // 3/12/2026 — Nessuna pagina del negozio mostra ancora i debiti: l'avviso non deve dire a Nicola che il negozio li vede.
    expect(String(avvisi[0].body)).not.toContain('il negozio la vede');
    expect(String(avvisi[0].body)).toContain('nessuna pagina del negozio');

    // Lo stesso rimborso ripreso con la stessa chiave non scrive un secondo debito.
    await resoDelMartedi().catch(() => {});
    expect(debiti(), 'ripreso con la stessa chiave, il debito è scritto due volte').toHaveLength(1);
  });

  it('prima della migrazione 999zl (tabella assente): il rimborso arriva al cliente e Nicola sa che il debito non è scritto', async () => {
    preparaDatabase(contante(), { tabelleMancanti: ['debiti_dei_negozi'] });
    await expect(resoDelMartedi()).resolves.toBeDefined();
    expect(Number(finto.db.tabelle.orders[0].refunded_amount_cents)).toBe(1150);

    const avvisi = daRiprendere();
    expect(avvisi).toHaveLength(1);
    expect(String(avvisi[0].body)).toContain('il debito di Pane Quotidiano NON è stato scritto');
    expect(String(avvisi[0].body)).toContain('9,00');
  });

  it('controprova: un contante ancora da versare (HELD) non è un debito, la quota si toglie da «Da versare»', async () => {
    preparaDatabase(contante({ payout_status: 'HELD', payout_at: null }));
    await resoDelMartedi();
    expect(debiti()).toHaveLength(0);
    expect(Number(finto.db.tabelle.orders[0].seller_payout_reversed_cents)).toBe(900);
  });
});
