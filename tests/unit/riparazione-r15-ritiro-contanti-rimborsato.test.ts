import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { FintoDatabase, Riga } from './aiuti/finto-database-dei-rimborsi';
import { creaFintoDatabase } from './aiuti/finto-database-dei-rimborsi';

/**
 * R15-003 — Un ritiro pagato in contanti al banco e poi rimborsato: i soldi si riprendono dal negozio.
 *
 * Sabato Giulia ritira 20 € di pane da Pane Quotidiano e paga in contanti al banco (CASH_IN_STORE: il forno ha
 * in cassa tutti i 20 €, al forno ne spettano 18, a MyCity 2 di commissione, da regolare il lunedì). Lunedì un
 * reclamo si chiude col rimborso: il bonifico alla cliente lo fa Nicola. Prima la quota del forno si scriveva
 * solo sull'ordine, nessun avviso partiva e la 916 toglieva il ritiro rimborsato dal conto del lunedì: il forno
 * teneva i 20 € e MyCity li perdeva. Adesso, come per il bonifico a mano già fatto, la cifra si scrive fra i
 * debiti del negozio (999zl) e gli amministratori ricevono «Riprendi X da Pane Quotidiano».
 *
 * Quanto: con la commissione ancora da regolare (payout_at vuoto) il forno ha in cassa proprio i contanti che
 * Nicola restituisce (merce più commissione della parte rimborsata); con la commissione già regolata (payout_at
 * scritto dal «Bonifico fatto») MyCity la commissione l'ha già presa, e si riprende la quota del forno.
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

const ORDINE = 'a1b2c3d4-1503-4503-8503-150315031503';
const SABATO = '2026-12-05T10:30:00.000Z';
const LUNEDI = '2026-12-07T09:00:00.000Z';

function ritiroAlBanco(extra: Riga = {}): Riga {
  return {
    id: ORDINE, user_id: 'giulia', seller_id: 'pane',
    total_price: 20, gross_total_cents: 2000, wallet_applied_cents: 0,
    application_fee_cents: 200, seller_payout_cents: 1800, seller_payout_reversed_cents: 0,
    payout_status: 'CASH_IN_STORE', payout_at: null, pickup_in_store: true,
    stripe_payment_intent: null, stripe_transfer_id: null, stripe_reversal_id: null, stripe_refund_id: null,
    refunded_amount_cents: 0, payment_method: 'cod',
    rider_id: null, rider_transfer_id: null, rider_payout_status: null, rider_payout_reversed_cents: 0,
    rider_fee_cents: 0, shipping_cost: 0,
    delivery_status: 'DELIVERED', delivered_at: SABATO, created_at: '2026-12-05T09:00:00.000Z',
    payment_status: 'PAID', cash_confirmed_at: null,
    internal_dispute_status: null,
    ...extra,
  };
}

function preparaDatabase(ordine: Riga) {
  finto.db = creaFintoDatabase({
    orders: [ordine],
    profiles: [
      { id: 'admin-1', role: 'admin' },
      { id: 'pane', role: 'seller', store_name: 'Pane Quotidiano' },
      { id: 'giulia', role: 'buyer' },
    ],
    notifications: [],
  });
  finto.db.email.giulia = 'giulia@example.it';
}

const debiti = () => finto.db.tabelle.debiti_dei_negozi ?? [];
const daRiprendere = () =>
  (finto.db.tabelle.notifications ?? []).filter((n) => String(n.title ?? '').includes('Riprendi'));

const rimborso = (amountCents: number, idempotencyKey = 'dispute_reclamo_1') =>
  refundOrder({ orderId: ORDINE, amountCents, reason: 'reclamo', idempotencyKey, notifyBuyer: true });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(LUNEDI));
  delete process.env[VAR_CONTANTI_DA_STRIPE];
  preparaDatabase(ritiroAlBanco());
});

afterEach(() => {
  vi.useRealTimers();
});

describe('R15-003 — ritiro pagato in contanti al banco e poi rimborsato: i soldi si riprendono dal negozio', () => {
  it('IL CASO CHE ROMPEVA — rimborso pieno di 20 €: 20 € (18 di merce, 2 di commissione) fra i debiti del forno, e l avviso', async () => {
    const esito = await rimborso(2000);
    expect(esito.bonificoCents, 'il bonifico alla cliente lo fa Nicola').toBe(2000);

    expect(debiti(), 'nessuno riprende al forno i 20 € che ha in cassa').toHaveLength(1);
    expect(debiti()[0]).toMatchObject({ seller_id: 'pane', order_id: ORDINE, chiave: 'dispute_reclamo_1', importo_cents: 2000 });

    const avvisi = daRiprendere();
    expect(avvisi, 'agli amministratori nessun avviso di riprendere i soldi dal forno').toHaveLength(1);
    expect(avvisi[0].user_id).toBe('admin-1');
    expect(String(avvisi[0].title)).toContain('20,00');
    expect(String(avvisi[0].title)).toContain('Pane Quotidiano');
    expect(String(avvisi[0].body)).toContain('contanti al banco');
    expect(String(avvisi[0].body)).toContain('fra i debiti di Pane Quotidiano');
    // Sul ritiro non c'è nessun bonifico al negozio: l'avviso non deve dire che è partito.
    expect(String(avvisi[0].body)).not.toContain('Bonifico fatto');

    // Lo stesso rimborso ripreso con la stessa chiave non scrive un secondo debito né un secondo avviso.
    await rimborso(2000).catch(() => {});
    expect(debiti()).toHaveLength(1);
    expect(daRiprendere()).toHaveLength(1);
  });

  it('rimborso parziale di 10 €: 10 € fra i debiti (9 di merce, 1 di commissione della parte rimborsata)', async () => {
    await rimborso(1000);
    expect(debiti()).toHaveLength(1);
    expect(debiti()[0]).toMatchObject({ order_id: ORDINE, importo_cents: 1000 });
    expect(daRiprendere()).toHaveLength(1);
    expect(String(daRiprendere()[0].title)).toContain('10,00');
    // La quota del forno resta scritta sull'ordine, come prima.
    expect(Number(finto.db.tabelle.orders[0].seller_payout_reversed_cents)).toBe(900);
  });

  it('ritiro con la commissione già regolata dal «Bonifico fatto»: si riprende la quota del forno, 18 €', async () => {
    preparaDatabase(ritiroAlBanco({ payout_at: '2026-12-07T08:00:00.000Z' }));
    await rimborso(2000);
    expect(debiti()).toHaveLength(1);
    expect(debiti()[0]).toMatchObject({ order_id: ORDINE, importo_cents: 1800 });
    expect(String(daRiprendere()[0]?.title)).toContain('18,00');
  });

  it('controprova: un contante consegnato e ancora da versare (HELD) non diventa un debito', async () => {
    preparaDatabase(ritiroAlBanco({ payout_status: 'HELD', pickup_in_store: false, cash_confirmed_at: SABATO }));
    await rimborso(1000);
    expect(debiti()).toHaveLength(0);
    expect(daRiprendere()).toHaveLength(0);
  });
});
