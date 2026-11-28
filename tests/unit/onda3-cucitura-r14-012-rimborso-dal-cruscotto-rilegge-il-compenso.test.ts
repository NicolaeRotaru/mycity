import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * CUC-R14-012 — il rimborso pieno fatto dal cruscotto Stripe (`charge.refunded`) riprendeva il
 * compenso del fattorino guardando la riga letta all'inizio. Se in quel momento il giro lo stava
 * versando (PROCESSING) e scriveva TRANSFERRED prima che il webhook scrivesse «rimborsato», nessuno
 * dei due stornava: il giro non vedeva ancora il rimborso, il webhook aveva visto PROCESSING.
 * Adesso il webhook scrive «rimborsato» e POI rilegge il compenso, come refundOrder (R14-012).
 */
type Ordine = Record<string, unknown> & { id: string };
const db: { ordini: Ordine[]; letture: number; giroDopoLaPrimaLettura: boolean; rilettura: 'ok' | 'errore' } = {
  ordini: [], letture: 0, giroDopoLaPrimaLettura: false, rilettura: 'ok',
};
const storniRider = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/email/templates', () => ({ refundIssuedTemplate: () => ({ subject: 's', html: 'h', text: 't' }) }));
vi.mock('@/lib/stripe/client', () => ({ getStripe: () => ({ refunds: { list: async () => ({ data: [] }) } }) }));
vi.mock('@/lib/stripe/payout', () => ({
  reverseOrderTransfer: async () => ({ reversalId: null }),
  reverseRiderTransfer: async (o: Record<string, unknown>) => {
    storniRider.push({ ...o });
    return { reversalId: o.rider_payout_status === 'TRANSFERRED' ? 'trr_1' : null, reversedCents: 300 };
  },
}));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: async () => 'scritto' }));
vi.mock('@/lib/stripe/webhook/sponsorizzati', () => ({ spegniLaSponsorizzazioneDelPagamento: async () => {} }));

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      if (tabella !== 'orders') return {};
      return {
        select: () => ({
          eq: () => {
            db.letture += 1;
            if (db.letture > 1 && db.rilettura === 'errore') return Promise.resolve({ data: null, error: { message: 'timeout' } });
            const fotografia = db.ordini.map((o) => ({ ...o }));
            // Il giro dei compensi registra il bonifico subito DOPO la prima lettura del webhook,
            // PRIMA della sua scrittura «rimborsato»: vede ancora PAID e non storna.
            if (db.letture === 1 && db.giroDopoLaPrimaLettura) {
              for (const o of db.ordini) Object.assign(o, { rider_payout_status: 'TRANSFERRED', rider_transfer_id: 'tr_rider' });
            }
            return Promise.resolve({ data: fotografia, error: null });
          },
        }),
        update: (valori: Record<string, unknown>) => ({
          eq: (_c: string, id: string) => {
            const riga = db.ordini.find((o) => o.id === id);
            if (riga) Object.assign(riga, valori);
            return Promise.resolve({ error: null });
          },
        }),
      };
    },
    rpc: () => Promise.resolve({ data: null, error: null }),
    auth: { admin: { getUserById: async () => ({ data: { user: { email: 'b@x.com' } } }) } },
  }),
}));

import { handleChargeRefunded } from '@/lib/stripe/webhook/rimborsi';

const charge = () => ({
  id: 'ch_1', payment_intent: 'pi_1', refunded: true, amount: 2000, amount_refunded: 2000,
  refunds: { data: [{ id: 're_1', reason: 'requested_by_customer' }] },
}) as unknown as Parameters<typeof handleChargeRefunded>[0];

const ordine = (o: Record<string, unknown> = {}): Ordine => ({
  id: 'o1', user_id: 'u1', total_price: 20, payout_status: 'HELD', payment_status: 'PAID', delivery_status: 'DELIVERED',
  stripe_transfer_id: null, rider_id: 'rider-1', rider_transfer_id: null, rider_payout_status: 'PROCESSING',
  rider_payout_reversed_cents: 0, rider_fee_cents: 300, shipping_cost: 3, ...o,
});

beforeEach(() => {
  db.ordini = [ordine()];
  db.letture = 0;
  db.giroDopoLaPrimaLettura = false;
  db.rilettura = 'ok';
  storniRider.length = 0;
});

describe('CUC-R14-012 — il rimborso pieno dal cruscotto rilegge il compenso dopo lo stato «rimborsato»', () => {
  it('compenso registrato dal giro fra la lettura e la scrittura del webhook: il webhook lo storna', async () => {
    db.giroDopoLaPrimaLettura = true;
    await handleChargeRefunded(charge());
    expect(db.ordini[0].payment_status).toBe('REFUNDED');
    const stornati = storniRider.filter((s) => s.rider_payout_status === 'TRANSFERRED');
    expect(stornati, 'il fattorino tiene il compenso di un ordine rimborsato per intero').toHaveLength(1);
    expect(stornati[0].rider_transfer_id).toBe('tr_rider');
  });

  it('compenso ancora in corso dopo la scrittura: il webhook non storna (lo farà il giro, che trova «rimborsato»)', async () => {
    await handleChargeRefunded(charge());
    expect(storniRider.filter((s) => s.rider_payout_status === 'TRANSFERRED')).toEqual([]);
  });

  it('compenso già versato prima: si storna una volta, come prima', async () => {
    db.ordini = [ordine({ rider_payout_status: 'TRANSFERRED', rider_transfer_id: 'tr_rider' })];
    await handleChargeRefunded(charge());
    expect(storniRider).toHaveLength(1);
  });

  it('rilettura caduta: si usa la prima lettura, come prima', async () => {
    db.ordini = [ordine({ rider_payout_status: 'TRANSFERRED', rider_transfer_id: 'tr_rider' })];
    db.rilettura = 'errore';
    await handleChargeRefunded(charge());
    expect(storniRider).toHaveLength(1);
    expect(db.ordini[0].payment_status).toBe('REFUNDED');
  });
});
