import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoDatabase, type FintoDatabase, type Riga } from './aiuti/finto-database-dei-pagamenti';

/**
 * 28/11/2026 (onda 3, R18-014) — IL COMPENSO DEL FATTORINO PARTE SOLO A CONSEGNA FATTA, E UNA VOLTA.
 *
 * Sul bonifico al NEGOZIO i due controlli («solo a consegna avvenuta» e il turno atomico) hanno le loro
 * prove (il-bonifico-al-negozio-parte-solo-a-consegna-e-una-volta). Sulla funzione gemella del
 * fattorino, `releaseRiderPayout`, togliere il controllo «consegnato» lasciava verde tutta la suite: la
 * difesa reggeva solo perché il giro dei bonifici filtra già DELIVERED. Qui le due difese stanno in
 * piedi da sole, chiamando la funzione direttamente (come la chiamerebbe un giro riscritto):
 *  ① un ordine non consegnato (ritirato, in consegna, annullato) non paga il fattorino;
 *  ② un turno già preso da un altro giro (PROCESSING) o un compenso già chiuso non paga una seconda volta.
 * Il database finto applica davvero i filtri delle scritture (tests/unit/aiuti/finto-database-dei-pagamenti.ts).
 */

const stato: { db: FintoDatabase; bonifici: number[] } = { db: fintoDatabase({}), bonifici: [] };

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({
    transfers: {
      create: async (p: { amount: number }) => {
        stato.bonifici.push(p.amount);
        return { id: `tr_${stato.bonifici.length}` };
      },
      list: async () => ({ data: [] }),
    },
  }),
}));

import { releaseRiderPayout } from '@/lib/stripe/payout';

const ordine = () => stato.db.tabelle.orders!.find((r) => r.id === 'o1')!;

function ordineConCarta(extra: Riga = {}): Riga {
  return {
    id: 'o1', seller_id: 'negozio1', rider_id: 'fattorino1',
    delivery_status: 'DELIVERED', payment_method: 'card', delivered_at: '2026-11-28T08:00:00.000Z',
    rider_payout_status: null, rider_fee_cents: 390, shipping_cost: 3.9, rider_payout_tentativo: 0,
    rider_payout_claimed_at: null, stripe_charge_id: 'ch_1', stripe_transfer_group: 'order_o1',
    total_price: 27.9, pickup_in_store: false, cash_confirmed_at: null,
    ...extra,
  };
}

beforeEach(() => {
  stato.bonifici = [];
  stato.db = fintoDatabase({
    orders: [ordineConCarta()],
    profiles: [{ id: 'fattorino1', stripe_account_id: 'acct_fattorino', stripe_payouts_enabled: true }],
  });
});

describe('R18-014 · il compenso del fattorino, chiamato direttamente', () => {
  it.each(['PICKED_UP', 'OUT_FOR_DELIVERY', 'CANCELED', 'ACCEPTED'])(
    'ordine %s: NOT_DELIVERED, nessun bonifico, stato del compenso intatto',
    async (consegna) => {
      Object.assign(ordine(), { delivery_status: consegna });
      const esito = await releaseRiderPayout('o1');
      expect(esito).toMatchObject({ ok: false, code: 'NOT_DELIVERED' });
      expect(stato.bonifici, 'il fattorino pagato per un ordine non consegnato').toEqual([]);
      expect(ordine().rider_payout_status).toBeNull();
    },
  );

  it.each(['PROCESSING', 'CASH_WITHHELD', 'REVERSED'])(
    'compenso già in mano a un altro giro o chiuso (%s): BAD_STATE e nessun secondo bonifico',
    async (compenso) => {
      Object.assign(ordine(), { rider_payout_status: compenso, rider_payout_claimed_at: '2026-11-28T09:59:00.000Z' });
      const esito = await releaseRiderPayout('o1');
      expect(esito).toMatchObject({ ok: false, code: 'BAD_STATE' });
      expect(stato.bonifici, 'un secondo bonifico sullo stesso compenso').toEqual([]);
      expect(ordine().rider_payout_status).toBe(compenso);
    },
  );

  it('due giri insieme sullo stesso ordine: un bonifico solo', async () => {
    const [a, b] = await Promise.all([releaseRiderPayout('o1'), releaseRiderPayout('o1')]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(stato.bonifici).toEqual([390]);
    expect(ordine().rider_payout_status).toBe('TRANSFERRED');
  });

  it('controprova: consegnato e compenso libero, il bonifico parte una volta', async () => {
    const esito = await releaseRiderPayout('o1');
    expect(esito.ok).toBe(true);
    expect(stato.bonifici).toEqual([390]);
    expect(ordine().rider_payout_status).toBe('TRANSFERRED');
  });
});
