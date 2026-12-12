/**
 * R04 — «CONSEGNA TROPPO IN RITARDO» SUL PANE ARRIVA AL FORNO CON L'AVVISO DEI PRODOTTI ESCLUSI.
 *
 * «Altro» su un pane arrivava al negozio con la nota degli esclusi dal recesso, «Consegna troppo in
 * ritardo» no: un ripensamento travestito arrivava al forno senza avviso. Il reso nasce lo stesso
 * (decide il negozio), ma con la stessa nota di «Altro».
 *
 * La rotta è quella vera; la banca dati è finta e risponde secondo i filtri.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type Riga = Record<string, unknown>;

const db = vi.hoisted(() => ({
  tabelle: {} as Record<string, Array<Record<string, unknown>>>,
}));

vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit: (_o: unknown, handler: (ctx: { user: { id: string }; req: Request }) => unknown) =>
    (req: Request) => handler({ user: { id: 'cliente-1' }, req }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: () => undefined, warn: () => undefined, info: () => undefined } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: async () => ({ ok: true, id: 'msg-1' }) }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: async () => undefined }));

function tavola(nome: string) {
  const filtri: Array<(r: Riga) => boolean> = [];
  const righe = () => (db.tabelle[nome] ?? []).filter((r) => filtri.every((f) => f(r)));
  const c: Record<string, unknown> = {
    select: () => c,
    eq: (k: string, v: unknown) => (filtri.push((r) => r[k] === v), c),
    in: (k: string, vs: unknown[]) => (filtri.push((r) => vs.includes(r[k])), c),
    limit: () => c,
    order: () => c,
    single: async () => ({ data: righe()[0] ?? null, error: righe()[0] ? null : { code: 'PGRST116', message: 'nessuna riga' } }),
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
    auth: { admin: { getUserById: async () => ({ data: { user: null } }) } },
  }),
}));

import { POST } from '@/app/api/returns/create/route';

const ORDINE = '11111111-1111-4111-8111-111111111111';
const RIGA_A = '22222222-2222-4222-8222-222222222222';

function richiesta(corpo: Riga): never {
  return new Request('http://localhost/api/returns/create', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corpo),
  }) as never;
}

function ordineCon(p: { id: string; name: string; category_id: string | null }) {
  db.tabelle.order_items = [{ id: RIGA_A, order_id: ORDINE, product_id: p.id, product_name: p.name }];
  db.tabelle.products = [{ non_recedibile: false, attributes: {}, ...p }];
}

const nota = () => String(db.tabelle.returns[0]?.notes ?? '');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T18:30:00Z'));
  db.tabelle = {
    orders: [{
      id: ORDINE, user_id: 'cliente-1', seller_id: 'negozio-1', delivery_status: 'DELIVERED',
      delivered_at: '2026-12-05T11:00:00Z', total_price: 4, created_at: '2026-12-05T07:00:00Z',
    }],
    order_items: [],
    products: [],
    categories: [
      { id: 'cat-alimentari', slug: 'alimentari', parent_id: null },
      { id: 'cat-panificio', slug: 'panificio', parent_id: 'cat-alimentari' },
      { id: 'cat-casa', slug: 'casa', parent_id: null },
    ],
    returns: [],
    notifications: [],
  };
});

afterEach(() => {
  vi.useRealTimers();
});

describe('R04 · «consegna troppo in ritardo» sul pane', () => {
  it('il reso nasce, e la nota dice al forno che il pane è escluso dal recesso', async () => {
    ordineCon({ id: 'pane', name: 'Pane casereccio', category_id: 'cat-panificio' });
    const res = await POST(richiesta({ orderId: ORDINE, reason: 'LATE', notes: 'arrivato tardi' }));
    expect(res.status).toBe(201);
    expect(nota()).toMatch(/^arrivato tardi/);
    expect(nota(), 'il forno non sa che il pane è escluso dal recesso').toMatch(/escluso dal recesso/);
  });

  it('come «Altro»: la stessa nota', async () => {
    ordineCon({ id: 'pane', name: 'Pane casereccio', category_id: 'cat-panificio' });
    await POST(richiesta({ orderId: ORDINE, reason: 'OTHER' }));
    const diAltro = nota();
    db.tabelle.returns = [];
    await POST(richiesta({ orderId: ORDINE, reason: 'LATE' }));
    expect(nota()).toBe(diAltro);
  });

  it('controprova: in ritardo su un vaso (recedibile) nessuna nota degli esclusi', async () => {
    ordineCon({ id: 'vaso', name: 'Vaso di ceramica', category_id: 'cat-casa' });
    const res = await POST(richiesta({ orderId: ORDINE, reason: 'LATE' }));
    expect(res.status).toBe(201);
    expect(nota()).not.toMatch(/escluso dal recesso/);
  });

  it('controprova: «danneggiato» sul pane resta senza nota', async () => {
    ordineCon({ id: 'pane', name: 'Pane casereccio', category_id: 'cat-panificio' });
    const res = await POST(richiesta({ orderId: ORDINE, reason: 'DAMAGED' }));
    expect(res.status).toBe(201);
    expect(nota()).not.toMatch(/escluso dal recesso/);
  });
});
