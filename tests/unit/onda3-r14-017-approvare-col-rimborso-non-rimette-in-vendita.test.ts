import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { FintoDatabase, Riga } from './aiuti/finto-database-dei-rimborsi';
import { creaFintoDatabase } from './aiuti/finto-database-dei-rimborsi';

/**
 * Onda 3, R14-017 — Approvare un reso con il rimborso subito non rimette in vendita la merce prima che
 * torni al negozio.
 *
 * Giulia chiede il reso di una tovaglia da 40 € pagata con la carta, consegnata. Il negozio preme
 * «Approva» col rimborso da 40 €: il rimborso parte subito, l'ordine è rimborsato per intero. Prima
 * `refundOrder` leggeva la chiave `return_…` come «merce tornata» e rimetteva la tovaglia a scaffale
 * (restore_stock_for_order), mentre Giulia ce l'aveva ancora in casa: il sito la vendeva a un altro
 * cliente. Coi passi normali («merce ricevuta», poi «rimborsato») la merce torna come prima.
 */

const finto = vi.hoisted(() => ({ db: null as unknown as FintoDatabase, utente: 'giulia' }));

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => finto.db.client,
  getServerSupabase: async () => finto.db.client,
}));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({
    refunds: {
      create: async (p: { amount: number }) => ({ id: 're_1', amount: p.amount, status: 'succeeded', metadata: {} }),
      list: async () => ({ data: [], has_more: false }),
    },
    transfers: { createReversal: async () => ({ id: 'trr_1' }) },
  }),
}));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: vi.fn(async () => {}) }));
vi.mock('@/lib/api/middleware', () => {
  type Gestore = (ctx: { user: { id: string }; req: Request; params: Record<string, string> }) => unknown;
  return {
    withAuthRateLimit: (_o: unknown, handler: Gestore) =>
      async (req: Request, ctx?: { params?: Promise<Record<string, string>> }) =>
        handler({ user: { id: finto.utente }, req, params: (await ctx?.params) ?? {} }),
  };
});

import { POST as apriReso } from '@/app/api/returns/create/route';
import { POST as decidi } from '@/app/api/returns/[id]/decide/route';
import { POST as avanza } from '@/app/api/returns/[id]/avanza/route';

const ORDINE = 'a1b2c3d4-7777-4777-8777-777777777777';
type Rotta = (r: Request, c: unknown) => Promise<Response>;
const json = (corpo: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
const rimesseAScaffale = () => finto.db.rpc.filter((r) => r.nome === 'restore_stock_for_order');

function conLaCarta(): Riga {
  return {
    id: ORDINE, user_id: 'giulia', seller_id: 'negozio',
    total_price: 40, gross_total_cents: 4000, wallet_applied_cents: 0,
    seller_payout_cents: 3600, seller_payout_reversed_cents: 0, payout_status: 'TRANSFERRED',
    stripe_payment_intent: 'pi_1', stripe_transfer_id: 'tr_1', stripe_reversal_id: null, stripe_refund_id: null,
    refunded_amount_cents: 0, payment_method: 'card',
    rider_id: null, rider_transfer_id: null, rider_payout_status: null, rider_payout_reversed_cents: 0,
    rider_fee_cents: 0, shipping_cost: 0,
    delivery_status: 'DELIVERED', delivered_at: new Date(Date.now() - 86_400_000).toISOString(),
    created_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    payment_status: 'PAID', cash_confirmed_at: null, internal_dispute_status: null,
    cash_photo_url: null, delivery_photo_url: null, cash_signature_url: null,
  };
}

beforeEach(() => {
  finto.utente = 'giulia';
  finto.db = creaFintoDatabase({
    orders: [conLaCarta()],
    returns: [],
    order_items: [],
    disputes: [],
    profiles: [{ id: 'admin-1', role: 'admin' }, { id: 'negozio', role: 'seller' }, { id: 'giulia', role: 'buyer' }],
    notifications: [],
    cod_reconciliations: [],
  });
  finto.db.email.giulia = 'giulia.bianchi@example.it';
});

async function apri(): Promise<string> {
  const aperto = await (apriReso as unknown as Rotta)(
    new Request('http://localhost/api/returns/create', json({ orderId: ORDINE, reason: 'DAMAGED', description: 'Arrivata macchiata, non si può usare' })),
    undefined,
  );
  expect(aperto.status).toBe(201);
  finto.utente = 'negozio';
  return (await aperto.json()).id as string;
}

describe('onda 3 · R14-017 — approvare col rimborso subito non rimette in vendita la merce', () => {
  it('IL CASO CHE ROMPEVA — «Approva» con 40 € su un ordine da 40 €: rimborsato, ma la tovaglia non torna a scaffale', async () => {
    const id = await apri();
    const deciso = await (decidi as unknown as Rotta)(
      new Request('http://localhost/x', json({ decision: 'APPROVED', refundAmountCents: 4000 })),
      { params: Promise.resolve({ id }) },
    );
    expect(deciso.status).toBe(200);
    expect(finto.db.tabelle.orders[0].payment_status).toBe('REFUNDED');
    expect(rimesseAScaffale(), 'la merce torna in vendita mentre il cliente ce l ha ancora').toHaveLength(0);
  });

  it('controprova: coi passi normali («merce ricevuta», poi «rimborsato») la merce torna a scaffale', async () => {
    const id = await apri();
    const passo = (corpo: Record<string, unknown>) =>
      (avanza as unknown as Rotta)(new Request('http://localhost/x', json(corpo)), { params: Promise.resolve({ id }) });
    expect((await (decidi as unknown as Rotta)(new Request('http://localhost/x', json({ decision: 'APPROVED' })), { params: Promise.resolve({ id }) })).status).toBe(200);
    expect((await passo({ stato: 'RECEIVED' })).status).toBe(200);
    expect((await passo({ stato: 'REFUNDED', refundAmountCents: 4000 })).status).toBe(200);
    expect(rimesseAScaffale()).toHaveLength(1);
  });
});
