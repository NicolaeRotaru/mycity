/**
 * R02-007 — Il copilota e l'avvio del lotto leggono le categorie con tutte le colonne, come le altre
 * rotte dell'assistente: arriva anche `richiede_dichiarazioni_alimentari` (obbligo della radice, per
 * esempio «Gastronomia»). Il finto database restituisce SOLO le colonne chieste, come il vero.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const stato = vi.hoisted(() => ({
  colonne: [] as string[],
  categorie: [
    { id: 'gastro', name: 'Gastronomia', slug: 'gastronomia', parent_id: null, richiede_dichiarazioni_alimentari: true },
    { id: 'sughi', name: 'Sughi', slug: 'sughi', parent_id: 'gastro', richiede_dichiarazioni_alimentari: false },
  ] as Record<string, unknown>[],
  prodotto: { id: 'aaaaaaaa-0000-0000-0000-000000000001', name: 'Sugo', description: 'x', price: 4, compare_at_price: null, unit: 'pezzo', condition: null, stock: 1, status: 'available', category_id: 'sughi', images: [], attributes: {}, tags: [], has_variants: false },
  categorieAlLotto: null as Array<Record<string, unknown>> | null,
}));

vi.mock('@/lib/funzioni-al-lancio', async (o) => ({ ...(await o<Record<string, unknown>>()), AI_NEGOZI_ACCESA: true }));
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (h: (ctx: { user: { id: string }; req: Request }) => unknown) => (req: Request) => h({ user: { id: 'negozio-1' }, req }),
}));
vi.mock('@/lib/rate-limit', () => ({ rateLimitAsync: vi.fn(async () => ({ allowed: true, retryAfterSec: 0 })), getClientIp: () => '1.2.3.4' }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/ai/moderation', async (o) => ({ ...(await o<Record<string, unknown>>()), assertSafeText: async () => undefined, classifyProductPolicy: async () => ({ allowed: true }) }));
vi.mock('@/lib/ai/run', async (o) => ({
  ...(await o<Record<string, unknown>>()),
  runMessage: async () => ({ content: [], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }),
  registraSpesaAi: async () => undefined,
  controllaTettoSpesaAi: async () => undefined,
}));
vi.mock('@/lib/ai/batch', async (o) => ({ ...(await o<Record<string, unknown>>()), submitBatch: async () => ({ id: 'batch_1', processingStatus: 'in_progress', counts: {}, resultsUrl: null }) }));
vi.mock('@/lib/ai/catalogBatch', async (o) => {
  const actual = await o<typeof import('@/lib/ai/catalogBatch')>();
  return {
    ...actual,
    buildCatalogBatchRequests: (opts: { categories: Array<Record<string, unknown>> }) => {
      stato.categorieAlLotto = opts.categories;
      return [];
    },
  };
});
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      let colonne = '';
      const q: Record<string, unknown> = {};
      const risolvi = () => {
        if (tabella === 'categories') {
          const cols = colonne.split(',').map((c) => c.trim());
          return { data: stato.categorie.map((c) => (colonne === '*' ? c : Object.fromEntries(cols.map((k) => [k, c[k]])))), error: null };
        }
        if (tabella === 'products') return { data: [stato.prodotto], error: null, count: 1 };
        return { data: [], error: null };
      };
      for (const m of ['eq', 'in', 'order', 'limit', 'neq', 'gte', 'is', 'not', 'update', 'insert']) q[m] = () => q;
      q.select = (c: string) => { colonne = c; if (tabella === 'categories') stato.colonne.push(c); return q; };
      q.single = async () => ({ data: { id: 'job-1' }, error: null });
      q.maybeSingle = async () => ({ data: null, error: null });
      q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(risolvi()).then(ok, ko);
      return q;
    },
  }),
}));

const chiede = (path: string, body: unknown) =>
  new Request(`http://localhost${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) as never;

beforeEach(() => {
  stato.colonne.length = 0;
  stato.categorieAlLotto = null;
  vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
});

describe('copilota e avvio del lotto leggono anche l\'obbligo della radice', () => {
  it('il copilota legge le categorie con tutte le colonne', async () => {
    const { POST } = await import('@/app/api/ai/copilot/route');
    await POST(chiede('/api/ai/copilot', { instruction: 'abbassa i prezzi del 5%' }));
    expect(stato.colonne).toEqual(['*']);
  });

  it('l\'avvio del lotto legge le categorie con tutte le colonne e le passa a chi costruisce le richieste', async () => {
    const { POST } = await import('@/app/api/ai/catalog-batch/start/route');
    await POST(chiede('/api/ai/catalog-batch/start', { operation: 'improve' }));
    expect(stato.colonne).toEqual(['*']);
    expect(stato.categorieAlLotto?.find((c) => c.id === 'gastro')).toMatchObject({ richiede_dichiarazioni_alimentari: true });
  });
});
