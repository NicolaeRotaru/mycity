/**
 * 28/11/2026 (R13-021, onda 3) — LA SCHEDA CAMBIATA DOPO LA VENDITA NON TOGLIE IL RECESSO.
 *
 * La rotta dei resi leggeva l'esclusione del prodotto com'è adesso. Il forno vende la torta di
 * mele lunedì (scheda: «Reso entro 14 giorni»), mercoledì spunta «escluso dal recesso», giovedì
 * la cliente chiede il reso per «Cambio idea»: rifiutato, con una promessa che al momento
 * dell'acquisto diceva il contrario (art. 49 c.1 lett. m Cod. Cons.). Ora il prodotto ricorda
 * quando è cambiato ciò che decide il recesso (`recesso_cambiato_il`, migrazione onda3_R13_1) e
 * per gli ordini nati prima vale com'era.
 *
 * La rotta è quella vera; la banca dati è finta e risponde secondo i filtri.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

type Riga = Record<string, unknown>;

const db = vi.hoisted(() => ({ tabelle: {} as Record<string, Array<Record<string, unknown>>> }));

vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit: (_o: unknown, handler: (ctx: { user: { id: string }; req: Request }) => unknown) =>
    (req: Request) => handler({ user: { id: 'cliente-1' }, req }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: () => undefined, warn: () => undefined, info: () => undefined } }));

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
  getAdminSupabase: () => ({ from: (t: string) => tavola(t) }),
}));

import { GET, POST } from '@/app/api/returns/create/route';
import { comeAllAcquisto } from '@/lib/ordini/recesso';

const ORDINE = '11111111-1111-4111-8111-111111111111';
const RIGA_TORTA = '22222222-2222-4222-8222-222222222222';
const giorni = (n: number) => new Date(Date.now() - n * 24 * 3600_000).toISOString();

function richiesta(corpo: Riga): never {
  return new Request('http://localhost/api/returns/create', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corpo),
  }) as never;
}

beforeEach(() => {
  db.tabelle = {
    // L'ordine è nato lunedì (4 giorni fa), consegnato martedì.
    orders: [{
      id: ORDINE, user_id: 'cliente-1', seller_id: 'pane-quotidiano', delivery_status: 'DELIVERED',
      delivered_at: giorni(3), total_price: 18, created_at: giorni(4),
    }],
    order_items: [{ id: RIGA_TORTA, order_id: ORDINE, product_id: 'torta', product_name: 'Torta di mele' }],
    // Mercoledì (2 giorni fa) il forno ha spuntato «escluso dal recesso».
    products: [{ id: 'torta', name: 'Torta di mele', non_recedibile: true, category_id: 'cat-dispensa', recesso_cambiato_il: giorni(2) }],
    categories: [
      { id: 'cat-alimentari', slug: 'alimentari', parent_id: null },
      { id: 'cat-dispensa', slug: 'alimentari-dispensa', parent_id: 'cat-alimentari' },
      { id: 'cat-panificio', slug: 'panificio', parent_id: 'cat-alimentari' },
    ],
    returns: [],
    notifications: [],
  };
});

describe('R13-021 · la torta spuntata DOPO l\'acquisto', () => {
  it('IL CASO CHE ROMPEVA — «Cambio idea» sulla torta comprata prima della spunta: il reso nasce', async () => {
    const res = await POST(richiesta({ orderId: ORDINE, orderItemId: RIGA_TORTA, reason: 'CHANGED_MIND' }));
    expect(res.status, 'la spunta messa dopo la vendita toglie il recesso a chi aveva già comprato').toBe(201);
    expect(db.tabelle.returns).toHaveLength(1);
  });

  it('IL CASO CHE ROMPEVA — la pagina del reso offre ancora «Ho cambiato idea»', async () => {
    const res = await (GET as unknown as (r: Request) => Promise<Response>)(
      new Request(`http://localhost/api/returns/create?orderId=${ORDINE}&orderItemId=${RIGA_TORTA}`),
    );
    expect(((await res.json()) as { rifiuto: unknown }).rifiuto).toBeNull();
  });

  it('IL CASO CHE ROMPEVA — spostata nel Panificio dopo l\'acquisto: vale com\'era', async () => {
    db.tabelle.products[0] = { id: 'torta', name: 'Torta di mele', non_recedibile: false, category_id: 'cat-panificio', recesso_cambiato_il: giorni(1) };
    const res = await POST(richiesta({ orderId: ORDINE, orderItemId: RIGA_TORTA, reason: 'CHANGED_MIND' }));
    expect(res.status).toBe(201);
  });

  it('controprova: la spunta c\'era già quando ha comprato → rifiutato', async () => {
    db.tabelle.products[0].recesso_cambiato_il = giorni(10);
    const res = await POST(richiesta({ orderId: ORDINE, orderItemId: RIGA_TORTA, reason: 'CHANGED_MIND' }));
    expect(res.status).toBe(400);
    expect(db.tabelle.returns).toHaveLength(0);
  });

  it('controprova: senza la data (prima della migrazione) il prodotto resta com\'è', async () => {
    delete db.tabelle.products[0].recesso_cambiato_il;
    const res = await POST(richiesta({ orderId: ORDINE, orderItemId: RIGA_TORTA, reason: 'CHANGED_MIND' }));
    expect(res.status).toBe(400);
  });

  it('la regola pura: cambiato dopo l\'ordine → nessuna esclusione; prima, o data illeggibile → com\'è', () => {
    const p = { name: 'Torta', non_recedibile: true, category_id: 'c', attributes: { conservazione: 'Frigorifero' } };
    expect(comeAllAcquisto([{ ...p, recesso_cambiato_il: '2026-11-20T10:00:00Z' }], '2026-11-19T10:00:00Z')[0])
      .toMatchObject({ non_recedibile: false, category_id: null, attributes: null });
    expect(comeAllAcquisto([{ ...p, recesso_cambiato_il: '2026-11-18T10:00:00Z' }], '2026-11-19T10:00:00Z')[0]).toMatchObject(p);
    expect(comeAllAcquisto([{ ...p, recesso_cambiato_il: 'boh' }], '2026-11-19T10:00:00Z')[0]).toMatchObject(p);
    expect(comeAllAcquisto([{ ...p, recesso_cambiato_il: '2026-11-20T10:00:00Z' }], null)[0]).toMatchObject(p);
  });
});
