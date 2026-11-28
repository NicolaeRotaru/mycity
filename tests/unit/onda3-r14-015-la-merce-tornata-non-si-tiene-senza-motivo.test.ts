import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { FintoDatabase, Riga } from './aiuti/finto-database-dei-rimborsi';
import { creaFintoDatabase } from './aiuti/finto-database-dei-rimborsi';

/**
 * Onda 3, R14-015 — Il negozio non può riprendersi la merce difettosa e chiudere il reso senza
 * rimborso senza scrivere perché, e il cliente riceve un'email.
 *
 * Anna rimanda a Pane Quotidiano un barattolo di miele da 12 € arrivato rotto (motivo «danneggiato»);
 * il negozio segna «ricevuto» il 9/11 e poi «chiudi senza rimborso». Prima passava senza nota (la
 * protezione c'era solo per il recesso) e ad Anna arrivava solo la campanella: niente miele, niente
 * 12 €, nessuna email, e il bonifico al negozio ripartiva. Il rifiuto da `decide` invece manda l'email,
 * col motivo.
 */

const finto = vi.hoisted(() => ({ db: null as unknown as FintoDatabase, utente: 'pane', posta: [] as Array<Record<string, unknown>> }));

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => finto.db.client,
  getServerSupabase: async () => finto.db.client,
}));
vi.mock('@/lib/stripe/client', () => ({ isStripeConfigured: () => true, getStripe: () => ({}) }));
vi.mock('@/lib/email/client', () => ({
  sendEmail: vi.fn(async (m: Record<string, unknown>) => {
    finto.posta.push(m);
    return { ok: true, id: `msg-${finto.posta.length}` };
  }),
}));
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

const ORDINE = 'a1b2c3d4-9999-4999-8999-999999999999';
const RESO = 'b2c3d4e5-9999-4999-8999-999999999999';
type Rotta = (r: Request, c: unknown) => Promise<Response>;
const json = (corpo: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
const ad = () => finto.posta.filter((m) => m.to === 'anna@example.it');

function prepara(stato: string, motivo = 'DAMAGED') {
  const ordine: Riga = {
    id: ORDINE, user_id: 'anna', seller_id: 'pane', total_price: 12, gross_total_cents: 1200, wallet_applied_cents: 0,
    seller_payout_cents: 1080, seller_payout_reversed_cents: 0, payout_status: 'HELD',
    stripe_payment_intent: 'pi_1', stripe_refund_id: null, refunded_amount_cents: 0, payment_method: 'card',
    delivery_status: 'DELIVERED', payment_status: 'PAID', cash_confirmed_at: null, discount_amount: 0,
  };
  const reso: Riga = {
    id: RESO, order_id: ORDINE, buyer_id: 'anna', seller_id: 'pane', status: stato, reason: motivo,
    refund_amount_cents: null, refund_id: null, created_at: '2026-11-05T09:00:00.000Z', decided_at: '2026-11-06T09:00:00.000Z', order_item_id: null,
  };
  finto.db = creaFintoDatabase({
    orders: [ordine],
    returns: [reso],
    profiles: [{ id: 'pane', role: 'seller', store_name: 'Pane Quotidiano' }, { id: 'anna', role: 'buyer' }],
    notifications: [],
  });
  finto.db.email.anna = 'anna@example.it';
}

const chiudi = (corpo: Record<string, unknown>) =>
  (avanza as unknown as Rotta)(new Request('http://localhost/x', json({ stato: 'CANCELED', ...corpo })), { params: Promise.resolve({ id: RESO }) });

beforeEach(() => {
  finto.utente = 'pane';
  finto.posta = [];
  prepara('RECEIVED');
});

describe('onda 3 · R14-015 — la merce tornata non si tiene «senza rimborso» senza motivo e senza email', () => {
  it('IL CASO CHE ROMPEVA — miele rotto già in negozio, «chiudi senza rimborso» senza nota: respinto, il reso resta', async () => {
    const r = await chiudi({});
    expect(r.status, 'il negozio chiude il reso con la merce tornata senza scrivere perché').toBe(409);
    expect(finto.db.tabelle.returns[0].status).toBe('RECEIVED');
    expect(ad()).toHaveLength(0);
  });

  it('IL CASO CHE ROMPEVA — col motivo scritto si chiude, e ad Anna arriva l email col motivo', async () => {
    const r = await chiudi({ note: 'Il barattolo è tornato intero e sigillato: non era rotto.' });
    expect(r.status).toBe(200);
    expect(finto.db.tabelle.returns[0].status).toBe('CANCELED');
    const email = ad();
    expect(email, 'al cliente arriva solo la campanella').toHaveLength(1);
    expect(String(email[0].subject)).toContain('senza rimborso');
    expect(String(email[0].text)).toContain('tornato intero e sigillato');
    expect(email[0].tipo).toBe('transazionale');
  });

  it('una nota di due lettere non è un motivo', async () => {
    expect((await chiudi({ note: 'no' })).status).toBe(409);
  });

  it('controprova: merce mai partita (APPROVED), si chiude senza nota; il cliente lo sa per email', async () => {
    prepara('APPROVED');
    const r = await chiudi({});
    expect(r.status).toBe(200);
    expect(ad()).toHaveLength(1);
  });

  it('controprova: il cliente che ritira la sua richiesta non deve scrivere niente e non riceve email', async () => {
    prepara('REQUESTED');
    finto.utente = 'anna';
    const r = await chiudi({});
    expect(r.status).toBe(200);
    expect(ad()).toHaveLength(0);
  });
});
