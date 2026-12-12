/**
 * Il copilota e la chat assistenza hanno l'interruttore dell'AI in testa, come le altre rotte AI dei negozi:
 * spento, rispondono 503 col testo di tutte, senza chiamare il modello né il database.
 */
import { describe, it, expect, vi } from 'vitest';

const chiamate = vi.hoisted(() => ({ modello: 0, database: 0 }));

vi.mock('@/lib/funzioni-al-lancio', async (o) => ({ ...(await o<Record<string, unknown>>()), AI_NEGOZI_ACCESA: false }));
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (h: (ctx: { user: { id: string }; req: Request }) => unknown) => (req: Request) => h({ user: { id: 'negozio-1' }, req }),
}));
vi.mock('@/lib/rate-limit', () => ({ rateLimitAsync: vi.fn(async () => ({ allowed: true, retryAfterSec: 0 })), getClientIp: () => '1.2.3.4' }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => { chiamate.database++; return { from: () => { chiamate.database++; throw new Error('database chiamato'); } }; } }));
vi.mock('@/lib/ai/run', () => ({
  runMessage: vi.fn(async () => { chiamate.modello++; throw new Error('modello chiamato'); }),
  AiCallError: class extends Error {},
  mapAiError: vi.fn(),
  conCacheDelContesto: (x: unknown) => x,
}));
vi.mock('@/lib/ai/moderation', () => ({
  assertSafeText: vi.fn(async () => { chiamate.modello++; }),
  UnsafeContentError: class extends Error {},
  classifyProductPolicy: vi.fn(async () => { chiamate.modello++; return { allowed: true }; }),
}));

const TESTO = 'Gli strumenti AI per i negozi non sono ancora attivi.';
const chiede = (path: string, body: unknown) =>
  new Request(`http://localhost${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('con l\'interruttore dell\'AI spento', () => {
  it('il copilota risponde 503 col testo delle altre rotte, senza modello né database', async () => {
    const { POST } = await import('@/app/api/ai/copilot/route');
    const res = await POST(chiede('/api/ai/copilot', { instruction: 'abbassa i prezzi del 5%' }) as never);
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).toContain(TESTO);
    expect(chiamate).toEqual({ modello: 0, database: 0 });
  });

  it('la chat assistenza risponde 503 col testo delle altre rotte, senza modello né database', async () => {
    const { POST } = await import('@/app/api/ai/catalog-chat/route');
    const res = await POST(chiede('/api/ai/catalog-chat', { productId: 'p1', messages: [{ role: 'user', content: 'ciao' }] }) as never);
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).toContain(TESTO);
    expect(chiamate).toEqual({ modello: 0, database: 0 });
  });
});
