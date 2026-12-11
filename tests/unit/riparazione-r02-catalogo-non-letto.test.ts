import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Se la lettura del catalogo fallisce, copilota, chat assistenza e avvio del lotto dicono al negozio di riprovare:
 * non che non ha prodotti. Una lettura riuscita ma vuota resta «nessun prodotto».
 */
const FAKE_USER = { id: 'forno-1', email: 'forno@x.it' };
const db = vi.hoisted(() => ({
  prodotti: { data: [] as unknown[] | null, error: null as null | { code: string; message: string } },
  categorie: { data: [] as unknown[] | null, error: null as null | { code: string; message: string } },
}));

vi.mock('@/lib/funzioni-al-lancio', async (o) => ({ ...((await o()) as Record<string, unknown>), AI_NEGOZI_ACCESA: true }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (h: (ctx: { user: typeof FAKE_USER; req: Request }) => unknown) => (req: Request) => h({ user: FAKE_USER, req }),
}));
// Una catena qualunque (select, eq, in, order, limit…) che si risolve con la risposta della tabella.
const catena = (risposta: unknown): unknown => {
  const q: unknown = new Proxy(() => undefined, {
    get: (_t, p) => (p === 'then' ? (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(risposta).then(ok, ko) : () => q),
  });
  return q;
};
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => catena(tabella === 'products' ? db.prodotti : tabella === 'categories' ? db.categorie : { data: [], error: null }),
  }),
}));
vi.mock('@/lib/ai/moderation', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/moderation')>();
  return { ...actual, assertSafeText: async () => undefined };
});

import { POST as copilota } from '@/app/api/ai/copilot/route';
import { POST as chat } from '@/app/api/ai/catalog-chat/route';
import { POST as avvio } from '@/app/api/ai/catalog-batch/start/route';
import { __resetRateLimitBuckets } from '@/lib/rate-limit';

const chiama = async (gestore: unknown, corpo: Record<string, unknown>) => {
  const res = await (gestore as (r: Request) => Promise<Response>)(new Request('http://localhost/api/ai/x', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo),
  }));
  return { status: res.status, testo: JSON.stringify(await res.json()) };
};
const ROTTE = [
  ['copilota', copilota, { instruction: 'abbassa del 10% i dolci' }, /Non hai ancora prodotti/],
  ['chat assistenza', chat, { history: [{ role: 'user', content: 'sistemami il panettone' }] }, /Non vedo ancora prodotti/],
  ['avvio del lotto', avvio, { operation: 'improve' }, /Non hai prodotti pubblicati o in bozza/],
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimitBuckets();
  vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
  db.prodotti = { data: [], error: null };
  db.categorie = { data: [], error: null };
});

describe.each(ROTTE)('%s', (_nome, gestore, corpo, vuoto) => {
  it('con la lettura dei prodotti caduta dice di riprovare, non che il catalogo è vuoto', async () => {
    db.prodotti = { data: null, error: { code: '57014', message: 'statement timeout' } };
    const r = await chiama(gestore, corpo);
    expect(r.status).toBe(503);
    expect(r.testo).toMatch(/Riprova fra poco/);
    expect(r.testo).not.toMatch(vuoto);
  });

  it('con la lettura delle categorie caduta dice di riprovare', async () => {
    db.categorie = { data: null, error: { code: '57014', message: 'statement timeout' } };
    const r = await chiama(gestore, corpo);
    expect(r.status).toBe(503);
    expect(r.testo).toMatch(/Riprova fra poco/);
  });

  it('un catalogo davvero vuoto, letto bene, resta «nessun prodotto»', async () => {
    const r = await chiama(gestore, corpo);
    expect(r.testo).toMatch(vuoto);
  });
});
