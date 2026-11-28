import { describe, it, expect, vi, beforeEach } from 'vitest';
import { rifiutoPerIFreschi, segnaIDeperibili, soloSullaRadiceDegliAlimentari, SCEGLI_LA_SOTTOCATEGORIA } from '@/lib/ordini/recesso-per-categoria';

/**
 * CUC-R04-001 — LA PAGINA DEL RESO ACCETTAVA IL RIPENSAMENTO ANCHE SUL PANE: LE DUE STRADE RIMASTE.
 *
 * L'esclusione dal recesso dei freschi (lib/ordini/recesso-per-categoria.ts) si decide dallo slug
 * della categoria del prodotto e dei suoi padri. Restavano due strade per spegnerla senza deciderlo:
 *  (a) dal pannello delle categorie: cambiare lo slug di «Panificio», cancellarla, o spostare una
 *      sua sottocategoria sotto un'altra radice → il pane tornava recedibile;
 *  (b) il «Nuovo prodotto» dell'amministratore salvava un pane sulla sola radice «Alimentari»
 *      (che ha sottocategorie), dove nessun dato lo distingue dalla dispensa.
 * Qui la rotta delle categorie e quella dei prodotti dell'amministratore sono quelle vere, col
 * database finto in memoria.
 */

// ─── il database finto ─────────────────────────────────────────────────────────────────────────

type Riga = Record<string, unknown> & { id: string };
const db: Record<string, Riga[]> = { categories: [], products: [], profiles: [] };
const stato = vi.hoisted(() => ({ cambiaPrimaDiScrivere: null as null | (() => void), inseriti: [] as Array<[string, unknown]> }));

function tabella(nome: string) {
  const filtri: Array<[string, unknown]> = [];
  let op: 'select' | 'update' | 'delete' = 'select';
  let conta = false;
  let valori: Record<string, unknown> = {};
  const righe = () => (db[nome] ?? []).filter((r) => filtri.every(([c, v]) => (r[c] ?? null) === v));
  const fine = () => {
    if (op === 'select') return conta ? { count: righe().length, error: null } : { data: righe(), error: null };
    // Fra la lettura della rotta e la sua scrittura qualcun altro può aver cambiato la riga.
    stato.cambiaPrimaDiScrivere?.();
    stato.cambiaPrimaDiScrivere = null;
    const colpite = righe();
    if (op === 'update') colpite.forEach((r) => Object.assign(r, valori));
    if (op === 'delete') db[nome] = db[nome].filter((r) => !colpite.includes(r));
    return { data: colpite.map((r) => ({ id: r.id })), error: null };
  };
  const b: Record<string, unknown> = {
    select: (_c?: string, o?: { count?: string }) => { if (o?.count) conta = true; return b; },
    eq: (c: string, v: unknown) => { filtri.push([c, v]); return b; },
    is: (c: string, v: unknown) => { filtri.push([c, v]); return b; },
    order: () => b,
    update: (v: Record<string, unknown>) => { op = 'update'; valori = v; return b; },
    delete: () => { op = 'delete'; return b; },
    insert: (v: unknown) => { stato.inseriti.push([nome, v]); return b; },
    // L'inserimento del prodotto si ferma qui: basta sapere che la rotta ci è arrivata.
    single: async () => ({ data: null, error: { code: 'XX000', message: 'fermo della prova' } }),
    maybeSingle: async () => ({ data: righe()[0] ?? null, error: null }),
    then: (ok: (r: unknown) => unknown) => Promise.resolve(fine()).then(ok),
  };
  return b;
}

vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => ({ from: tabella, rpc: async () => ({ data: null, error: null }) }) }));
vi.mock('@/lib/audit', () => ({ writeAudit: async () => undefined }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/api/middleware', () => ({
  withAdminAuth: (h: (c: unknown) => unknown) => async (req: Request) => h({ req, user: { id: 'admin-1' } }),
}));

const ALIM = '00000000-0000-4000-8000-0000000000a1';
const PANE = '00000000-0000-4000-8000-0000000000a2';
const DOLCI = '00000000-0000-4000-8000-0000000000a3';
const DISP = '00000000-0000-4000-8000-0000000000a4';
const CASA = '00000000-0000-4000-8000-0000000000c1';
const FOCACCE = '00000000-0000-4000-8000-0000000000a5';
const NEGOZIO = '00000000-0000-4000-8000-0000000000f1';

beforeEach(() => {
  db.categories = [
    { id: ALIM, parent_id: null, name: 'Alimentari', slug: 'alimentari' },
    { id: PANE, parent_id: ALIM, name: 'Panificio', slug: 'panificio' },
    { id: DOLCI, parent_id: ALIM, name: 'Dolci', slug: 'alimentari-dolci' },
    { id: DISP, parent_id: ALIM, name: 'Dispensa', slug: 'alimentari-dispensa' },
    { id: CASA, parent_id: null, name: 'Casa', slug: 'casa' },
  ];
  db.products = [];
  db.profiles = [{ id: NEGOZIO, role: 'seller' }];
  stato.cambiaPrimaDiScrivere = null;
  stato.inseriti = [];
});

async function categorie(metodo: 'PATCH' | 'DELETE', corpo: unknown) {
  const mod = await import('@/app/api/admin/categories/route');
  const h = (mod as unknown as Record<string, (r: Request) => Promise<Response>>)[metodo];
  const res = await h(new Request('http://x/api/admin/categories', {
    method: metodo, headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo),
  }));
  const j = (await res.json()) as { error?: { message?: string } };
  return { status: res.status, messaggio: j.error?.message ?? '' };
}

/** Come lo manda il pannello: tutti i campi, anche quelli non toccati. */
const dalPannello = (id: string, cambi: Record<string, unknown> = {}) => {
  const c = db.categories.find((x) => x.id === id)!;
  return { id, name: c.name, slug: c.slug, icon: '', parent_id: c.parent_id, sort_order: 0, featured: false, ...cambi };
};

const slug = (id: string) => db.categories.find((c) => c.id === id)?.slug;

// ─── (a) le categorie dei freschi ──────────────────────────────────────────────────────────────

describe('CUC-R04-001 (a) — lo slug e il posto dei freschi non si cambiano dal pannello', () => {
  it('IL CASO CHE ROMPEVA — lo slug di «Panificio» cambiato dal pannello: rifiutato, il pane resta escluso', async () => {
    const r = await categorie('PATCH', dalPannello(PANE, { slug: 'forno' }));
    expect(r.status, 'lo slug del Panificio si è cambiato: il pane tornerebbe recedibile').toBe(400);
    expect(r.messaggio).toMatch(/Lo slug di «Panificio» non si cambia/);
    expect(slug(PANE)).toBe('panificio');
    const [pane] = segnaIDeperibili([{ category_id: PANE }], db.categories as never);
    expect((pane as { non_recedibile?: boolean }).non_recedibile).toBe(true);
  });

  it('il pannello che rimanda slug e genitore invariati salva lo stesso (nome e ordine si cambiano)', async () => {
    const r = await categorie('PATCH', dalPannello(PANE, { name: 'Pane e forno', sort_order: 3 }));
    expect(r.status).toBe(200);
    expect(db.categories.find((c) => c.id === PANE)?.name).toBe('Pane e forno');
  });

  it('una categoria dei freschi non si cancella, nemmeno vuota', async () => {
    const r = await categorie('DELETE', { id: DOLCI });
    expect(r.status).toBe(400);
    expect(r.messaggio).toMatch(/«Dolci» non si cancella/);
    expect(slug(DOLCI)).toBe('alimentari-dolci');
  });

  it('controprova: una categoria che non è dei freschi cambia slug e si cancella come prima', async () => {
    expect((await categorie('PATCH', dalPannello(DISP, { slug: 'dispensa' }))).status).toBe(200);
    expect(slug(DISP)).toBe('dispensa');
    expect((await categorie('DELETE', { id: DISP })).status).toBe(200);
    expect(slug(DISP)).toBeUndefined();
  });

  it('se slug o genitore cambiano fra la lettura e la scrittura, la scrittura non vale (409)', async () => {
    // Mentre si salva la Dispensa, qualcuno la sposta sotto «Casa»: la decisione presa sulla lettura
    // vecchia non deve scrivere.
    stato.cambiaPrimaDiScrivere = () => { db.categories.find((c) => c.id === DISP)!.parent_id = CASA; };
    const r = await categorie('PATCH', dalPannello(DISP, { name: 'Dispensa e conserve' }));
    expect(r.status).toBe(409);
    expect(db.categories.find((c) => c.id === DISP)?.name).toBe('Dispensa');
  });
});

describe('CUC-R04-001 (a) — la regola pura', () => {
  // Il Panificio come radice, con una sua sottocategoria creata dal pannello.
  const albero = () => [
    ...db.categories.map((c) => (c.id === PANE ? { ...c, parent_id: null } : c)),
    { id: FOCACCE, parent_id: PANE, name: 'Focacce', slug: 'focacce' },
  ] as Array<{ id: string; slug: string; parent_id: string | null; name: string }>;
  const slugDel = (id: string) => albero().find((c) => c.id === id)?.slug;
  it('una sottocategoria dei freschi non esce dai freschi; sotto un altro fresco sì', () => {
    const focacce = albero().find((c) => c.id === FOCACCE)!;
    expect(rifiutoPerIFreschi(focacce, { parent_id: CASA }, slugDel)).toMatch(/sta sotto una categoria di freschi/);
    expect(rifiutoPerIFreschi(focacce, { parent_id: null }, slugDel)).toMatch(/sta sotto una categoria di freschi/);
    expect(rifiutoPerIFreschi(focacce, { parent_id: DOLCI }, slugDel)).toBeNull();
    expect(rifiutoPerIFreschi(focacce, { parent_id: PANE, slug: 'focacce' }, slugDel)).toBeNull();
  });
  it('il Panificio stesso si può spostare (resta fresco per il suo slug), non rinominare né cancellare', () => {
    const pane = db.categories.find((c) => c.id === PANE) as unknown as { slug: string; parent_id: string | null; name: string };
    expect(rifiutoPerIFreschi(pane, { parent_id: null }, slugDel)).toBeNull();
    expect(rifiutoPerIFreschi(pane, { parent_id: CASA }, slugDel)).toBeNull();
    expect(rifiutoPerIFreschi(pane, { slug: 'forno' }, slugDel)).not.toBeNull();
    expect(rifiutoPerIFreschi(pane, { cancella: true }, slugDel)).not.toBeNull();
  });
});

// ─── (b) il nuovo prodotto dell'amministratore ─────────────────────────────────────────────────

async function nuovoProdotto(category_id: string | null) {
  const { POST } = await import('@/app/api/admin/products/route');
  const res = await (POST as unknown as (r: Request) => Promise<Response>)(new Request('http://x/api/admin/products', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ seller_id: NEGOZIO, name: 'Pane casereccio', price: 3, category_id, status: 'available' }),
  }));
  const j = (await res.json()) as { error?: { message?: string } };
  return { status: res.status, messaggio: j.error?.message ?? '' };
}

describe('CUC-R04-001 (b) — il nuovo prodotto dell’amministratore non nasce sulla sola radice «Alimentari»', () => {
  it('IL CASO CHE ROMPEVA — un pane sulla sola radice: 400 con la frase del modulo, niente scritto', async () => {
    const r = await nuovoProdotto(ALIM);
    expect(r.status, 'il pane sulla sola radice «Alimentari» è nato: accetterebbe il ripensamento').toBe(400);
    expect(r.messaggio).toBe(SCEGLI_LA_SOTTOCATEGORIA);
    expect(stato.inseriti).toEqual([]);
  });

  it('controprova: con la sottocategoria, o fuori dagli alimentari, o senza categoria, si va a scrivere', async () => {
    for (const c of [PANE, CASA, null]) {
      stato.inseriti = [];
      await nuovoProdotto(c);
      expect(stato.inseriti.map(([t]) => t), `categoria ${c}`).toEqual(['products']);
    }
  });

  it('la regola vale solo se la radice ha sottocategorie fra cui scegliere', () => {
    expect(soloSullaRadiceDegliAlimentari(db.categories as never, ALIM)).toBe(true);
    expect(soloSullaRadiceDegliAlimentari(db.categories as never, PANE)).toBe(false);
    expect(soloSullaRadiceDegliAlimentari([{ id: ALIM, slug: 'alimentari', parent_id: null }], ALIM)).toBe(false);
  });
});
