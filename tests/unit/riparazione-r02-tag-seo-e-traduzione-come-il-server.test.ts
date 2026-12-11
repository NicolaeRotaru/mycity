/**
 * Il suggerimento SEO e la traduzione normalizzavano i tag con una copia vecchia della regola:
 * «Dolci ,» diventava «dolci » (spazio in fondo), distinto da «dolci»: il negozio vedeva due tag
 * uguali, ne approvava due e il server ne salvava uno. Ora le due rotte usano la regola del server.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (h: (ctx: { user: { id: string }; req: Request }) => unknown) => (req: Request) => h({ user: { id: 'seller-1' }, req }),
}));
const runMessageMock = vi.fn();
vi.mock('@/lib/ai/moderation', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/moderation')>();
  return { ...actual, assertSafeText: async () => undefined };
});
vi.mock('@/lib/ai/run', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/run')>();
  return { ...actual, runMessage: (...a: unknown[]) => runMessageMock(...a) };
});
vi.mock('@/lib/funzioni-al-lancio', async (originale) => ({
  ...((await originale()) as Record<string, unknown>),
  AI_NEGOZI_ACCESA: true,
  TRADUCI_ACCESO: true,
}));

import { POST as seo } from '@/app/api/ai/seo/route';
import { POST as traduci } from '@/app/api/ai/translate/route';
import { tagDelPatch } from '@/lib/products/aiPatch';
import { __resetRateLimitBuckets } from '@/lib/rate-limit';

const req = (url: string, body: unknown): never =>
  new Request(`http://localhost${url}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) as never;
const TAG = ['Dolci ,', 'dolci', 'Torte  , ,', 'x'.repeat(31), 'Forno'];

beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimitBuckets();
  vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
});

describe('tag proposti da SEO e traduzione = tag che salva il server', () => {
  it('seo: «Dolci ,» e «dolci» sono un tag solo, senza spazi in fondo, e il tetto di 30 resta', async () => {
    runMessageMock.mockResolvedValue({ toolInput: { reply: 'ok', patch: { tags: TAG } } });
    const json = await (await seo(req('/api/ai/seo', { product: { name: 'Torta', price: 10 } }))).json();
    expect(json.patch.tags).toEqual(['dolci', 'torte', 'forno']);
    expect(json.patch.tags).toEqual(tagDelPatch(TAG, { maxLunghezza: 30 }));
  });

  it('traduzione: lo stesso', async () => {
    runMessageMock.mockResolvedValue({ toolInput: { patch: { name: 'Cake', description: 'A cake', tags: TAG } } });
    const res = await traduci(req('/api/ai/translate', { product: { name: 'Torta', description: 'Una torta' }, targetLang: 'en' }));
    const json = await res.json();
    expect(json.patch.tags).toEqual(['dolci', 'torte', 'forno']);
  });
});
