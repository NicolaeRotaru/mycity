import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { FintoDatabase, Riga } from './aiuti/finto-database-dei-rimborsi';
import { creaFintoDatabase } from './aiuti/finto-database-dei-rimborsi';

/**
 * R04 — SE IL SERVIZIO DI POSTA HA UN INTOPPO, NESSUNA EMAIL DEI RESI SI PERDE.
 *
 * Reso approvato e reso chiuso passavano a `sendEmail` la chiave e `rimandaA`: se Resend rifiuta,
 * l'email torna in `email_queue` e la rimanda il giro send-emails. «Nuova richiesta di reso» (al
 * negozio) e «Reso rifiutato» (al cliente) no: dopo due tentativi falliti restavano solo nel log.
 *
 * Qui il client della posta è quello vero; finto è solo Resend, che risponde 503 (passeggero) a
 * ogni tentativo. Il database è il finto dei rimborsi: si guarda la riga in email_queue.
 */

const finto = vi.hoisted(() => ({ db: null as unknown as FintoDatabase, utente: 'anna', invii: 0 }));

vi.mock('resend', () => ({
  Resend: class {
    emails = {
      send: async () => {
        finto.invii++;
        return { data: null, error: { name: 'internal_server_error', message: 'servizio non disponibile' } };
      },
    };
  },
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => finto.db.client,
  getServerSupabase: async () => finto.db.client,
}));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({}),
}));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: vi.fn(async () => 'scritto') }));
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

import { POST as chiedi } from '@/app/api/returns/create/route';
import { POST as decidi } from '@/app/api/returns/[id]/decide/route';

const ORDINE = 'a1b2c3d4-9999-4999-8999-999999999999';
const RESO = 'b2c3d4e5-9999-4999-8999-999999999999';
type Rotta = (r: Request, c?: unknown) => Promise<Response>;
const json = (corpo: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });

function ordine(): Riga {
  return {
    id: ORDINE, user_id: 'anna', seller_id: 'forno',
    total_price: 12, gross_total_cents: 1200, wallet_applied_cents: 0,
    seller_payout_cents: 1080, seller_payout_reversed_cents: 0, payout_status: 'HELD',
    stripe_payment_intent: 'pi_1', stripe_transfer_id: null, stripe_reversal_id: null, stripe_refund_id: null,
    refunded_amount_cents: 0, payment_method: 'card', delivery_status: 'DELIVERED',
    delivered_at: '2026-12-08T10:00:00.000Z', created_at: '2026-12-08T07:00:00.000Z',
    payment_status: 'PAID', cash_confirmed_at: null, internal_dispute_status: null, discount_amount: 0,
    rider_id: null, rider_transfer_id: null, rider_payout_status: null, rider_payout_reversed_cents: 0, rider_fee_cents: 0, shipping_cost: 0,
  };
}

function prepara(resi: Riga[]) {
  finto.db = creaFintoDatabase({
    orders: [ordine()],
    returns: resi,
    order_items: [],
    profiles: [
      { id: 'admin-1', role: 'admin' },
      { id: 'forno', role: 'seller', store_name: 'Forno di Via Roma', store_address: 'Via Roma 1, Piacenza' },
      { id: 'anna', role: 'buyer' },
    ],
    notifications: [],
    email_queue: [],
  });
  finto.db.email.anna = 'anna@example.it';
  finto.db.email.forno = 'forno@example.it';
}

const inCoda = () => (finto.db.tabelle.email_queue ?? []) as Array<{ user_id?: string; template?: string; metadata?: Record<string, unknown> }>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-09T10:00:00.000Z'));
  vi.stubEnv('RESEND_API_KEY', 're_prova');
  vi.stubEnv('RESEND_FROM', 'ordini@mycity.example');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://mycity.example');
  vi.stubEnv('UNSUBSCRIBE_SECRET', 'un-segreto-lungo-abbastanza');
  finto.invii = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('R04 · le email dei resi tornano in coda se Resend ha un intoppo', () => {
  it('«Nuova richiesta di reso» al negozio: Resend risponde 503, l email entra in coda per il negozio con la sua chiave', async () => {
    prepara([]);
    finto.utente = 'anna';
    const r = await (chiedi as unknown as Rotta)(new Request('http://localhost/api/returns/create', json({ orderId: ORDINE, reason: 'DAMAGED' })));
    expect(r.status).toBe(201);
    const { id } = (await r.json()) as { id: string };
    expect(finto.invii, 'Resend non è stato chiamato: la prova girerebbe a vuoto').toBeGreaterThan(0);
    const righe = inCoda();
    expect(righe, 'l email al negozio si è persa: nessuna riga in email_queue').toHaveLength(1);
    expect(righe[0].user_id).toBe('forno');
    expect(righe[0].template).toBe('posta_rimandata');
    expect(righe[0].metadata?.idempotencyKey).toBe(`reso-richiesto:${id}`);
    expect(String(righe[0].metadata?.subject)).toMatch(/reso/i);
  }, 15_000);

  it('«Reso rifiutato» al cliente: Resend risponde 503, l email entra in coda per il cliente con la sua chiave', async () => {
    prepara([{
      id: RESO, order_id: ORDINE, buyer_id: 'anna', seller_id: 'forno', status: 'REQUESTED', reason: 'DAMAGED',
      refund_amount_cents: null, created_at: '2026-12-08T12:00:00.000Z', order_item_id: null,
    }]);
    finto.utente = 'forno';
    const r = await (decidi as unknown as Rotta)(
      new Request('http://localhost/x', json({ decision: 'REJECTED', notes: 'Il pane non presentava difetti nelle foto.' })),
      { params: Promise.resolve({ id: RESO }) },
    );
    expect(r.status).toBe(200);
    expect(finto.db.tabelle.returns[0].status).toBe('REJECTED');
    expect(finto.invii, 'Resend non è stato chiamato: la prova girerebbe a vuoto').toBeGreaterThan(0);
    const righe = inCoda();
    expect(righe, 'l email del rifiuto si è persa: nessuna riga in email_queue').toHaveLength(1);
    expect(righe[0].user_id).toBe('anna');
    expect(righe[0].metadata?.idempotencyKey).toBe(`reso-rifiutato:${RESO}`);
  }, 15_000);
});
