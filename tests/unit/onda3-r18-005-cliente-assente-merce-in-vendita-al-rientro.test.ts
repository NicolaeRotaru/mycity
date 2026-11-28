import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 28/11/2026 (onda 3, R18-005) — CON «CLIENTE ASSENTE» LA MERCE TORNA IN VENDITA QUANDO TORNA IN NEGOZIO.
 *
 * Alle 12:10 il fattorino segna «cliente assente» sull'ultima torta: l'annullo rimetteva subito la
 * scorta, e alle 12:11 la torta era di nuovo comprabile sul sito, ancora nel suo zaino. Adesso
 * l'annullo del «cliente assente» non rimette niente (`merceNonTorna`, contanti e carta), e la merce
 * torna in vendita quando il negozio dice che gli è arrivata (app/api/seller/orders/[id]/merce-rientrata),
 * una volta sola.
 *
 * Correzione del collaudo 3: la rotta leggeva CANCELED e poi chiamava `restore_stock_for_order`, che non
 * guarda lo stato. Con la carta l'annullo scrive CANCELED prima del rimborso e, se il rimborso cade,
 * riporta l'ordine vivo: un tocco in quella finestra lasciava un pezzo fantasma. Adesso decide una
 * scrittura sola nel database (`rimetti_merce_rientrata`, migrazione onda3_R18_1, provata in SQL da
 * tests/sql/rls/onda3-r18-la-merce-rientrata-su-un-annullo-chiuso.test.sql): qui il database finto
 * risponde con le stesse condizioni, e `restore_stock_for_order` somma come quella vera, senza guardare
 * lo stato. E l'annullo che torna indietro non riporta in vita un ordine la cui merce è già in vendita.
 */

const ID = '18005000-2222-4333-8444-555555555555';
type Riga = Record<string, unknown>;
const db: { ordine: Riga; rpc: Array<{ nome: string; args: Riga }>; letturaGuasta: boolean; torte: number; senzaFunzione: boolean } = {
  ordine: {}, rpc: [], letturaGuasta: false, torte: 0, senzaFunzione: false,
};
const avvisi = vi.hoisted(() => [] as string[]);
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
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: vi.fn(async (titolo: string, corpo: string) => { avvisi.push(`${titolo}: ${corpo}`); }) }));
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
    const o = db.ordine;
    // La 160 com'è: rivendica il segno e somma, SENZA guardare lo stato dell'ordine.
    if (nome === 'restore_stock_for_order') {
      if (!o.stock_restored_at) { o.stock_restored_at = '2026-11-28T12:30:00Z'; db.torte += 1; }
      return { data: null, error: null };
    }
    // onda3_R18_1: tutte le condizioni nella stessa scrittura (le stesse della migrazione).
    if (nome === 'rimetti_merce_rientrata') {
      if (db.senzaFunzione) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
      const chiuso = o.payment_method !== 'card' || o.payment_status == null || !['PAID', 'PARTIALLY_REFUNDED'].includes(String(o.payment_status));
      if (o.id === args.p_order_id && o.seller_id === args.p_seller_id && o.delivery_status === 'CANCELED' && !o.stock_restored_at && chiuso) {
        o.stock_restored_at = '2026-11-28T12:30:00Z';
        db.torte += 1;
        return { data: 'OK', error: null };
      }
      if (o.id !== args.p_order_id || o.seller_id !== args.p_seller_id) return { data: 'NON_TROVATO', error: null };
      if (o.delivery_status !== 'CANCELED') return { data: 'NON_ANNULLATO', error: null };
      if (o.stock_restored_at) return { data: 'GIA_RIMESSA', error: null };
      return { data: 'RIMBORSO_IN_CORSO', error: null };
    }
    return { data: null, error: null };
  },
  auth: { admin: { getUserById: async (id: string) => ({ data: { user: { id, email: `${id}@esempio.it` } }, error: null }) } },
};
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => admin }));

import { POST as clienteAssente } from '@/app/api/rider/orders/[id]/cliente-assente/route';
import { GET as daRimettere, POST as rimetti } from '@/app/api/seller/orders/[id]/merce-rientrata/route';

const rimesse = () => db.rpc.filter((c) => c.nome === 'restore_stock_for_order').length;
const somme = () => db.rpc.filter((c) => c.nome === 'rimetti_merce_rientrata' || c.nome === 'restore_stock_for_order');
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
  db.torte = 0;
  db.senzaFunzione = false;
  avvisi.length = 0;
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
    expect(somme()).toEqual([{ nome: 'rimetti_merce_rientrata', args: { p_order_id: ID, p_seller_id: 'negozio-1' } }]);
    expect(db.torte).toBe(1);
    expect((await con(daRimettere)).corpo).toEqual({ daRimettere: false });
    expect((await con(rimetti)).status).toBe(409);
    expect(db.torte).toBe(1);
    expect(rimesse(), 'la somma della 160 non guarda lo stato: non si chiama da qui').toBe(0);
  });

  it('un altro negozio non vede e non tocca niente', async () => {
    chiama.utente = 'negozio-2';
    expect((await con(daRimettere)).status).toBe(404);
    expect((await con(rimetti)).status).toBe(404);
    expect(db.torte).toBe(0);
  });

  it('un ordine non annullato non ha merce da rimettere', async () => {
    db.ordine = ordine({ delivery_status: 'OUT_FOR_DELIVERY' });
    expect((await con(daRimettere)).corpo).toEqual({ daRimettere: false });
    expect((await con(rimetti)).status).toBe(409);
    expect(db.torte).toBe(0);
  });

  it('IL CASO DEL COLLAUDO — carta, annullo col rimborso per strada: il tocco non rimette niente, e se il rimborso cade non resta un pezzo fantasma', async () => {
    // L'annullo con la carta ha scritto CANCELED e sta aspettando Stripe: il pagamento è ancora PAID.
    db.ordine = ordine({ delivery_status: 'CANCELED', payment_method: 'card', payment_status: 'PAID', stripe_payment_intent: 'pi_1' });
    expect((await con(daRimettere)).corpo).toEqual({ daRimettere: false });
    const r = await con(rimetti);
    expect(r.status).toBe(409);
    expect(String((r.corpo.error as { message?: string } | undefined)?.message)).toMatch(/rimborso .* non è ancora chiuso/);
    // Il rimborso cade: l'ordine torna in consegna (riportaInVitaDopoIlRimborsoCaduto).
    db.ordine.delivery_status = 'OUT_FOR_DELIVERY';
    expect(db.torte, 'la torta è in vendita mentre l ordine è di nuovo col fattorino').toBe(0);
    expect(db.ordine.stock_restored_at, 'il segno è già messo: il prossimo annullo non la toglierebbe').toBeNull();
  });

  it('carta col rimborso riuscito (REFUNDED): la merce si rimette', async () => {
    db.ordine = ordine({ delivery_status: 'CANCELED', payment_method: 'card', payment_status: 'REFUNDED', stripe_payment_intent: 'pi_1' });
    expect((await con(daRimettere)).corpo).toEqual({ daRimettere: true });
    expect((await con(rimetti)).status).toBe(200);
    expect(db.torte).toBe(1);
  });

  it('senza la funzione del database (migrazione non applicata) non si rimette niente, e non si ripiega sulla somma di prima', async () => {
    db.senzaFunzione = true;
    expect((await con(rimetti)).status).toBe(503);
    expect(db.torte).toBe(0);
    expect(rimesse()).toBe(0);
  });
});

describe('R18-005 · l annullo con la carta che torna indietro non riporta in vita un ordine la cui merce è già in vendita', () => {
  it('rimborso caduto dopo che la merce è tornata in vendita: l ordine resta annullato e gli amministratori lo sanno', async () => {
    db.ordine = ordine({ payment_method: 'card', payment_status: 'PAID', stripe_payment_intent: 'pi_1', stripe_session_id: 'cs_1' });
    refundOrder.mockImplementationOnce(async () => {
      // Mentre Stripe risponde, la merce torna in vendita (da qualunque strada: il segno è messo).
      db.ordine.stock_restored_at = '2026-11-28T12:30:00Z';
      throw new Error('Stripe 503');
    });
    chiama.utente = 'rider-1';
    const r = await con(clienteAssente);
    expect(r.status).toBe(502);
    expect(db.ordine.delivery_status, 'riportato in consegna con la merce già in vendita: un pezzo fantasma').toBe('CANCELED');
    expect(avvisi.join(' | ')).toMatch(/merce è già tornata in vendita/);
  });

  it('controprova: rimborso caduto con la merce non ancora in vendita → l ordine torna com era, come prima', async () => {
    db.ordine = ordine({ payment_method: 'card', payment_status: 'PAID', stripe_payment_intent: 'pi_1', stripe_session_id: 'cs_1' });
    refundOrder.mockImplementationOnce(async () => { throw new Error('Stripe 503'); });
    chiama.utente = 'rider-1';
    expect((await con(clienteAssente)).status).toBe(502);
    expect(db.ordine.delivery_status).toBe('OUT_FOR_DELIVERY');
  });
});
