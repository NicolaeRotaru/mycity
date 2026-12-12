/**
 * La regola del 3/12 per «Gastronomia» (obbligo alimentare acceso dal pannello, migrazione 363)
 * deve scattare anche sulle rotte dell'assistente: leggono le categorie col loro elenco di
 * colonne, e se la colonna dell'obbligo manca il barattolo spostato in «Gastronomia / Sughi»
 * passa il controllo e lo rifiuta il database.
 *
 * Il finto database restituisce SOLO le colonne chieste, come fa il vero.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const db = vi.hoisted(() => ({
  lavoro: null as Record<string, unknown> | null,
  prodotti: [] as Record<string, unknown>[],
  scritture: [] as { id: unknown; valori: Record<string, unknown> }[],
  categorie: [
    { id: 'gastro', name: 'Gastronomia', slug: 'gastronomia', parent_id: null, richiede_dichiarazioni_alimentari: true },
    { id: 'sughi', name: 'Sughi', slug: 'sughi', parent_id: 'gastro', richiede_dichiarazioni_alimentari: false },
    { id: 'casa', name: 'Casa', slug: 'casa', parent_id: null, richiede_dichiarazioni_alimentari: false },
  ] as Record<string, unknown>[],
}));

vi.mock('@/lib/funzioni-al-lancio', async (o) => ({ ...((await o()) as Record<string, unknown>), AI_NEGOZI_ACCESA: true }));
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (h: (ctx: { user: { id: string }; req: Request }) => unknown) => (req: Request) => h({ user: { id: 'negozio-1' }, req }),
}));
vi.mock('@/lib/rate-limit', () => ({ rateLimitAsync: vi.fn(async () => ({ allowed: true, retryAfterSec: 0 })), getClientIp: () => '1.2.3.4' }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: async () => undefined }));
vi.mock('@/lib/ai/moderation', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/moderation')>();
  return { ...actual, assertSafeText: async () => undefined, classifyProductPolicy: async () => ({ allowed: true }) };
});
const runMessageMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/run', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/run')>();
  return { ...actual, runMessage: (...a: unknown[]) => runMessageMock(...(a as [])) };
});
vi.mock('@/lib/supabase/server', () => {
  type D = { op: 'select' | 'update'; valori: Record<string, unknown> | null; filtri: Record<string, unknown>; colonne: string };
  const risolvi = (t: string, d: D, una: boolean) => {
    if (t === 'categories') {
      const cols = d.colonne.split(',').map((c) => c.trim());
      const righe = db.categorie.map((c) => (d.colonne === '*' ? c : Object.fromEntries(cols.map((k) => [k, c[k]]))));
      return { data: righe, error: null };
    }
    if (t === 'catalog_ai_jobs') {
      if (d.op === 'update') {
        if (d.filtri.status !== undefined && db.lavoro?.status !== d.filtri.status) return { data: [], error: null };
        db.lavoro = { ...db.lavoro, ...d.valori };
        return { data: [{ id: db.lavoro?.id }], error: null };
      }
      return { data: db.lavoro ? { ...db.lavoro } : null, error: null };
    }
    if (d.op === 'update') {
      db.scritture.push({ id: d.filtri.id, valori: d.valori ?? {} });
      return { data: null, error: null };
    }
    if (una) return { data: db.prodotti.find((p) => p.id === d.filtri.id) ?? null, error: null };
    return { data: db.prodotti, error: null };
  };
  const tabella = (nome: string) => {
    const d: D = { op: 'select', valori: null, filtri: {}, colonne: '*' };
    const q = {
      select: (c?: string) => { d.colonne = c ?? '*'; return q; },
      order: () => q,
      limit: () => q,
      in: () => q,
      eq: (c: string, v: unknown) => { d.filtri[c] = v; return q; },
      update: (v: Record<string, unknown>) => { d.op = 'update'; d.valori = v; return q; },
      single: async () => risolvi(nome, d, true),
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(risolvi(nome, d, false)).then(ok, ko),
    };
    return q;
  };
  return { getAdminSupabase: () => ({ from: tabella }) };
});

const barattolo = (id: string) => ({
  id, seller_id: 'negozio-1', name: 'Sugo di pomodoro', description: 'Sugo di pomodoro fatto in casa, barattolo da 300 g.',
  price: 5, compare_at_price: null, unit: 'pezzo', condition: 'nuovo', stock: 3, status: 'available',
  images: ['https://x.test/s.jpg'], tags: [], has_variants: false, category_id: 'casa', attributes: {},
});
const PATCH = { category_slug: 'gastronomia', subcategory_name: 'Sughi' };
const post = (url: string, body: unknown) =>
  new Request(`http://localhost${url}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) as never;

beforeEach(() => {
  db.scritture.length = 0;
  db.prodotti = [barattolo('p1')];
});

describe('«Gastronomia» alimentare dal pannello: le rotte dell\'assistente non spostano senza Allergeni e Ingredienti', () => {
  it('catalog-apply: 400 con l\'elenco di cosa manca, niente scritto', async () => {
    const { POST } = await import('@/app/api/ai/catalog-apply/route');
    const res = await POST(post('/api/ai/catalog-apply', { productId: 'p1', patch: PATCH }));
    const testo = JSON.stringify(await res.json());
    expect(res.status).toBe(400);
    expect(testo).toMatch(/Allergeni/);
    expect(db.scritture).toHaveLength(0);
  });

  it('catalog-apply-bulk: la modifica è rifiutata col perché, niente scritto', async () => {
    const { POST } = await import('@/app/api/ai/catalog-apply-bulk/route');
    const res = await POST(post('/api/ai/catalog-apply-bulk', { changes: [{ productId: 'p1', patch: PATCH }] }));
    const testo = JSON.stringify(await res.json());
    expect(testo).toMatch(/Allergeni/);
    expect(db.scritture).toHaveLength(0);
  });

  it('lotto: il barattolo è saltato per i campi mancanti, la scrittura non parte e il lavoro non torna «ripetibile»', async () => {
    db.lavoro = {
      id: 'l1', seller_id: 'negozio-1', operation: 'improve', status: 'ready',
      results: [{ product_id: 'p1', patch: PATCH }],
    };
    const { POST } = await import('@/app/api/ai/catalog-batch/apply/route');
    const res = await POST(post('/api/ai/catalog-batch/apply', { jobId: 'l1', productIds: ['p1'] }));
    const json = (await res.json()) as { esiti?: { productId: string; esito: string; motivo?: string }[] };
    const e = json.esiti?.find((x) => x.productId === 'p1');
    expect(e?.motivo ?? '').toMatch(/Allergeni/);
    expect(db.scritture.some((s) => s.valori.category_id)).toBe(false);
  });

  it('chat: sulla scheda aperta in «Gastronomia / Sughi» il modello vede i campi degli alimenti', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
    db.prodotti = [{ ...barattolo('p1'), category_id: 'sughi' }];
    runMessageMock.mockResolvedValue({ text: '', toolInput: { reply: 'ok', product_id: 'p1', patch: {} } });
    const { POST } = await import('@/app/api/ai/catalog-chat/route');
    const res = await POST(post('/api/ai/catalog-chat', { history: [{ role: 'user', content: 'migliora il sugo' }], focusProductId: 'p1' }));
    expect(res.status).toBe(200);
    const arg = runMessageMock.mock.calls[0][0] as { messages: unknown };
    expect(JSON.stringify(arg.messages)).toMatch(/allergeni/i);
  });
});
