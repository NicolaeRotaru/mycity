/**
 * R08-001 (4/12/2026) — LA ROTTA DEL RESO: IL RIPENSAMENTO SI RIFIUTA SOLO SUI DEPERIBILI, E IL
 * DEPERIBILE LO DICE UN CAMPO DEL PRODOTTO O DELLA SUA CATEGORIA, MAI IL NOME.
 *
 * Scelta della regista per R08: «Ho cambiato idea» (CHANGED_MIND) si rifiuta solo sui prodotti che un
 * campo dice deperibili: la categoria dei freschi (Panificio e le altre di CATEGORIE_DEPERIBILI, anche
 * una loro sottocategoria), la conservazione «Frigorifero» (`attributes.conservazione`), la spunta del
 * negozio (`products.non_recedibile`, migrazione 180) su un alimento. Il reso per difetto o errore
 * (DAMAGED, WRONG_ITEM, NOT_AS_DESCRIBED) passa sempre. La stessa funzione risponde alla pagina (GET)
 * e decide l'invio (POST).
 *
 * La rotta è quella vera; la banca dati è finta e risponde secondo i filtri.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

type Riga = Record<string, unknown>;

const db = vi.hoisted(() => ({
  tabelle: {} as Record<string, Array<Record<string, unknown>>>,
}));

vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit: (_o: unknown, handler: (ctx: { user: { id: string }; req: Request }) => unknown) =>
    (req: Request) => handler({ user: { id: 'cliente-1' }, req }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: () => undefined, warn: () => undefined, info: () => undefined } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: async () => ({ ok: true }) }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: async () => undefined }));
vi.mock('@/lib/ordini/campanella', () => ({ scriviCampanella: async () => undefined }));

function tavola(nome: string) {
  const filtri: Array<(r: Riga) => boolean> = [];
  const righe = () => (db.tabelle[nome] ?? []).filter((r) => filtri.every((f) => f(r)));
  const c: Record<string, unknown> = {
    select: () => c,
    eq: (k: string, v: unknown) => (filtri.push((r) => r[k] === v), c),
    in: (k: string, vs: unknown[]) => (filtri.push((r) => vs.includes(r[k])), c),
    limit: () => c,
    order: () => c,
    single: async () => ({ data: righe()[0] ?? null, error: righe()[0] ? null : { message: 'nessuna riga' } }),
    maybeSingle: async () => ({ data: righe()[0] ?? null, error: null }),
    insert: (v: Riga) => {
      const riga = { id: `ret-${(db.tabelle[nome] ?? []).length + 1}`, ...v };
      (db.tabelle[nome] ??= []).push(riga);
      const fatto = { data: { id: riga.id }, error: null };
      return { select: () => ({ single: async () => fatto }), then: (ok: (r: unknown) => unknown) => Promise.resolve(fatto).then(ok) };
    },
    then: (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) =>
      Promise.resolve({ data: righe(), error: null }).then(ok, ko),
  };
  return c;
}

vi.mock('@/lib/supabase/server', () => ({
  getServerSupabase: async () => ({ from: (t: string) => tavola(t) }),
  getAdminSupabase: () => ({
    from: (t: string) => tavola(t),
    auth: { admin: { getUserById: async () => ({ data: { user: { email: null } } }) } },
  }),
}));

import { GET, POST } from '@/app/api/returns/create/route';

const ORDINE = '11111111-1111-4111-8111-111111111111';
const RIGA_PANE = '22222222-2222-4222-8222-222222222222';
const RIGA_MIELE = '33333333-3333-4333-8333-333333333333';

function invio(corpo: Riga): never {
  return new Request('http://localhost/api/returns/create', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corpo),
  }) as never;
}
function domanda(orderItemId?: string): never {
  const q = new URLSearchParams({ orderId: ORDINE });
  if (orderItemId) q.set('orderItemId', orderItemId);
  return new Request(`http://localhost/api/returns/create?${q.toString()}`) as never;
}

beforeEach(() => {
  db.tabelle = {
    orders: [{
      id: ORDINE, user_id: 'cliente-1', seller_id: 'pane-quotidiano', delivery_status: 'DELIVERED',
      delivered_at: new Date(Date.now() - 24 * 3600_000).toISOString(), total_price: 9, created_at: new Date().toISOString(),
      payment_status: 'PAID',
    }],
    order_items: [{ id: RIGA_PANE, order_id: ORDINE, product_id: 'pane', product_name: 'Pane casereccio' }],
    // Il forno non ha toccato la spunta: è la categoria a dire che è pane.
    products: [
      { id: 'pane', name: 'Pane casereccio', non_recedibile: false, category_id: 'cat-panificio', attributes: {} },
      { id: 'miele', name: 'Miele di acacia', non_recedibile: false, category_id: 'cat-dispensa', attributes: {} },
    ],
    categories: [
      { id: 'cat-alimentari', slug: 'alimentari', parent_id: null },
      { id: 'cat-panificio', slug: 'panificio', parent_id: 'cat-alimentari' },
      { id: 'cat-dispensa', slug: 'alimentari-dispensa', parent_id: 'cat-alimentari' },
      { id: 'cat-bellezza', slug: 'bellezza', parent_id: null },
    ],
    returns: [],
  };
});

describe('R08-001 · la rotta del reso e il ripensamento sul pane', () => {
  it('ordine di pane (categoria Panificio, spunta spenta): «Cambio idea» rifiutato, nessun reso; la pagina riceve lo stesso rifiuto', async () => {
    const res = await POST(invio({ orderId: ORDINE, reason: 'CHANGED_MIND' }));
    expect(res.status, 'il ripensamento sul pane è stato accettato').toBe(400);
    expect(db.tabelle.returns).toHaveLength(0);
    const g = await GET(domanda());
    expect(g.status).toBe(200);
    expect(((await g.json()) as { rifiuto: string | null }).rifiuto).toMatch(/escluso dal recesso.*art\. 59/);
  });

  it('il deperibile lo dice anche la conservazione: una mozzarella sulla sola radice «Alimentari», «Frigorifero», è rifiutata', async () => {
    db.tabelle.products[0] = {
      id: 'pane', name: 'Mozzarella', non_recedibile: false, category_id: 'cat-alimentari', attributes: { conservazione: 'Frigorifero' },
    };
    const res = await POST(invio({ orderId: ORDINE, reason: 'CHANGED_MIND' }));
    expect(res.status).toBe(400);
    expect(db.tabelle.returns).toHaveLength(0);
  });

  it.each(['DAMAGED', 'WRONG_ITEM', 'NOT_AS_DESCRIBED'])('il pane arrivato con un difetto o sbagliato si rende sempre (%s → 201)', async (motivo) => {
    const res = await POST(invio({ orderId: ORDINE, reason: motivo }));
    expect(res.status, `il reso per ${motivo} sul pane è stato rifiutato`).toBe(201);
    expect(db.tabelle.returns).toHaveLength(1);
    expect(db.tabelle.returns[0].reason).toBe(motivo);
  });

  it('controprova: il miele della dispensa per ripensamento si rende (solo i deperibili sono esclusi)', async () => {
    db.tabelle.order_items = [{ id: RIGA_MIELE, order_id: ORDINE, product_id: 'miele', product_name: 'Miele di acacia' }];
    const g = await GET(domanda());
    expect(((await g.json()) as { rifiuto: string | null }).rifiuto).toBeNull();
    const res = await POST(invio({ orderId: ORDINE, reason: 'CHANGED_MIND' }));
    expect(res.status).toBe(201);
  });

  it('controprova: il nome non decide — un «Pane di sapone» della categoria Bellezza si rende per ripensamento', async () => {
    db.tabelle.products[0] = { id: 'pane', name: 'Pane di sapone al latte', non_recedibile: false, category_id: 'cat-bellezza', attributes: {} };
    db.tabelle.order_items = [{ id: RIGA_PANE, order_id: ORDINE, product_id: 'pane', product_name: 'Pane di sapone al latte' }];
    const res = await POST(invio({ orderId: ORDINE, reason: 'CHANGED_MIND' }));
    expect(res.status).toBe(201);
  });
});
