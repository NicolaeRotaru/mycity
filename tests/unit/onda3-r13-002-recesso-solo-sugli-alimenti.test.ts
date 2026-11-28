/**
 * 28/11/2026 (R13-002, onda 3) — IL NEGOZIO NON TOGLIE IL RIPENSAMENTO A UN MAGLIONE.
 *
 * La spunta «Escluso dal recesso» era un interruttore libero: una merceria la spuntava su un
 * maglione da 60 €, la porta del venditore la scriveva, e al «Cambio idea» la rotta dei resi
 * rifiutava scrivendo a nome di MyCity che il maglione «è fresco o fatto su ordinazione, e la legge
 * non permette il reso». Il fatto firmato `legale.recesso-esclusi` esclude solo i freschi e quello
 * che si prepara su ordinazione. Ora: la spunta vale solo su un alimento (porta del venditore,
 * rotta dei resi, database con la migrazione onda3_R13_1), e il rifiuto dice il motivo vero.
 *
 * La rotta e la porta sono quelle vere; la banca dati è finta e risponde secondo i filtri.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

type Riga = Record<string, unknown>;

const db = vi.hoisted(() => ({
  tabelle: {} as Record<string, Array<Record<string, unknown>>>,
  errori: {} as Record<string, unknown>,
}));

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
    update: (v: Riga) => {
      const u: Record<string, unknown> = {
        eq: (k: string, val: unknown) => (filtri.push((r) => r[k] === val), u),
        select: async () => ({ data: righe().map((r) => Object.assign(r, v)), error: null }),
        then: (ok: (r: unknown) => unknown) => Promise.resolve((righe().forEach((r) => Object.assign(r, v)), { error: null })).then(ok),
      };
      return u;
    },
    then: (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) =>
      Promise.resolve(db.errori[nome] ? { data: null, error: db.errori[nome] } : { data: righe(), error: null }).then(ok, ko),
  };
  return c;
}

vi.mock('@/lib/supabase/server', () => ({
  getServerSupabase: async () => ({ from: (t: string) => tavola(t) }),
  getAdminSupabase: () => ({ from: (t: string) => tavola(t) }),
}));

import { POST } from '@/app/api/returns/create/route';
import { salvaProdottoTracciato, DaCompletare, type ClientDelCatalogo } from '@/lib/products/salvataggio-tracciato';
import { categoriaAlimentare, esclusioniDaApplicare, rifiutoDelRecesso } from '@/lib/ordini/recesso';

const ORDINE = '11111111-1111-4111-8111-111111111111';
const RIGA_MAGLIONE = '22222222-2222-4222-8222-222222222222';
const RIGA_TORTA = '33333333-3333-4333-8333-333333333333';
const RIGA_PANE = '44444444-4444-4444-8444-444444444444';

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

const CATEGORIE = [
  { id: 'cat-alimentari', slug: 'alimentari', parent_id: null },
  { id: 'cat-panificio', slug: 'panificio', parent_id: 'cat-alimentari' },
  { id: 'cat-dispensa', slug: 'alimentari-dispensa', parent_id: 'cat-alimentari' },
  { id: 'cat-abbigliamento', slug: 'abbigliamento', parent_id: null },
  { id: 'cat-maglieria', slug: 'abbigliamento-maglieria', parent_id: 'cat-abbigliamento' },
  // Una radice nuova creata dal pannello con l'obbligo degli allergeni (363): è un alimento.
  { id: 'cat-gastronomia', slug: 'gastronomia', parent_id: null, richiede_dichiarazioni_alimentari: true },
];

beforeEach(() => {
  db.errori = {};
  db.tabelle = {
    orders: [{
      id: ORDINE, user_id: 'cliente-1', seller_id: 'merceria', delivery_status: 'DELIVERED',
      delivered_at: new Date(Date.now() - 2 * 24 * 3600_000).toISOString(), total_price: 90, created_at: new Date(Date.now() - 3 * 24 * 3600_000).toISOString(),
    }],
    order_items: [
      { id: RIGA_MAGLIONE, order_id: ORDINE, product_id: 'maglione', product_name: 'Maglione di lana' },
      { id: RIGA_TORTA, order_id: ORDINE, product_id: 'torta', product_name: 'Torta di compleanno' },
      { id: RIGA_PANE, order_id: ORDINE, product_id: 'pane', product_name: 'Pane casereccio' },
    ],
    products: [
      // La merceria ha spuntato «escluso dal recesso» sul maglione (prima del guardiano del database).
      { id: 'maglione', seller_id: 'merceria', name: 'Maglione di lana', non_recedibile: true, category_id: 'cat-maglieria' },
      { id: 'torta', seller_id: 'merceria', name: 'Torta di compleanno', non_recedibile: true, category_id: 'cat-dispensa' },
      { id: 'pane', seller_id: 'merceria', name: 'Pane casereccio', non_recedibile: false, category_id: 'cat-panificio' },
    ],
    categories: CATEGORIE.map((c) => ({ ...c })),
    returns: [],
    notifications: [],
  };
});

describe('R13-002 · la rotta dei resi: la spunta del negozio non toglie il recesso a un maglione', () => {
  it('IL CASO CHE ROMPEVA — maglione spuntato, «Cambio idea»: il reso nasce, nessun «è fresco»', async () => {
    const res = await POST(richiesta({ orderId: ORDINE, orderItemId: RIGA_MAGLIONE, reason: 'CHANGED_MIND' }));
    const testo = res.status === 201 ? '' : await errore(res);
    expect(testo, 'il sito rifiuta il ripensamento sul maglione').not.toMatch(/fresco|art\. 59/);
    expect(res.status).toBe(201);
    expect(db.tabelle.returns).toHaveLength(1);
  });

  it('la torta che il negozio ha spuntato (un alimento): rifiutata, e il motivo lo dice a nome del negozio', async () => {
    const res = await POST(richiesta({ orderId: ORDINE, orderItemId: RIGA_TORTA, reason: 'CHANGED_MIND' }));
    expect(res.status).toBe(400);
    const testo = await errore(res);
    expect(testo).toMatch(/Torta di compleanno.*escluso dal recesso: il negozio lo indica come alimento fresco o preparato su ordinazione/);
    expect(testo).not.toMatch(/: è fresco/);
    expect(db.tabelle.returns).toHaveLength(0);
  });

  it('il pane del Panificio (non spuntato): rifiutato perché si deteriora in fretta, lo dice il dato', async () => {
    const res = await POST(richiesta({ orderId: ORDINE, orderItemId: RIGA_PANE, reason: 'CHANGED_MIND' }));
    expect(res.status).toBe(400);
    expect(await errore(res)).toMatch(/Pane casereccio.*escluso dal recesso: si deteriora in fretta/);
  });

  it('tutto l\'ordine: il reso nasce, e la nota al negozio nomina torta e pane, non il maglione', async () => {
    const res = await POST(richiesta({ orderId: ORDINE, reason: 'CHANGED_MIND' }));
    expect(res.status).toBe(201);
    const nota = String(db.tabelle.returns[0].notes);
    expect(nota).toMatch(/Esclusi dal recesso.*Torta di compleanno/);
    expect(nota).toMatch(/Pane casereccio/);
    expect(nota).not.toMatch(/Maglione/);
  });

  it('GET della pagina del reso: sul maglione «Ho cambiato idea» resta offerto', async () => {
    const { GET } = await import('@/app/api/returns/create/route');
    const res = await (GET as unknown as (r: Request) => Promise<Response>)(
      new Request(`http://localhost/api/returns/create?orderId=${ORDINE}&orderItemId=${RIGA_MAGLIONE}`),
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { rifiuto: unknown }).rifiuto).toBeNull();
  });
});

describe('R13-002 · la regola pura', () => {
  it('categoriaAlimentare: Alimentari e figli, i freschi, una radice con l\'obbligo degli allergeni; non l\'abbigliamento né il vuoto', () => {
    expect(categoriaAlimentare(CATEGORIE, 'cat-alimentari')).toBe(true);
    expect(categoriaAlimentare(CATEGORIE, 'cat-dispensa')).toBe(true);
    expect(categoriaAlimentare(CATEGORIE, 'cat-gastronomia')).toBe(true);
    expect(categoriaAlimentare(CATEGORIE, 'cat-maglieria')).toBe(false);
    expect(categoriaAlimentare(CATEGORIE, null)).toBe(false);
    expect(categoriaAlimentare(CATEGORIE, 'sconosciuta')).toBe(false);
    // Un cerchio nei dati non fa girare per sempre.
    expect(categoriaAlimentare([{ id: 'a', slug: 'a', parent_id: 'b' }, { id: 'b', slug: 'b', parent_id: 'a' }], 'a')).toBe(false);
  });

  it('il rifiuto non dice mai «è fresco» per un prodotto senza motivo dal dato', () => {
    const [maglione] = esclusioniDaApplicare([{ name: 'Maglione', non_recedibile: true, category_id: 'cat-maglieria' }], [{ non_recedibile: false }], CATEGORIE);
    expect(maglione.non_recedibile).toBe(false);
    expect(rifiutoDelRecesso('CHANGED_MIND', [maglione])).toBeNull();
  });
});

/** Un client del catalogo finto per la porta del venditore. */
function catalogo(): { db: ClientDelCatalogo; scritti: Riga[] } {
  const scritti: Riga[] = [];
  const client = {
    from: (t: string) => ({
      select: () => tavola(t),
      update: (v: Riga) => {
        scritti.push(v);
        return (tavola(t).update as (valori: Riga) => unknown)(v);
      },
    }),
  } as unknown as ClientDelCatalogo;
  return { db: client, scritti };
}

describe('R13-002 · la porta del venditore', () => {
  it('IL CASO CHE ROMPEVA — la merceria spunta il maglione: la porta si ferma e dice perché', async () => {
    db.tabelle.products[0].non_recedibile = false;
    const { db: client, scritti } = catalogo();
    const prova = salvaProdottoTracciato({
      db: client, prodottoId: 'maglione', attoreId: 'merceria', payload: { non_recedibile: true },
      origine: 'prova', scriviTraccia: () => undefined,
    });
    await expect(prova).rejects.toBeInstanceOf(DaCompletare);
    await expect(prova).rejects.toThrow(/solo un alimento fresco o preparato su ordinazione/);
    expect(scritti, 'la spunta sul maglione è arrivata alla banca dati').toHaveLength(0);
  });

  it('spostare il maglione in Alimentari nello stesso salvataggio: la spunta si scrive', async () => {
    db.tabelle.products[0].non_recedibile = false;
    const { db: client, scritti } = catalogo();
    await salvaProdottoTracciato({
      db: client, prodottoId: 'maglione', attoreId: 'merceria', payload: { non_recedibile: true, category_id: 'cat-dispensa' },
      origine: 'prova', scriviTraccia: () => undefined,
    });
    expect(scritti).toEqual([{ non_recedibile: true, category_id: 'cat-dispensa' }]);
  });

  it('la torta del forno (un alimento) si spunta, e togliere la spunta al maglione si può sempre', async () => {
    const { db: client, scritti } = catalogo();
    db.tabelle.products[1].non_recedibile = false;
    await salvaProdottoTracciato({
      db: client, prodottoId: 'torta', attoreId: 'merceria', payload: { non_recedibile: true },
      origine: 'prova', scriviTraccia: () => undefined,
    });
    await salvaProdottoTracciato({
      db: client, prodottoId: 'maglione', attoreId: 'merceria', payload: { non_recedibile: false },
      origine: 'prova', scriviTraccia: () => undefined,
    });
    expect(scritti).toEqual([{ non_recedibile: true }, { non_recedibile: false }]);
  });
});
