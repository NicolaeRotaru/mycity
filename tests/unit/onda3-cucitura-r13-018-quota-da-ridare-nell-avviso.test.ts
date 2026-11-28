import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoDatabase, type FintoDatabase, type Riga } from './aiuti/finto-database-dei-pagamenti';

/**
 * Onda 3 · CUC-R13-018 — Se la banca respinge un rimborso parziale su un ordine col bonifico già
 * partito, al negozio resta tolta la sua quota.
 *
 * Il piano del rimborso respinto (R31-014) calcola già quanto va ridato a mano al negozio, ma la frase
 * non arrivava nell'avviso agli amministratori: l'avviso diceva solo «il bonifico non era da rimettere
 * in coda», e lo storno restava tolto senza che nessuno lo leggesse.
 *
 * Qui gira il gestore VERO dell'avviso Stripe (handleRefundUpdated), su un database finto che applica
 * i filtri come PostgREST.
 */

const stato: { db: FintoDatabase } = { db: fintoDatabase() };

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => { throw new Error('Stripe non va chiamato per un rimborso respinto'); },
  isStripeConfigured: () => true,
}));

import { handleRefundUpdated } from '@/lib/stripe/webhook/rimborsi';

function ordine(extra: Riga): Riga {
  return {
    id: 'o1',
    total_price: 20,
    gross_total_cents: 2000,
    seller_payout_cents: 1620,
    payment_status: 'PARTIALLY_REFUNDED',
    payout_status: 'TRANSFERRED',
    stripe_payment_intent: 'pi_1',
    stripe_transfer_id: 'tr_1',
    stripe_reversal_id: 'trr_1',
    refunded_amount_cents: 240,
    seller_payout_reversed_cents: 194,
    payout_tentativo: 0,
    stripe_refund_id: 're_parziale',
    internal_dispute_status: null,
    ...extra,
  };
}

const respinto = (id: string, centesimi: number) =>
  ({ id, amount: centesimi, status: 'failed', payment_intent: 'pi_1', metadata: { order_id: 'o1' } }) as unknown as Parameters<typeof handleRefundUpdated>[0];

const avvisi = () => stato.db.tabelle.notifications!.filter((n) => n.title === 'Rimborso rifiutato dalla banca');
const testo = (n: Riga) => String(n.body).replace(/ /g, ' ');

beforeEach(() => {
  stato.db = fintoDatabase({ orders: [], profiles: [{ id: 'admin1', role: 'admin' }], notifications: [] });
});

describe('CUC-R13-018 · la quota del negozio da ridare a mano arriva nell’avviso', () => {
  it('IL CASO DELLA VOCE — rimborso parziale respinto, bonifico TRANSFERRED con 1,94 € stornati: l’avviso dice quanto ridare e a quale ordine', async () => {
    stato.db.tabelle.orders = [ordine({})];
    await handleRefundUpdated(respinto('re_parziale', 240));

    expect(avvisi()).toHaveLength(1);
    const corpo = testo(avvisi()[0]);
    expect(corpo).toContain('va ridata a mano al negozio (ordine o1: 1,94 €)');
    expect(corpo).toMatch(/non la riaccredita da solo/);
    // Lo storno registrato non si tocca: il riaccredito automatico resta escluso (R31-014).
    const riga = stato.db.tabelle.orders!.find((r) => r.id === 'o1')!;
    expect(riga).toMatchObject({ seller_payout_reversed_cents: 194, payout_status: 'TRANSFERRED', refunded_amount_cents: 0 });
  });

  it('bonifico ancora da fare: la quota torna nel bonifico, l’avviso non chiede di ridare niente a mano', async () => {
    stato.db.tabelle.orders = [ordine({ payout_status: 'HELD', stripe_transfer_id: null, stripe_reversal_id: null })];
    await handleRefundUpdated(respinto('re_parziale', 240));

    expect(avvisi()).toHaveLength(1);
    expect(testo(avvisi()[0])).not.toMatch(/ridata a mano/);
  });
});
