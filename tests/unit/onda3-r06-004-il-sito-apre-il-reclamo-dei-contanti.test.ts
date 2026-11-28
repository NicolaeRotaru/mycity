import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoDatabase, type FintoDatabase, type Riga } from './aiuti/finto-database-dei-pagamenti';

/**
 * Onda 3 · R06-004 — L'ORDINE IN CONTANTI GIÀ INCASSATO: IL RECLAMO LO APRE IL SITO.
 *
 * Il fatto firmato pagamenti.rimborso-contanti (Nicola, 29/10): il rimborso di un ordine in contanti
 * già pagato «passa sempre dal reclamo, mezzo automatico: il sito apre da solo il reclamo con la
 * cifra». Sabato alle 18:40 il fattorino incassa 24 € da Anna; Anna telefona, pane sbagliato. Nicola
 * preme «Annulla» e leggeva «fai aprire al cliente un reclamo»: nessuna riga in `disputes`, il
 * bonifico del lunedì liberava il 90% al negozio, e i soldi tornavano solo se Anna apriva il reclamo
 * dal telefono. Ora la rotta apre il reclamo (cliente come `opener_id`, contro il negozio, con la
 * cifra), una volta sola, e lo dice; la rotta del cliente fa lo stesso.
 *
 * Il finto database applica davvero i filtri e tiene un reclamo aperto per ordine (come l'indice
 * `disputes_one_open_per_order`). Dati finti.
 */

const stato: { db: FintoDatabase } = { db: fintoDatabase() };
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/audit', () => ({ writeAudit: vi.fn(async () => {}) }));
vi.mock('@/lib/analytics/events', () => ({ trackErrorShown: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/stripe/client', () => ({ isStripeConfigured: () => true, getStripe: () => { throw new Error('niente Stripe qui'); } }));
vi.mock('@/lib/api/middleware', () => ({
  withAdminAuth:
    (h: (ctx: unknown) => unknown) =>
    async (req: Request, ctx?: { params: Promise<Record<string, string>> }) =>
      h({ req, user: { id: 'admin1' }, profile: { role: 'admin' }, params: (await ctx?.params) ?? {} }),
  withAuthRateLimit:
    (_o: unknown, h: (ctx: unknown) => unknown) =>
    async (req: Request, ctx?: { params: Promise<Record<string, string>> }) =>
      h({ req, user: { id: 'cliente1' }, params: (await ctx?.params) ?? {} }),
}));

import { POST as annullaAdmin } from '@/app/api/admin/orders/[id]/cancel/route';
import { POST as annullaCliente } from '@/app/api/orders/[id]/cancel/route';
import { friendlyError } from '@/lib/errors';
import { reclamoApertoDalSito } from '@/lib/ordini/reclamo-aperto-dal-sito';

function ordine(extra: Riga): Riga {
  return {
    user_id: 'cliente1', seller_id: 'forno', rider_id: 'rider1', payment_method: 'cod', payment_status: 'PENDING',
    delivery_status: 'ASSIGNED', stripe_payment_intent: null, stripe_session_id: null, wallet_applied_cents: 0,
    cash_confirmed_at: null, refunded_amount_cents: 0, coupon_code: null, internal_dispute_status: null, total_price: 24,
    ...extra,
  };
}

type Rotta = (req: Request, ctx: unknown) => Promise<Response>;
async function premi(rotta: unknown, id: string) {
  const res = await (rotta as Rotta)(
    new Request(`http://x/api/orders/${id}/cancel`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) }),
    { params: Promise.resolve({ id }) },
  );
  const data = (await res.json()) as { error?: { message?: string; details?: { reclamoId?: string } } };
  return { status: res.status, messaggio: data.error?.message ?? '', reclamoId: data.error?.details?.reclamoId };
}

const reclami = () => stato.db.tabelle.disputes ?? [];
const campanelle = (chi: string) => (stato.db.tabelle.notifications ?? []).filter((n) => n.user_id === chi);

beforeEach(() => {
  stato.db = fintoDatabase({
    orders: [
      ordine({ id: 'incassato', delivery_status: 'OUT_FOR_DELIVERY', cash_confirmed_at: '2026-11-07T17:40:00Z', payment_status: 'PAID' }),
      ordine({ id: 'consegnato', delivery_status: 'DELIVERED' }),
      ordine({ id: 'pagato-nuovo', delivery_status: 'NEW', payment_status: 'PAID' }),
    ],
    order_items: [],
    disputes: [],
    profiles: [{ id: 'admin1', role: 'admin' }],
    notifications: [],
  });
  // Un reclamo aperto per ordine, come l'indice disputes_one_open_per_order (qui tutti nascono «open»).
  stato.db.unici.disputes = [['order_id', 'status']];
});

describe('Onda 3 · R06-004 — annullo dell amministratore su un ordine in contanti già pagato', () => {
  it.each(['incassato', 'consegnato'])('%s: il sito apre il reclamo con la cifra, e chi amministra lo legge', async (id) => {
    const r = await premi(annullaAdmin, id);
    expect(r.status).toBe(409);
    expect(reclami(), 'nessun reclamo aperto: il rimborso dei contanti resta fermo').toHaveLength(1);
    const reclamo = reclami()[0];
    expect(reclamo).toMatchObject({ order_id: id, opener_id: 'cliente1', against_id: 'forno', status: 'open' });
    expect(reclamo.refund_cents ?? null, 'la cifra definitiva la decide chi chiude il reclamo').toBeNull();
    expect(String(reclamo.description)).toContain('24,00');
    expect(reclamoApertoDalSito(String(reclamo.description))).toBe(true);
    expect(r.reclamoId).toBe(reclamo.id);
    // Frase intera, mostrata così com'è dalla pagina Ordini, e niente più «fai aprire al cliente».
    expect(friendlyError(new Error(r.messaggio))).toBe(r.messaggio);
    expect(r.messaggio).toMatch(/Ho aperto il reclamo/);
    expect(r.messaggio).toMatch(/chiudilo in Reclami/);
    expect(r.messaggio).not.toMatch(/fai aprire|fagli aprire/i);
    // L'ordine non si annulla: la strada è il reclamo.
    expect(stato.db.tabelle.orders!.find((o) => o.id === id)!.delivery_status).not.toBe('CANCELED');
    // Il cliente lo sa dalla campanella, e chi amministra ha l'avviso con la cifra.
    expect(campanelle('cliente1').map((n) => String(n.title))).toContain('Abbiamo aperto un reclamo per restituirti i soldi');
    expect(campanelle('admin1').some((n) => /contanti da restituire/.test(String(n.title)))).toBe(true);
  });

  it('il secondo tocco non apre un secondo reclamo: dice che c è già', async () => {
    await premi(annullaAdmin, 'incassato');
    const r = await premi(annullaAdmin, 'incassato');
    expect(r.status).toBe(409);
    expect(reclami()).toHaveLength(1);
    expect(r.messaggio).toMatch(/c’è già un reclamo aperto/);
    expect(friendlyError(new Error(r.messaggio))).toBe(r.messaggio);
  });

  it('se il cliente l aveva già aperto lui, il sito non ne apre un altro', async () => {
    stato.db.tabelle.disputes = [{ id: 'suo', order_id: 'consegnato', opener_id: 'cliente1', status: 'under_review', description: 'pane sbagliato, voglio i soldi' }];
    const r = await premi(annullaAdmin, 'consegnato');
    expect(reclami()).toHaveLength(1);
    expect(r.reclamoId).toBe('suo');
    expect(r.messaggio).toMatch(/già un reclamo aperto/);
  });
});

describe('Onda 3 · R06-004 — il cliente non deve più «scrivere all assistenza»', () => {
  it('ordine già pagato in contanti: il reclamo lo apre il sito, e la risposta lo dice', async () => {
    const r = await premi(annullaCliente, 'pagato-nuovo');
    expect(r.status).toBe(409);
    expect(reclami()).toHaveLength(1);
    expect(reclami()[0]).toMatchObject({ order_id: 'pagato-nuovo', opener_id: 'cliente1', status: 'open' });
    expect(r.messaggio).toMatch(/abbiamo aperto noi il reclamo/);
    expect(r.messaggio).not.toMatch(/scrivi all'assistenza/);
  });
});

describe('Onda 3 · R06-004 — la pagina del reclamo distingue chi l ha aperto', () => {
  it('il segno del sito si riconosce, il testo del cliente no', () => {
    expect(reclamoApertoDalSito('Aperto dal sito: ordine già incassato in contanti')).toBe(true);
    expect(reclamoApertoDalSito('Il pane era sbagliato e voglio indietro i soldi')).toBe(false);
    expect(reclamoApertoDalSito(null)).toBe(false);
  });
});
