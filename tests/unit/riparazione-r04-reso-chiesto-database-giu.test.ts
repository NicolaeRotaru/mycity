/**
 * R04 — SE IL DATABASE NON RISPONDE, CHI CHIEDE UN RESO NON DEVE LEGGERE «ORDINE NON TROVATO»
 * O «L'ARTICOLO NON È DI QUEST'ORDINE».
 *
 * La lettura dell'ordine trattava ogni errore come assenza (404), e la verifica dell'articolo non
 * guardava l'errore (400). Una lettura caduta è un guasto passeggero: 503 «riprova». PGRST116
 * («nessuna riga») resta il solo «non c'è», come in decide e avanza.
 *
 * La rotta è quella vera; la banca dati è finta, risponde secondo i filtri e cade a comando.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type Riga = Record<string, unknown>;

const GIU = { code: '08006', message: 'connessione persa' };
const NESSUNA_RIGA = { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' };

const db = vi.hoisted(() => ({
  tabelle: {} as Record<string, Array<Record<string, unknown>>>,
  /** Le tabelle la cui lettura cade. */
  giu: new Set<string>(),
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
  const cade = () => db.giu.has(nome);
  const c: Record<string, unknown> = {
    select: () => c,
    eq: (k: string, v: unknown) => (filtri.push((r) => r[k] === v), c),
    in: (k: string, vs: unknown[]) => (filtri.push((r) => vs.includes(r[k])), c),
    limit: () => c,
    order: () => c,
    single: async () => (cade()
      ? { data: null, error: GIU }
      : { data: righe()[0] ?? null, error: righe()[0] ? null : NESSUNA_RIGA }),
    maybeSingle: async () => (cade() ? { data: null, error: GIU } : { data: righe()[0] ?? null, error: null }),
    insert: (v: Riga) => {
      const riga = { id: `ret-${(db.tabelle[nome] ?? []).length + 1}`, ...v };
      (db.tabelle[nome] ??= []).push(riga);
      const fatto = { data: { id: riga.id }, error: null };
      return { select: () => ({ single: async () => fatto }), then: (ok: (r: unknown) => unknown) => Promise.resolve(fatto).then(ok) };
    },
    then: (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) =>
      Promise.resolve(cade() ? { data: null, error: GIU } : { data: righe(), error: null }).then(ok, ko),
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
const RIGA = '22222222-2222-4222-8222-222222222222';
const ALTRA_RIGA = '33333333-3333-4333-8333-333333333333';

function richiesta(corpo: Riga): never {
  return new Request('http://localhost/api/returns/create', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corpo),
  }) as never;
}

async function errore(res: Response): Promise<string> {
  const j = (await res.json()) as { error?: { message?: string } | string; message?: string };
  return typeof j.error === 'string' ? j.error : (j.error?.message ?? j.message ?? '');
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T18:30:00Z'));
  db.giu.clear();
  db.tabelle = {
    orders: [{
      id: ORDINE, user_id: 'cliente-1', seller_id: 'negozio-1', delivery_status: 'DELIVERED',
      delivered_at: '2026-12-04T10:00:00Z', total_price: 9, created_at: '2026-12-04T08:00:00Z',
    }],
    order_items: [{ id: RIGA, order_id: ORDINE, product_id: 'vaso', product_name: 'Vaso di ceramica' }],
    products: [{ id: 'vaso', name: 'Vaso di ceramica', category_id: null, non_recedibile: false, attributes: {} }],
    categories: [],
    returns: [],
    notifications: [],
  };
});

afterEach(() => {
  vi.useRealTimers();
});

describe('R04 · chiedere un reso col database che non risponde', () => {
  it('la lettura dell\'ordine cade: 503 «riprova», non «Ordine non trovato»', async () => {
    db.giu.add('orders');
    const res = await POST(richiesta({ orderId: ORDINE, reason: 'DAMAGED' }));
    expect(res.status).toBe(503);
    const msg = await errore(res);
    expect(msg).not.toMatch(/non trovato/i);
    expect(msg).toMatch(/riprova/i);
    expect(db.tabelle.returns).toHaveLength(0);
  });

  it('controprova: l\'ordine non c\'è davvero (PGRST116): resta 404 «Ordine non trovato»', async () => {
    db.tabelle.orders = [];
    const res = await POST(richiesta({ orderId: ORDINE, reason: 'DAMAGED' }));
    expect(res.status).toBe(404);
    expect(await errore(res)).toBe('Ordine non trovato');
  });

  it('la verifica dell\'articolo cade: 503 «riprova», non «non appartiene a questo ordine»', async () => {
    db.giu.add('order_items');
    const res = await POST(richiesta({ orderId: ORDINE, orderItemId: RIGA, reason: 'DAMAGED' }));
    expect(res.status).toBe(503);
    const msg = await errore(res);
    expect(msg).not.toMatch(/non appartiene/);
    expect(msg).toMatch(/riprova/i);
    expect(db.tabelle.returns).toHaveLength(0);
  });

  it('controprova: l\'articolo è di un altro ordine: resta 400 «non appartiene a questo ordine»', async () => {
    const res = await POST(richiesta({ orderId: ORDINE, orderItemId: ALTRA_RIGA, reason: 'DAMAGED' }));
    expect(res.status).toBe(400);
    expect(await errore(res)).toMatch(/non appartiene a questo ordine/);
  });

  it('controprova: tutto risponde, il reso dell\'articolo nasce', async () => {
    const res = await POST(richiesta({ orderId: ORDINE, orderItemId: RIGA, reason: 'DAMAGED' }));
    expect(res.status).toBe(201);
    expect(db.tabelle.returns).toHaveLength(1);
  });
});
