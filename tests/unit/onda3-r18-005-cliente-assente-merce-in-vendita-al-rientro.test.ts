import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 28/11/2026 (onda 3, R18-005) — CON «CLIENTE ASSENTE» LA MERCE TORNA IN VENDITA QUANDO TORNA IN NEGOZIO.
 *
 * Alle 12:10 il fattorino segna «cliente assente» sull'ultima torta: l'annullo rimetteva subito la
 * scorta, e alle 12:11 la torta era di nuovo comprabile sul sito, ancora nel suo zaino. Adesso
 * l'annullo del «cliente assente» non rimette niente (`merceNonTorna`, contanti e carta), e la merce
 * torna in vendita quando il negozio dice che gli è arrivata (app/api/seller/orders/[id]/merce-rientrata),
 * una volta sola (la rivendicazione `stock_restored_at` della migrazione 160).
 */

const ID = '18005000-2222-4333-8444-555555555555';
type Riga = Record<string, unknown>;
const db: { ordine: Riga; rpc: Array<{ nome: string; args: Riga }>; letturaGuasta: boolean } = { ordine: {}, rpc: [], letturaGuasta: false };
const chiama = vi.hoisted(() => ({ utente: 'negozio-1' }));
const refundOrder = vi.hoisted(() => vi.fn(async () => ({ refundId: 're_1', importoCents: 1850 })));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit:
    (_o: unknown, h: (c: Record<string, unknown>) => unknown) =>
    async (_req: unknown, ctx: { params: Promise<Record<string, string>> }) =>
      h({ user: { id: chiama.utente }, profile: { role: 'rider', is_approved: true }, params: await ctx.params }),
}));
vi.mock('@/lib/stripe/payout', () => ({ refundOrder }));
vi.mock('@/lib/stripe/client', async (orig) => ({ ...(await orig<object>()), isStripeConfigured: () => true }));
vi.mock('@/lib/stripe/rimborsi-da-dividere', () => ({ ilCarrelloAspettaLaDivisione: async () => false }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: vi.fn(async () => undefined) }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));

function tabella() {
  const filtri: Array<(r: Riga) => boolean> = [];
  let valori: Riga | null = null;
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.update = (v: Riga) => ((valori = v), q);
  q.insert = async () => ({ error: null });
  q.eq = (c: string, v: unknown) => (filtri.push((r) => r[c] === v), q);
  q.neq = (c: string, v: unknown) => (filtri.push((r) => r[c] !== v), q);
  q.is = (c: string, v: unknown) => (filtri.push((r) => (r[c] ?? null) === v), q);
  q.in = (c: string, vs: unknown[]) => (filtri.push((r) => vs.includes(r[c])), q);
  q.contains = () => q;
  q.order = () => q;
  q.limit = () => q;
  const esegui = () => {
    if (db.letturaGuasta && !valori) return { data: null, error: { code: '42703', message: 'column orders.stock_restored_at does not exist' } };
    const prese = [db.ordine].filter((r) => filtri.every((f) => f(r)));
    if (valori) for (const r of prese) Object.assign(r, valori);
    return { data: prese.map((r) => ({ ...r })), error: null };
  };
  q.maybeSingle = async () => {
    const e = esegui();
    return { data: (e.data as Riga[] | null)?.[0] ?? null, error: e.error };
  };
  q.single = q.maybeSingle;
  q.then = (ok: (x: unknown) => unknown) => Promise.resolve(esegui()).then(ok);
  return q;
}
const admin = {
  from: (t: string) => (t === 'orders' ? tabella() : { insert: async () => ({ error: null }), select: () => tabella() }),
  rpc: async (nome: string, args: Riga) => {
    db.rpc.push({ nome, args });
    // La 160: la prima chiamata prende il turno, le altre non sommano.
    if (nome === 'restore_stock_for_order' && !db.ordine.stock_restored_at) db.ordine.stock_restored_at = '2026-11-28T12:30:00Z';
    return { data: null, error: null };
  },
  auth: { admin: { getUserById: async (id: string) => ({ data: { user: { id, email: `${id}@esempio.it` } }, error: null }) } },
};
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => admin }));

import { POST as clienteAssente } from '@/app/api/rider/orders/[id]/cliente-assente/route';
import { GET as daRimettere, POST as rimetti } from '@/app/api/seller/orders/[id]/merce-rientrata/route';

const rimesse = () => db.rpc.filter((c) => c.nome === 'restore_stock_for_order').length;
const con = async (f: unknown) => {
  const r = await (f as (q: unknown, c: unknown) => Promise<Response>)(new Request('http://localhost/x', { method: 'POST' }), { params: Promise.resolve({ id: ID }) });
  return { status: r.status, corpo: (await r.json()) as Record<string, unknown> };
};

function ordine(p: Riga = {}): Riga {
  return {
    id: ID, user_id: 'cliente-1', seller_id: 'negozio-1', rider_id: 'rider-1', total_price: 18.5, payment_method: 'cod',
    payment_status: 'PENDING', delivery_status: 'OUT_FOR_DELIVERY', stripe_payment_intent: null, wallet_applied_cents: 0,
    cash_confirmed_at: null, refunded_amount_cents: 0, coupon_code: null, stripe_session_id: null, internal_dispute_status: null,
    stock_restored_at: null, ...p,
  };
}

beforeEach(() => {
  db.ordine = ordine();
  db.rpc = [];
  db.letturaGuasta = false;
  refundOrder.mockClear();
});

describe('R18-005 · il «cliente assente» non rimette la merce in vendita mentre è col fattorino', () => {
  it('contanti: ordine annullato, scorta intatta', async () => {
    chiama.utente = 'rider-1';
    expect((await con(clienteAssente)).status).toBe(200);
    expect(db.ordine.delivery_status).toBe('CANCELED');
    expect(rimesse(), 'la torta è di nuovo in vendita mentre è nello zaino del fattorino').toBe(0);
  });

  it('carta: il rimborso dice che la merce non torna (nessuna rimessa dentro refundOrder)', async () => {
    db.ordine = ordine({ payment_method: 'card', payment_status: 'PAID', stripe_payment_intent: 'pi_1', stripe_session_id: 'cs_1' });
    chiama.utente = 'rider-1';
    expect((await con(clienteAssente)).status).toBe(200);
    expect(refundOrder).toHaveBeenCalledTimes(1);
    expect((refundOrder.mock.calls[0] as unknown[])[0]).toMatchObject({ merceNonTorna: true });
  });
});

describe('R18-005 · il negozio la rimette in vendita quando gli arriva, una volta sola', () => {
  beforeEach(() => {
    db.ordine = ordine({ delivery_status: 'CANCELED' });
    chiama.utente = 'negozio-1';
  });

  it('ordine annullato con la merce fuori: c è merce da rimettere, il tocco la rimette, il secondo no', async () => {
    expect((await con(daRimettere)).corpo).toEqual({ daRimettere: true });
    expect((await con(rimetti)).status).toBe(200);
    expect(db.rpc).toEqual([{ nome: 'restore_stock_for_order', args: { p_order_id: ID } }]);
    expect((await con(daRimettere)).corpo).toEqual({ daRimettere: false });
    expect((await con(rimetti)).status).toBe(409);
    expect(rimesse()).toBe(1);
  });

  it('un altro negozio non vede e non tocca niente', async () => {
    chiama.utente = 'negozio-2';
    expect((await con(daRimettere)).status).toBe(404);
    expect((await con(rimetti)).status).toBe(404);
    expect(rimesse()).toBe(0);
  });

  it('un ordine non annullato non ha merce da rimettere', async () => {
    db.ordine = ordine({ delivery_status: 'OUT_FOR_DELIVERY' });
    expect((await con(daRimettere)).corpo).toEqual({ daRimettere: false });
    expect((await con(rimetti)).status).toBe(409);
    expect(rimesse()).toBe(0);
  });

  it('senza la colonna della 160 non si rimette niente: la somma di prima conterebbe due volte', async () => {
    db.letturaGuasta = true;
    expect((await con(rimetti)).status).toBe(503);
    expect(rimesse()).toBe(0);
  });
});
