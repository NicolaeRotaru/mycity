import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { FintoDatabase, Riga } from './aiuti/finto-database-dei-rimborsi';
import { creaFintoDatabase } from './aiuti/finto-database-dei-rimborsi';

/**
 * Onda 3, R03-012 — Il negozio non riceve «il cliente ha ritirato il reso» quando il rimborso approvato
 * nello stesso momento è partito.
 *
 * «Approva» con l'importo (`decide`) scrive APPROVED con la cifra del rimborso, poi emette il rimborso e
 * solo alla fine scrive REFUNDED. Se in quei secondi la cliente ritirava la richiesta, il ritiro passava
 * da APPROVED: al negozio arrivava la campanella «↩ Il cliente ha ritirato la richiesta di reso» mentre
 * il rimborso partiva lo stesso, e il giro dei bonifici vedeva l'ordine senza reso aperto. Qui il reso è
 * fermo proprio in quel momento: APPROVED, la cifra del rimborso scritta, nessun riferimento del rimborso.
 */

const finto = vi.hoisted(() => ({ db: null as unknown as FintoDatabase, utente: 'giulia' }));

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
vi.mock('@/lib/api/middleware', () => {
  type Gestore = (ctx: { user: { id: string }; req: Request; params: Record<string, string> }) => unknown;
  return {
    withAuthRateLimit: (_o: unknown, handler: Gestore) =>
      async (req: Request, ctx?: { params?: Promise<Record<string, string>> }) =>
        handler({ user: { id: finto.utente }, req, params: (await ctx?.params) ?? {} }),
  };
});

import { POST as avanza } from '@/app/api/returns/[id]/avanza/route';

const ORDINE = 'e5f6a7b8-1212-4212-8212-121212121212';
const RESO = 'f6a7b8c9-3434-4434-8434-343434343434';
type Rotta = (r: Request, c: unknown) => Promise<Response>;

function preparaDatabase(reso: Riga) {
  finto.db = creaFintoDatabase({
    orders: [{
      id: ORDINE, user_id: 'giulia', seller_id: 'negozio',
      total_price: 0, gross_total_cents: 4000, wallet_applied_cents: 4000,
      seller_payout_cents: 3600, seller_payout_reversed_cents: 0, payout_status: 'HELD',
      stripe_payment_intent: null, stripe_refund_id: null, refunded_amount_cents: 0, payment_method: 'cod',
      delivery_status: 'DELIVERED', payment_status: 'PAID', cash_confirmed_at: new Date().toISOString(),
    }],
    returns: [{
      id: RESO, order_id: ORDINE, buyer_id: 'giulia', seller_id: 'negozio', reason: 'DAMAGED',
      created_at: new Date(Date.now() - 3_600_000).toISOString(), order_item_id: null, refund_id: null,
      ...reso,
    }],
    profiles: [{ id: 'admin-1', role: 'admin' }, { id: 'negozio', role: 'seller' }, { id: 'giulia', role: 'buyer' }],
    notifications: [],
  });
}

const ritira = () =>
  (avanza as unknown as Rotta)(
    new Request('http://localhost/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ stato: 'CANCELED' }) }),
    { params: Promise.resolve({ id: RESO }) },
  );
const campanellaDelRitiro = () =>
  (finto.db.tabelle.notifications ?? []).filter((n) => String(n.title ?? '').includes('ritirato la richiesta'));

beforeEach(() => {
  finto.utente = 'giulia';
});

describe('onda 3 · R03-012 — il reso approvato col rimborso non si ritira', () => {
  it('IL CASO CHE ROMPEVA — il rimborso approvato è in volo: il ritiro non passa e il negozio non legge «ha ritirato»', async () => {
    preparaDatabase({ status: 'APPROVED', refund_amount_cents: 2000, decided_at: new Date().toISOString() });
    const r = await ritira();
    expect(r.status, 'il ritiro passa sopra il rimborso approvato').toBe(409);
    expect(campanellaDelRitiro(), 'al negozio arriva «il cliente ha ritirato» col rimborso in partenza').toHaveLength(0);
    expect(finto.db.tabelle.returns[0].status).toBe('APPROVED');
  });

  it('controprova: approvato senza rimborso subito (si rimborsa al rientro della merce), il ritiro passa', async () => {
    preparaDatabase({ status: 'APPROVED', refund_amount_cents: null, decided_at: new Date().toISOString() });
    const r = await ritira();
    expect(r.status).toBe(200);
    expect(finto.db.tabelle.returns[0].status).toBe('CANCELED');
    expect(campanellaDelRitiro()).toHaveLength(1);
  });

  it('controprova: una richiesta non ancora decisa si ritira come prima', async () => {
    preparaDatabase({ status: 'REQUESTED', refund_amount_cents: null, decided_at: null });
    const r = await ritira();
    expect(r.status).toBe(200);
    expect(finto.db.tabelle.returns[0].status).toBe('CANCELED');
  });
});
