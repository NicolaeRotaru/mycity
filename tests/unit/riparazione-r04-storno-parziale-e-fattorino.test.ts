import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoDatabase, type FintoDatabase, type Riga } from './aiuti/finto-database-dei-pagamenti';

/**
 * R04-006 — `transfer.reversed`: lo storno PARZIALE e lo storno del compenso del FATTORINO non li provava
 * nessuno.
 *
 * Il gestore (lib/stripe/webhook/trasferimenti.ts, `handleTransferReversed`) decide in tre punti: uno storno
 * parziale lascia il bonifico com'è; uno totale scrive REVERSED sul bonifico al negozio; uno totale scrive
 * REVERSED anche sul compenso del fattorino, se è il suo bonifico. Le prove del webhook mandavano solo storni
 * totali (amount = amount_reversed) e solo sul bonifico al negozio: spegnendo la guardia del parziale, o
 * puntando la scrittura del fattorino sul nulla, restavano tutte verdi. Il danno di un parziale preso per
 * totale: l'ordine passa a REVERSED, e lo storno successivo (`reverseOrderTransfer` parte solo da
 * TRANSFERRED) non riprende più il resto.
 *
 * La rotta VERA del webhook e il gestore VERO, col database finto dei pagamenti. Dati finti.
 */

process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';

const stato: { db: FintoDatabase; evento: { id: string; type: string; data: { object: Record<string, unknown> } } } = {
  db: fintoDatabase(),
  evento: { id: 'evt_x', type: 'noop', data: { object: {} } },
};

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/analytics/server', () => ({ contaAcquisto: vi.fn(async () => {}), analyticsConsentita: vi.fn(async () => false) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => ({ webhooks: { constructEvent: () => stato.evento } }),
  isStripeConfigured: () => true,
  computeOrderSplit: () => ({ subtotalCents: 0, applicationFeeCents: 0, sellerPayoutCents: 0 }),
}));

import { POST } from '@/app/api/stripe/webhook/route';

function storno(id: string, transferId: string, amount: number, amountReversed: number): Promise<Response> {
  stato.evento = { id, type: 'transfer.reversed', data: { object: { id: transferId, amount, amount_reversed: amountReversed } } };
  return POST(
    new Request('http://localhost/api/stripe/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=ok' },
      body: '{}',
    }) as never,
  );
}

/** Carta da 50 € da Pane Quotidiano: 45 € già girati al negozio, 3 € al fattorino. */
function ordine(extra: Riga = {}): Riga {
  return {
    id: 'o1', seller_id: 's1', total_price: 50, gross_total_cents: 5000,
    payment_method: 'card', payment_status: 'PARTIALLY_REFUNDED', delivery_status: 'DELIVERED',
    payout_status: 'TRANSFERRED', stripe_transfer_id: 'tr_negozio', stripe_reversal_id: null,
    seller_payout_cents: 4500, seller_payout_reversed_cents: 0,
    rider_id: 'r1', rider_transfer_id: 'tr_fattorino', rider_payout_status: 'TRANSFERRED', rider_payout_reversed_cents: 0, rider_fee_cents: 300,
    ...extra,
  };
}

const lOrdine = () => stato.db.tabelle.orders.find((r) => r.id === 'o1');

beforeEach(() => {
  stato.db = fintoDatabase({
    orders: [ordine()],
    profiles: [{ id: 'admin1', role: 'admin' }],
    notifications: [],
    stripe_event_log: [],
  });
  stato.db.predefiniti.stripe_event_log = { processed: false, processed_at: null };
  stato.db.unici.stripe_event_log = [['event_id']];
});

describe('R04-006 — transfer.reversed decide fra parziale e totale, e fra negozio e fattorino', () => {
  it('storno parziale (18 € su 45): il bonifico resta TRANSFERRED; lo storno che arriva al totale lo porta a REVERSED', async () => {
    expect((await storno('evt_parziale', 'tr_negozio', 4500, 1800)).status).toBe(200);
    expect(lOrdine()?.payout_status, 'uno storno parziale preso per totale: il resto non si riprende più').toBe('TRANSFERRED');

    expect((await storno('evt_totale', 'tr_negozio', 4500, 4500)).status).toBe(200);
    expect(lOrdine()?.payout_status).toBe('REVERSED');
    // Il compenso del fattorino è un altro bonifico: non si tocca.
    expect(lOrdine()?.rider_payout_status).toBe('TRANSFERRED');
  });

  it('storno totale del compenso del fattorino (3 €): il compenso diventa REVERSED, il bonifico al negozio non cambia', async () => {
    expect((await storno('evt_fattorino', 'tr_fattorino', 300, 300)).status).toBe(200);
    expect(lOrdine()?.rider_payout_status, 'lo storno del compenso fatto dal pannello Stripe resta «versato»').toBe('REVERSED');
    expect(lOrdine()?.payout_status).toBe('TRANSFERRED');
  });

  it('storno parziale del compenso del fattorino: resta TRANSFERRED', async () => {
    expect((await storno('evt_fattorino_parziale', 'tr_fattorino', 300, 100)).status).toBe(200);
    expect(lOrdine()?.rider_payout_status).toBe('TRANSFERRED');
  });
});
