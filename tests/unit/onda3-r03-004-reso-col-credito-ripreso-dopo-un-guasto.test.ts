import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { FintoDatabase, Riga } from './aiuti/finto-database-dei-rimborsi';
import { creaFintoDatabase } from './aiuti/finto-database-dei-rimborsi';

/**
 * Onda 3, R03-004 — Dopo un guasto, chiudere il reso con i passi normali non registra due volte lo
 * stesso rimborso, e il negozio non perde la sua parte due volte.
 *
 * Ordine in contanti da 40 € pagato tutto col credito MyCity. Il negozio approva il reso con il
 * rimborso subito: il credito esce, poi qualcosa cade e la rotta `decide` risponde 500, il reso resta
 * APPROVED. Il negozio fa i passi normali, «merce ricevuta» e «rimborsato», con la stessa chiave
 * `return_<id>`. La prova sorella (riparazione-r03-reso-ripreso-non-rimborsa-due-volte) copre il
 * rimborso parziale con il segno scritto; qui i due casi rimasti aperti:
 *
 *  A) il rimborso PIENO: alla ripresa il residuo è zero, e «rimborsato» rispondeva «già rimborsato per
 *     intero» (anche `refundOrder` si fermava con «importo rimborso non valido» prima di guardare il
 *     segno). Il reso non si chiudeva mai «rimborsato», e «chiudi senza rimborso» passava.
 *  B) il database cade proprio sulla scrittura del segno `wallet:<chiave>`: la quota del negozio era
 *     già tolta, il segno no. Alla ripresa (col libro dei rimborsi della 412, la prenotazione 'ripresa')
 *     la quota si toglieva una seconda volta: 36 € invece di 18.
 */

const finto = vi.hoisted(() => ({
  db: null as unknown as FintoDatabase,
  utente: 'giulia',
  resoCade: false,
  /** Il database va giù alla scrittura del segno del credito, e ci resta per tutto il giro. */
  giuAlSegno: false,
  giu: false,
  prenotazioni: [] as Array<{ order_id: string; chiave: string; centesimi: number; preso_il: number }>,
  /** Gli storni su Stripe: la stessa chiave restituisce lo stesso storno, e Stripe li elenca per sempre. */
  storni: [] as Array<{ id: string; transfer: string; amount: number; metadata: Record<string, string>; chiave: string }>,
}));

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => finto.db.client,
  getServerSupabase: async () => finto.db.client,
}));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({
    refunds: { create: vi.fn(async () => ({ id: 're_1' })) },
    transfers: {
      createReversal: vi.fn(async (t: string, p: { amount: number; metadata?: Record<string, string> }, o: { idempotencyKey: string }) => {
        const gia = finto.storni.find((x) => x.chiave === o.idempotencyKey);
        if (gia) return { ...gia };
        const nuovo = { id: `trr_${finto.storni.length + 1}`, transfer: t, amount: p.amount, metadata: { ...(p.metadata ?? {}) }, chiave: o.idempotencyKey };
        finto.storni.push(nuovo);
        return { ...nuovo };
      }),
      listReversals: vi.fn(async (t: string) => ({ data: finto.storni.filter((x) => x.transfer === t).map((x) => ({ ...x })) })),
    },
  }),
}));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: vi.fn(async () => {}) }));
vi.mock('@/lib/api/middleware', () => {
  type Gestore = (ctx: { user: { id: string }; req: Request; params: Record<string, string> }) => unknown;
  const conUtente = (chi: () => string) => (handler: Gestore) =>
    async (req: Request, ctx?: { params?: Promise<Record<string, string>> }) =>
      handler({ user: { id: chi() }, req, params: (await ctx?.params) ?? {} });
  return {
    withAuthRateLimit: (_o: unknown, handler: Gestore) => conUtente(() => finto.utente)(handler),
    withAdminAuth: conUtente(() => 'admin-1'),
  };
});

import { POST as apriReso } from '@/app/api/returns/create/route';
import { POST as decidi } from '@/app/api/returns/[id]/decide/route';
import { POST as avanza } from '@/app/api/returns/[id]/avanza/route';

const ORDINE = 'a1b2c3d4-6666-4666-8666-666666666666';
type Rotta = (r: Request, c: unknown) => Promise<Response>;
const json = (corpo: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });

/** 40 € tutti col credito MyCity, ordine in contanti consegnato. */
function coiCrediti(id: string): Riga {
  return {
    id, user_id: 'giulia', seller_id: 'negozio',
    total_price: 0, gross_total_cents: 4000, wallet_applied_cents: 4000,
    seller_payout_cents: 3600, seller_payout_reversed_cents: 0, payout_status: 'AWAITING_REMITTANCE',
    stripe_payment_intent: null, stripe_transfer_id: null, stripe_reversal_id: null, stripe_refund_id: null,
    refunded_amount_cents: 0, payment_method: 'cod',
    rider_id: null, rider_transfer_id: null, rider_payout_status: null, rider_payout_reversed_cents: 0,
    rider_fee_cents: 0, shipping_cost: 0,
    delivery_status: 'DELIVERED', delivered_at: new Date(Date.now() - 86_400_000).toISOString(),
    created_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    payment_status: 'PAID', cash_confirmed_at: new Date(Date.now() - 86_400_000).toISOString(),
    internal_dispute_status: null,
    cash_photo_url: null, delivery_photo_url: null, cash_signature_url: null,
  };
}

/**
 * I guasti, sopra il database finto: la scrittura dell'esito sul reso che va in timeout, e il
 * database che va giù alla scrittura del segno del credito (da lì in poi ogni scrittura su ordini e
 * resi cade, finché la prova non lo rimette su).
 */
function conIGuasti(db: FintoDatabase) {
  const from = db.client.from.bind(db.client) as unknown as (t: string) => Record<string, unknown>;
  const timeout = () => {
    const catena: Record<string, unknown> = {};
    for (const m of ['eq', 'is', 'in', 'neq', 'lt', 'gt']) catena[m] = () => catena;
    catena.select = async () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } });
    catena.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { code: '57014', message: 'timeout' } }).then(ok);
    return catena;
  };
  (db.client as unknown as { from: (t: string) => unknown }).from = (t: string) => {
    const q = from(t);
    if (t !== 'returns' && t !== 'orders') return q;
    return new Proxy(q, {
      get(obj, prop, recv) {
        if (prop !== 'update') return Reflect.get(obj, prop, recv);
        const update = (Reflect.get(obj, prop, recv) as (p: Record<string, unknown>) => unknown).bind(obj);
        return (p: Record<string, unknown>) => {
          if (t === 'returns' && finto.resoCade && 'refund_id' in p) {
            finto.resoCade = false;
            return timeout();
          }
          if (finto.giuAlSegno && typeof p.stripe_refund_id === 'string' && p.stripe_refund_id.includes('wallet:')) {
            finto.giuAlSegno = false;
            finto.giu = true;
          }
          if (finto.giu) return timeout();
          return update(p);
        };
      },
    });
  };
  // Il libro dei rimborsi della migrazione 412: la stessa chiave si prenota una volta sola.
  const rpc = db.client.rpc.bind(db.client);
  db.client.rpc = async (nome: string, a: Record<string, unknown> = {}) => {
    if ((nome === 'accumula_rimborso' || nome === 'storna_rimborso') && a.p_chiave != null) {
      const o = (db.tabelle.orders ?? []).find((x) => x.id === a.p_order_id);
      if (!o) return { data: null, error: { code: 'P0002', message: `${nome}: ordine inesistente` } };
      const chiave = String(a.p_chiave);
      const i = finto.prenotazioni.findIndex((p) => p.order_id === o.id && p.chiave === chiave);
      if (nome === 'storna_rimborso') {
        if (i < 0) return { data: Number(o.refunded_amount_cents ?? 0), error: null };
        o.refunded_amount_cents = Math.max(0, Number(o.refunded_amount_cents ?? 0) - finto.prenotazioni[i].centesimi);
        finto.prenotazioni.splice(i, 1);
        return { data: o.refunded_amount_cents, error: null };
      }
      const tot = Number(o.gross_total_cents);
      const ora = Number(o.refunded_amount_cents ?? 0);
      if (i >= 0) {
        const p = finto.prenotazioni[i];
        const prenotazione = p.centesimi !== Number(a.p_delta) ? 'altra_cifra' : p.preso_il > Date.now() - 600_000 ? 'in_corso' : 'ripresa';
        if (prenotazione === 'ripresa') p.preso_il = Date.now();
        return { data: [{ totale_rimborsato: ora, totale_ordine: tot, prenotazione }], error: null };
      }
      if (ora + Number(a.p_delta) > tot) return { data: [], error: null };
      o.refunded_amount_cents = ora + Number(a.p_delta);
      finto.prenotazioni.push({ order_id: String(o.id), chiave, centesimi: Number(a.p_delta), preso_il: Date.now() });
      return { data: [{ totale_rimborsato: o.refunded_amount_cents, totale_ordine: tot, prenotazione: 'nuova' }], error: null };
    }
    if (nome === 'rimborso_gia_prenotato') {
      return { data: finto.prenotazioni.some((p) => p.order_id === a.p_order_id && p.chiave === a.p_chiave), error: null };
    }
    return rpc(nome, a);
  };
}

beforeEach(() => {
  finto.utente = 'giulia';
  finto.resoCade = false;
  finto.giuAlSegno = false;
  finto.giu = false;
  finto.prenotazioni = [];
  finto.storni = [];
  finto.db = creaFintoDatabase({
    orders: [coiCrediti(ORDINE)],
    returns: [],
    order_items: [],
    disputes: [],
    profiles: [{ id: 'admin-1', role: 'admin' }, { id: 'negozio', role: 'seller' }, { id: 'giulia', role: 'buyer' }],
    notifications: [],
    cod_reconciliations: [],
  });
  finto.db.email.giulia = 'giulia.bianchi@example.it';
  conIGuasti(finto.db);
});

async function apriEDecidi(importoCents: number): Promise<{ id: string; deciso: Response }> {
  const aperto = await (apriReso as unknown as Rotta)(
    new Request('http://localhost/api/returns/create', json({ orderId: ORDINE, reason: 'DAMAGED', description: 'Arrivato rotto, la scatola era schiacciata' })),
    undefined,
  );
  expect(aperto.status).toBe(201);
  const id = (await aperto.json()).id as string;
  finto.utente = 'negozio';
  const deciso = await (decidi as unknown as Rotta)(
    new Request('http://localhost/x', json({ decision: 'APPROVED', refundAmountCents: importoCents })),
    { params: Promise.resolve({ id }) },
  );
  return { id, deciso };
}

const avanzaA = (id: string, corpo: Record<string, unknown>) =>
  (avanza as unknown as Rotta)(new Request('http://localhost/x', json(corpo)), { params: Promise.resolve({ id }) });

describe('onda 3 · R03-004 — il reso col credito ripreso dopo un guasto', () => {
  it('A) rimborso PIENO: dopo decide (500) «rimborsato» lo registra, non risponde «già rimborsato per intero»', async () => {
    finto.resoCade = true;
    const { id, deciso } = await apriEDecidi(4000);
    expect(deciso.status).toBe(500);
    expect(Number(finto.db.tabelle.orders[0].refunded_amount_cents)).toBe(4000);

    // «Chiudi senza rimborso» non passa: il credito è già in tasca alla cliente.
    const chiuso = await avanzaA(id, { stato: 'CANCELED' });
    expect(chiuso.status, 'il reso col credito già uscito si chiude «senza rimborso»').toBe(409);

    expect((await avanzaA(id, { stato: 'RECEIVED' })).status).toBe(200);
    const rimborsato = await avanzaA(id, { stato: 'REFUNDED' });
    expect(rimborsato.status, `il reso col rimborso pieno già uscito non si chiude: ${await rimborsato.clone().text()}`).toBe(200);

    const ordine = finto.db.tabelle.orders[0];
    expect(Number(ordine.refunded_amount_cents)).toBe(4000);
    expect(Number(ordine.seller_payout_reversed_cents), 'quota del negozio tolta una volta sola').toBe(3600);
    expect(finto.db.diarioCredito.filter((r) => r.ref === `return_${id}`).reduce((s, r) => s + r.cents, 0)).toBe(4000);
    expect(finto.db.tabelle.returns[0].status).toBe('REFUNDED');
    expect(finto.db.tabelle.returns[0].refund_id).toBe(`wallet:return_${id}`);
  }, 60000);

  it('B) il database cade sulla scrittura del segno: alla ripresa la quota del negozio non si toglie due volte', async () => {
    finto.giuAlSegno = true;
    const { id, deciso } = await apriEDecidi(2000);
    expect(deciso.status).toBe(500);
    expect(finto.db.diarioCredito.filter((r) => r.ref === `return_${id}`), 'il credito non è uscito: la prova non ricrea il caso').toHaveLength(1);

    // Il database torna su; il tentativo di prima è morto da più di 10 minuti (prenotazione 'ripresa').
    finto.giu = false;
    for (const p of finto.prenotazioni) p.preso_il -= 11 * 60_000;
    expect((await avanzaA(id, { stato: 'RECEIVED' })).status).toBe(200);
    const rimborsato = await avanzaA(id, { stato: 'REFUNDED' });
    expect(rimborsato.status, await rimborsato.clone().text()).toBe(200);

    const ordine = finto.db.tabelle.orders[0];
    expect(Number(ordine.refunded_amount_cents), 'il rimborso è contato due volte sull ordine').toBe(2000);
    expect(Number(ordine.seller_payout_reversed_cents), 'al negozio la quota è stata tolta due volte').toBe(1800);
    expect(finto.db.diarioCredito.filter((r) => r.ref === `return_${id}`).reduce((s, r) => s + r.cents, 0), 'il credito esce una volta sola').toBe(2000);
    expect(String(ordine.stripe_refund_id)).toContain(`wallet:return_${id}`);
    expect(finto.db.tabelle.returns[0].status).toBe('REFUNDED');
  }, 60000);

  it('C) collaudo: rimborso PIENO e il database cade sulla scrittura quota+segno: non si chiude «senza rimborso», la ripresa finisce quota e segno', async () => {
    finto.giuAlSegno = true;
    const { id, deciso } = await apriEDecidi(4000);
    expect(deciso.status).toBe(500);
    const dopoIlGuasto = finto.db.tabelle.orders[0];
    // Il caso del collaudo: credito uscito e prenotato, quota del negozio non tolta, nessun segno.
    expect(finto.db.diarioCredito.filter((r) => r.ref === `return_${id}`)).toHaveLength(1);
    expect(Number(dopoIlGuasto.refunded_amount_cents)).toBe(4000);
    expect(Number(dopoIlGuasto.seller_payout_reversed_cents)).toBe(0);
    expect(String(dopoIlGuasto.stripe_refund_id ?? '')).not.toContain('wallet:');

    finto.giu = false;
    for (const p of finto.prenotazioni) p.preso_il -= 11 * 60_000;
    const chiuso = await avanzaA(id, { stato: 'CANCELED' });
    expect(chiuso.status, 'il reso col credito già uscito (senza segno) si chiude «senza rimborso»').toBe(409);

    expect((await avanzaA(id, { stato: 'RECEIVED' })).status).toBe(200);
    const rimborsato = await avanzaA(id, { stato: 'REFUNDED' });
    expect(rimborsato.status, `la ripresa del rimborso pieno non si chiude: ${await rimborsato.clone().text()}`).toBe(200);

    const ordine = finto.db.tabelle.orders[0];
    expect(Number(ordine.refunded_amount_cents), 'il rimborso è contato due volte').toBe(4000);
    expect(Number(ordine.seller_payout_reversed_cents), 'al negozio la quota non è stata tolta').toBe(3600);
    expect(ordine.payment_status).toBe('REFUNDED');
    expect(String(ordine.stripe_refund_id)).toContain(`wallet:return_${id}`);
    expect(finto.db.diarioCredito.filter((r) => r.ref === `return_${id}`).reduce((s, r) => s + r.cents, 0), 'il credito esce una volta sola').toBe(4000);
    expect(finto.db.tabelle.returns[0].status).toBe('REFUNDED');
  }, 60000);

  it('D) collaudo: bonifico al negozio già partito, il database cade sul segno dopo lo storno: la ripresa non storna una seconda volta', async () => {
    Object.assign(finto.db.tabelle.orders[0], { payout_status: 'TRANSFERRED', stripe_transfer_id: 'tr_1' });
    finto.giuAlSegno = true;
    const { id, deciso } = await apriEDecidi(2000);
    expect(deciso.status).toBe(500);
    expect(finto.storni.reduce((s, x) => s + x.amount, 0), 'la prova non ricrea il caso: lo storno non è uscito').toBe(1800);

    finto.giu = false;
    for (const p of finto.prenotazioni) p.preso_il -= 11 * 60_000;
    expect((await avanzaA(id, { stato: 'RECEIVED' })).status).toBe(200);
    const rimborsato = await avanzaA(id, { stato: 'REFUNDED' });
    expect(rimborsato.status, await rimborsato.clone().text()).toBe(200);

    const ordine = finto.db.tabelle.orders[0];
    expect(finto.storni.reduce((s, x) => s + x.amount, 0), 'la quota del negozio è stata stornata due volte').toBe(1800);
    expect(Number(ordine.seller_payout_reversed_cents)).toBe(1800);
    expect(Number(ordine.refunded_amount_cents)).toBe(2000);
    expect(String(ordine.stripe_refund_id)).toContain(`wallet:return_${id}`);
    expect(finto.db.tabelle.returns[0].status).toBe('REFUNDED');
  }, 60000);
});
