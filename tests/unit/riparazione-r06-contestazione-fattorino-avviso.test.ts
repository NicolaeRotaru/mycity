import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R06 — Contestazione aperta, lo storno del compenso del fattorino non riesce
 * (es. saldo del suo conto insufficiente). Prima finiva solo nel log: il gestore
 * terminava bene, Stripe non ripeteva e nessun amministratore lo sapeva. Adesso
 * resta un avviso agli amministratori, oltre al log.
 */

const state = vi.hoisted(() => ({
  ordini: [] as Array<Record<string, unknown>>,
  avvisi: [] as Array<{ titolo: string; testo: string }>,
  fattorinoFallisce: true,
  stornoFattorino: 0,
}));
const errori = vi.hoisted(() => [] as Array<{ msg: string; dati: unknown }>);

vi.mock('@/lib/logger', () => ({
  logger: {
    error: (msg: string, dati: unknown) => { errori.push({ msg, dati }); },
    warn: vi.fn(), info: vi.fn(), spesa: vi.fn(),
  },
}));
vi.mock('@/lib/stripe/payout', () => ({
  reverseOrderTransfer: async () => ({ reversalId: null, reversedCents: 0 }),
  reverseRiderTransfer: async () => {
    state.stornoFattorino += 1;
    if (state.fattorinoFallisce) throw new Error('insufficient_funds');
    return { reversalId: 'trr_r', reversedCents: 350 };
  },
}));
vi.mock('@/lib/stripe/webhook/comune', () => ({
  findOrdersForDispute: async () => state.ordini.map((o) => ({ ...o })),
  notifyAdmins: async (titolo: string, testo: string) => { state.avvisi.push({ titolo, testo }); return 'scritto'; },
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => ({
      update: () => ({
        eq: () => Promise.resolve({ error: null }),
        in: () => Promise.resolve({ error: null }),
      }),
    }),
  }),
}));

import { handleDisputeCreated } from '@/lib/stripe/webhook/dispute';

const contestazione = {
  id: 'dp_fatt', amount: 4000, charge: 'ch_1', payment_intent: 'pi_1', status: 'needs_response',
} as unknown as Parameters<typeof handleDisputeCreated>[0];

/** Ordine consegnato da 40 €, negozio non ancora pagato, fattorino già pagato 3,50 €. */
function ordine() {
  return {
    id: 'o1aaaaaa-0000-bbbb', dispute_status: null, payout_status: 'PENDING', stripe_transfer_id: null,
    seller_payout_cents: 3600, seller_payout_reversed_cents: 0, gross_total_cents: 4000, total_price: 40,
    rider_id: 'r1', rider_transfer_id: 'tr_r', rider_payout_status: 'TRANSFERRED', rider_payout_reversed_cents: 0,
    rider_fee_cents: 350, shipping_cost: 3.5,
  };
}

const avvisiSulFattorino = () => state.avvisi.filter((a) => /fattorino/i.test(`${a.titolo} ${a.testo}`));

beforeEach(() => {
  state.ordini = [ordine()];
  state.avvisi = [];
  state.fattorinoFallisce = true;
  state.stornoFattorino = 0;
  errori.length = 0;
});

describe('R06 — lo storno fallito del compenso del fattorino lascia un segnale', () => {
  it('storno al fattorino rifiutato: arriva un avviso agli amministratori con ordine e motivo', async () => {
    await handleDisputeCreated(contestazione);
    expect(state.stornoFattorino).toBe(1);
    const avvisi = avvisiSulFattorino();
    expect(avvisi).toHaveLength(1);
    expect(avvisi[0].testo).toContain('dp_fatt');
    expect(avvisi[0].testo).toContain('o1aaaaaa');
    expect(avvisi[0].testo).toContain('insufficient_funds');
    // Il log strutturato resta, con ordine e contestazione.
    const log = errori.find((x) => /rider|fattorino/i.test(x.msg));
    expect(log?.dati).toMatchObject({ orderId: 'o1aaaaaa-0000-bbbb', disputeId: 'dp_fatt' });
    // L'avviso del chargeback parte comunque, come prima.
    expect(state.avvisi.some((a) => a.titolo === 'Chargeback aperto')).toBe(true);
  });

  it('il gestore non lancia: la risposta del webhook resta la stessa', async () => {
    await expect(handleDisputeCreated(contestazione)).resolves.toBeUndefined();
  });

  it('storno al fattorino riuscito: nessun avviso sul fattorino', async () => {
    state.fattorinoFallisce = false;
    await handleDisputeCreated(contestazione);
    expect(avvisiSulFattorino()).toHaveLength(0);
  });
});
