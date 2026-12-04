import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoDatabase, type FintoDatabase, type Riga, type Scrittura } from './aiuti/finto-database-dei-pagamenti';

/**
 * La scrittura della contestazione vinta non toglie più il numero del tentativo del bonifico quando a mancare è solo
 * la memoria dello schema di PostgREST (lib/db/migrazione-148.ts, colonnaNonTrovata senza elenco). Errori finti di
 * PostgREST, nessuna chiamata vera: PGRST204 su una colonna della 126 (migrazione che può mancare) → si riscrive
 * senza; PGRST204 su `payout_tentativo` (124, applicata: memoria vecchia) → la scrittura fallisce e Stripe riprova.
 */

process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';

const stato: {
  db: FintoDatabase;
  evento: { id: string; type: string; data: { object: Record<string, unknown> } };
  storni: Array<{ id: string; transferId: string; amount: number; chiave: string; created: number; metadata: Record<string, string> }>;
} = { db: fintoDatabase(), evento: { id: 'evt_x', type: 'noop', data: { object: {} } }, storni: [] };

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => ({
    webhooks: { constructEvent: () => stato.evento },
    transfers: {
      createReversal: async (transferId: string, params: { amount: number; metadata?: Record<string, string> }, opzioni: { idempotencyKey: string }) => {
        const gia = stato.storni.find((s) => s.chiave === opzioni.idempotencyKey);
        if (gia) return gia;
        const nuovo = { id: `trr_${stato.storni.length + 1}`, transferId, amount: params.amount, chiave: opzioni.idempotencyKey, created: 2_000_000_000, metadata: params.metadata ?? {} };
        stato.storni.push(nuovo);
        return nuovo;
      },
      listReversals: async (transferId: string) => ({ data: stato.storni.filter((s) => s.transferId === transferId) }),
    },
  }),
  isStripeConfigured: () => true,
}));

import { POST } from '@/app/api/stripe/webhook/route';
import { colonnaNonTrovata } from '@/lib/db/migrazione-148';

async function consegna(id: string, type: string, object: Record<string, unknown>): Promise<number> {
  stato.evento = { id, type, data: { object } };
  const r = await POST(
    new Request('http://localhost/api/stripe/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=ok' },
      body: '{}',
    }) as never,
  );
  return r.status;
}

const memoriaVecchia = (colonna: string) => ({ code: 'PGRST204', message: `Could not find the '${colonna}' column of 'orders' in the schema cache` });
const scriveSulleOrdini = (s: Scrittura, colonna: string) =>
  s.tabella === 'orders' && s.operazione === 'update' && !!s.valori && !Array.isArray(s.valori) && colonna in s.valori;

function ordinePagato(extra: Riga = {}): Riga {
  return {
    id: 'o1', total_price: 40, gross_total_cents: 4000, payment_status: 'PAID', refunded_amount_cents: 0,
    delivery_status: 'DELIVERED', payout_status: 'TRANSFERRED', dispute_status: null, stripe_payment_intent: 'pi_1',
    stripe_charge_id: 'ch_1', stripe_transfer_id: 'tr_1', stripe_reversal_id: null, seller_payout_cents: 3240,
    seller_payout_reversed_cents: 0, dispute_seller_reversed_cents: 0, dispute_rider_reversed_cents: 0, payout_tentativo: 0,
    rider_id: null, rider_transfer_id: null, rider_payout_status: null, rider_payout_reversed_cents: 0, rider_payout_tentativo: 0,
    ...extra,
  };
}
const ordine = () => stato.db.tabelle.orders.find((r) => r.id === 'o1')!;
const contestazione = { id: 'dp_1', amount: 4000, payment_intent: 'pi_1', charge: 'ch_1', created: 1_900_000_000 };

beforeEach(() => {
  stato.storni = [];
  stato.db = fintoDatabase({ orders: [], profiles: [{ id: 'admin1', role: 'admin' }], notifications: [], stripe_event_log: [] });
  stato.db.predefiniti.stripe_event_log = { processed: false, processed_at: null };
  stato.db.unici.stripe_event_log = [['event_id']];
});

describe('colonnaNonTrovata, con errori finti di PostgREST', () => {
  it('senza elenco, PGRST204 su una colonna della 124 è memoria vecchia, non colonna mancante', () => {
    expect(colonnaNonTrovata(memoriaVecchia('payout_tentativo'))).toBe(false);
    expect(colonnaNonTrovata(memoriaVecchia('rider_payout_tentativo'))).toBe(false);
    expect(colonnaNonTrovata(memoriaVecchia('gross_total_cents'))).toBe(false);
  });

  it('senza elenco, PGRST204 su una colonna di una migrazione che può mancare resta colonna mancante', () => {
    expect(colonnaNonTrovata(memoriaVecchia('dispute_seller_reversed_cents'))).toBe(true);
    expect(colonnaNonTrovata(memoriaVecchia('recovered_at'))).toBe(true);
    expect(colonnaNonTrovata({ code: '42703', message: 'column orders.dispute_seller_reversed_cents does not exist' })).toBe(true);
  });

  it('chi passa l elenco con la colonna della 124 lo sceglie da sé', () => {
    expect(colonnaNonTrovata(memoriaVecchia('payout_tentativo'), ['payout_tentativo'])).toBe(true);
  });
});

describe('contestazione vinta con la memoria di PostgREST vecchia su payout_tentativo', () => {
  it('la scrittura non perde il tentativo: fallisce, Stripe riprova, e con la memoria aggiornata il tentativo sale', async () => {
    stato.db.tabelle.orders = [ordinePagato()];
    expect(await consegna('evt_aperta', 'charge.dispute.created', contestazione)).toBe(200);
    expect(ordine().payout_status).toBe('REVERSED');

    stato.db.guasto = (s) => (scriveSulleOrdini(s, 'payout_tentativo') ? memoriaVecchia('payout_tentativo') : null);
    expect(await consegna('evt_vinta', 'charge.dispute.closed', { ...contestazione, status: 'won' }), 'col 200 il bonifico torna in coda col tentativo vecchio').toBe(500);
    expect(ordine(), 'riscritto senza il tentativo: il bonifico già stornato varrebbe come pagato').toMatchObject({ payout_status: 'REVERSED', payout_tentativo: 0 });

    stato.db.guasto = () => null;
    expect(await consegna('evt_vinta', 'charge.dispute.closed', { ...contestazione, status: 'won' })).toBe(200);
    expect(ordine()).toMatchObject({ payout_status: 'HELD', dispute_status: 'WON', payout_tentativo: 1 });
  });

  it('senza la 126 la contestazione vinta si scrive lo stesso, col tentativo nuovo', async () => {
    stato.db.colonneMancanti.orders = ['dispute_seller_reversed_cents', 'dispute_rider_reversed_cents'];
    const senza126 = ordinePagato();
    delete senza126.dispute_seller_reversed_cents;
    delete senza126.dispute_rider_reversed_cents;
    stato.db.tabelle.orders = [senza126];
    expect(await consegna('evt_aperta', 'charge.dispute.created', contestazione)).toBe(200);
    expect(await consegna('evt_vinta', 'charge.dispute.closed', { ...contestazione, status: 'won' })).toBe(200);
    expect(ordine()).toMatchObject({ payout_status: 'HELD', dispute_status: 'WON', payout_tentativo: 1 });
  });
});
