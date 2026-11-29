/**
 * 28/11/2026 (R13-021, onda 3, rifatta dopo il collaudo) — L'ESCLUSIONE DAL RECESSO SI LEGGE COM'ERA
 * QUANDO IL CLIENTE HA COMPRATO.
 *
 * La rotta dei resi leggeva l'esclusione del prodotto com'è adesso. Il forno vende la torta di mele
 * lunedì (scheda: «Reso entro 14 giorni»), mercoledì spunta «escluso dal recesso», giovedì la
 * cliente chiede il reso per «Cambio idea»: rifiutato, con una promessa che al momento dell'acquisto
 * diceva il contrario (art. 49 c.1 lett. m Cod. Cons.).
 *
 * La prima cura (una data di «scheda cambiata» sul prodotto) toglieva agli ordini più vecchi TUTTE
 * le esclusioni, anche quelle per legge: il collaudo ha mostrato un pane del Panificio, venduto,
 * a cui il forno aggiungeva «Conservazione: Luogo fresco e asciutto», tornare recedibile (201).
 * Ora ogni riga d'ordine porta la copia di categoria, conservazione e spunta di quando è nata
 * (`order_items.recesso_all_acquisto`, migrazione 999zb) e la regola gira su quella.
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
import { prodottiAllAcquisto } from '@/lib/ordini/recesso';

const ORDINE = '11111111-1111-4111-8111-111111111111';
const RIGA = '22222222-2222-4222-8222-222222222222';
const giorni = (n: number) => new Date(Date.now() - n * 24 * 3600_000).toISOString();

function richiesta(corpo: Riga): never {
  return new Request('http://localhost/api/returns/create', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corpo),
  }) as never;
}

const cambioIdea = () => POST(richiesta({ orderId: ORDINE, orderItemId: RIGA, reason: 'CHANGED_MIND' }));

/** La riga d'ordine, con la copia dell'acquisto se c'è. */
function riga(prodotto: string | null, nome: string, acquisto?: Riga) {
  db.tabelle.order_items = [{
    id: RIGA, order_id: ORDINE, product_id: prodotto, product_name: nome,
    ...(acquisto ? { recesso_all_acquisto: acquisto } : {}),
  }];
}

beforeEach(() => {
  db.tabelle = {
    // L'ordine è nato lunedì (4 giorni fa), consegnato martedì.
    orders: [{
      id: ORDINE, user_id: 'cliente-1', seller_id: 'pane-quotidiano', delivery_status: 'DELIVERED',
      delivered_at: giorni(3), total_price: 18, created_at: giorni(4),
    }],
    order_items: [],
    products: [],
    categories: [
      { id: 'cat-alimentari', slug: 'alimentari', parent_id: null },
      { id: 'cat-dispensa', slug: 'alimentari-dispensa', parent_id: 'cat-alimentari' },
      { id: 'cat-panificio', slug: 'panificio', parent_id: 'cat-alimentari' },
      { id: 'cat-pane-speciale', slug: 'pane-di-segale', parent_id: 'cat-panificio' },
      { id: 'cat-abbigliamento', slug: 'abbigliamento', parent_id: null },
    ],
    returns: [],
    notifications: [],
  };
});

describe('R13-021 · un\'esclusione arrivata DOPO l\'acquisto non toglie il recesso', () => {
  it('IL CASO CHE ROMPEVA — la torta spuntata dopo la vendita: «Cambio idea» passa, e la pagina lo offre', async () => {
    db.tabelle.products = [{ id: 'torta', name: 'Torta di mele', non_recedibile: true, category_id: 'cat-dispensa', attributes: {} }];
    riga('torta', 'Torta di mele', { category_id: 'cat-dispensa', attributes: {}, non_recedibile: false });
    const res = await cambioIdea();
    expect(res.status, 'la spunta messa dopo la vendita toglie il recesso a chi aveva già comprato').toBe(201);
    const pagina = await (GET as unknown as (r: Request) => Promise<Response>)(
      new Request(`http://localhost/api/returns/create?orderId=${ORDINE}&orderItemId=${RIGA}`),
    );
    expect(((await pagina.json()) as { rifiuto: unknown }).rifiuto).toBeNull();
  });

  it('IL CASO CHE ROMPEVA — spostata nel Panificio dopo l\'acquisto: vale la Dispensa di allora', async () => {
    db.tabelle.products = [{ id: 'torta', name: 'Torta di mele', non_recedibile: false, category_id: 'cat-panificio', attributes: {} }];
    riga('torta', 'Torta di mele', { category_id: 'cat-dispensa', attributes: {}, non_recedibile: false });
    expect((await cambioIdea()).status).toBe(201);
  });

  it('segnata «Frigorifero» dopo l\'acquisto: vale la conservazione di allora', async () => {
    db.tabelle.products = [{ id: 'torta', name: 'Torta di mele', non_recedibile: false, category_id: 'cat-dispensa', attributes: { conservazione: 'Frigorifero' } }];
    riga('torta', 'Torta di mele', { category_id: 'cat-dispensa', attributes: {}, non_recedibile: false });
    expect((await cambioIdea()).status).toBe(201);
  });
});

describe('R13-021 (collaudo) · un ritocco della scheda non toglie l\'esclusione che c\'era all\'acquisto', () => {
  it('IL CASO DEL COLLAUDO — al pane del Panificio il forno aggiunge «Conservazione: Luogo fresco e asciutto»: resta rifiutato', async () => {
    db.tabelle.products = [{ id: 'pane', name: 'Pane casereccio', non_recedibile: false, category_id: 'cat-panificio',
      attributes: { Conservazione: 'Luogo fresco e asciutto' } }];
    riga('pane', 'Pane casereccio', { category_id: 'cat-panificio', attributes: {}, non_recedibile: false });
    const res = await cambioIdea();
    expect(res.status, 'il pane comprato quando era già Panificio diventa recedibile per un ritocco della scheda').toBe(400);
    expect(db.tabelle.returns).toHaveLength(0);
  });

  it('IL CASO DEL COLLAUDO, com\'era scritto: il prodotto con la data di «scheda cambiata» dopo l\'ordine resta escluso', async () => {
    // La prova del collaudo (collaudo3-r13-021-il-pane-ritoccato), riga senza copia: vale il prodotto
    // com'è, e una data sul prodotto non toglie più niente.
    db.tabelle.products = [{ id: 'pane', name: 'Pane casereccio', non_recedibile: false, category_id: 'cat-panificio',
      attributes: { Conservazione: 'Luogo fresco e asciutto' }, recesso_cambiato_il: giorni(1) }];
    riga('pane', 'Pane casereccio');
    expect((await cambioIdea()).status).toBe(400);
  });

  it('il pane spostato dal Panificio a una sua sottocategoria, o la conservazione cambiata su un fresco da frigo: restano rifiutati', async () => {
    db.tabelle.products = [{ id: 'pane', name: 'Pane di segale', non_recedibile: false, category_id: 'cat-pane-speciale', attributes: {} }];
    riga('pane', 'Pane di segale', { category_id: 'cat-panificio', attributes: {}, non_recedibile: false });
    expect((await cambioIdea()).status).toBe(400);
    db.tabelle.products = [{ id: 'mozza', name: 'Mozzarella', non_recedibile: false, category_id: 'cat-alimentari', attributes: { conservazione: 'Luogo fresco e asciutto' } }];
    riga('mozza', 'Mozzarella', { category_id: 'cat-alimentari', attributes: { Conservazione: 'Frigorifero' }, non_recedibile: false });
    expect((await cambioIdea()).status).toBe(400);
  });

  it('la spunta c\'era all\'acquisto e il forno l\'ha tolta dopo: la scheda diceva «escluso», resta rifiutato', async () => {
    db.tabelle.products = [{ id: 'torta', name: 'Torta su ordinazione', non_recedibile: false, category_id: 'cat-dispensa', attributes: {} }];
    riga('torta', 'Torta su ordinazione', { category_id: 'cat-dispensa', attributes: {}, non_recedibile: true });
    expect((await cambioIdea()).status).toBe(400);
  });

  it('la copia segue anche la regola di R13-002: una spunta su un maglione non toglie il recesso', async () => {
    db.tabelle.products = [{ id: 'maglione', name: 'Maglione', non_recedibile: false, category_id: 'cat-abbigliamento', attributes: {} }];
    riga('maglione', 'Maglione', { category_id: 'cat-abbigliamento', attributes: {}, non_recedibile: true });
    expect((await cambioIdea()).status).toBe(201);
  });

  it('righe senza copia (nate prima della 999zb): vale il prodotto com\'è, come prima; tolto dal catalogo e senza copia: recedibile', async () => {
    db.tabelle.products = [{ id: 'torta', name: 'Torta di mele', non_recedibile: true, category_id: 'cat-dispensa', attributes: {} }];
    riga('torta', 'Torta di mele');
    expect((await cambioIdea()).status).toBe(400);
    db.tabelle.products = [];
    riga(null, 'Torta di mele');
    expect((await cambioIdea()).status).toBe(201);
  });

  it('tolto dal catalogo dopo, ma con la copia: l\'esclusione dell\'acquisto vale ancora', async () => {
    riga(null, 'Pane casereccio', { category_id: 'cat-panificio', attributes: {}, non_recedibile: false });
    expect((await cambioIdea()).status).toBe(400);
  });
});

describe('R13-021 · la regola pura', () => {
  it('la copia prende il posto di categoria, conservazione e spunta del prodotto di oggi; il resto del prodotto resta', () => {
    const [p] = prodottiAllAcquisto(
      [{ product_id: 'x', product_name: 'Pane', recesso_all_acquisto: { category_id: 'c1', attributes: { conservazione: 'Frigorifero' }, non_recedibile: true } }],
      [{ id: 'x', name: 'Pane casereccio', non_recedibile: false, category_id: 'c2', attributes: { allergeni: 'Glutine' } }],
    );
    expect(p).toMatchObject({ name: 'Pane casereccio', category_id: 'c1', attributes: { conservazione: 'Frigorifero' }, non_recedibile: true });
  });

  it('una copia illeggibile vale come assente', () => {
    const [p] = prodottiAllAcquisto(
      [{ product_id: 'x', recesso_all_acquisto: 'boh' }],
      [{ id: 'x', name: 'Torta', non_recedibile: true, category_id: 'c2' }],
    );
    expect(p).toMatchObject({ non_recedibile: true, category_id: 'c2' });
  });
});
