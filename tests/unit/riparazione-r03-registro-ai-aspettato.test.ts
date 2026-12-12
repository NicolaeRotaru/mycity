import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R03-010 — le righe del registro «chi ha cambiato cosa» scritte dall'AI si aspettano prima di
 * rispondere: su Vercel la funzione può essere spenta appena risponde. Qui il registro è lento
 * (la riga compare solo dopo un po'): alla risposta devono esserci già tutte.
 */
const db = vi.hoisted(() => ({
  prodotti: [] as Record<string, unknown>[],
  categorie: [{ id: 'pane', name: 'Pane', slug: 'pane', parent_id: null }] as Record<string, unknown>[],
  lavoro: null as Record<string, unknown> | null,
  lavoroApplicato: 0,
  scritture: [] as { id: unknown; valori: Record<string, unknown> }[],
  audit: [] as Array<{ action?: string; metadata: Record<string, unknown> }>,
}));

vi.mock('@/lib/funzioni-al-lancio', async (originale) => ({
  ...((await originale()) as Record<string, unknown>),
  AI_NEGOZI_ACCESA: true,
}));
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth:
    (h: (ctx: { user: { id: string }; req: Request }) => unknown) =>
    (req: Request) =>
      h({ user: { id: 'negozio-1' }, req }),
}));
vi.mock('@/lib/rate-limit', () => ({
  rateLimitAsync: vi.fn(async () => ({ allowed: true, retryAfterSec: 0 })),
  getClientIp: () => '1.2.3.4',
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/audit', () => ({
  writeAudit: vi.fn(async (v: { action?: string; metadata: Record<string, unknown> }) => {
    await new Promise((r) => setTimeout(r, 30));
    db.audit.push(v);
  }),
}));
vi.mock('@/lib/ai/moderation', () => ({ classifyProductPolicy: async () => ({ allowed: true }) }));
vi.mock('@/lib/supabase/server', async () => {
  const { fintoCatalogo } = await import('./aiuti/finto-catalogo');
  return fintoCatalogo(db);
});

const RIGA = {
  id: 'p1', seller_id: 'negozio-1', name: 'Focaccia', description: 'Focaccia del forno, cotta ogni mattina.',
  price: 3.5, compare_at_price: null, unit: 'pezzo', condition: 'nuovo', stock: 3, status: 'available',
  images: ['https://mycity.test/foto.jpg'], tags: ['forno'], has_variants: false, category_id: 'pane', attributes: {},
};

async function chiama(rotta: string, url: string, corpo: unknown) {
  const { POST } = (await import(rotta)) as unknown as { POST: (r: Request) => Promise<Response> };
  return POST(new Request(`http://localhost${url}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo),
  }));
}

beforeEach(() => {
  db.prodotti = [{ ...RIGA }, { ...RIGA, id: 'p2', name: 'Pane' }];
  db.scritture = [];
  db.audit = [];
  db.lavoroApplicato = 0;
});

describe('R03-010 · il registro delle azioni dell\'AI è aspettato', () => {
  it('lavoro massivo (patch): alla risposta tutte le righe sono nel registro', async () => {
    db.lavoro = {
      id: 'lavoro-1', seller_id: 'negozio-1', operation: 'improve', status: 'ready',
      results: [
        { product_id: 'p1', patch: { name: 'Focaccia alta' } },
        { product_id: 'p2', patch: { name: 'Pane scuro' } },
      ],
    };
    const res = await chiama('@/app/api/ai/catalog-batch/apply/route', '/api/ai/catalog-batch/apply', {
      jobId: 'lavoro-1', productIds: ['p1', 'p2'],
    });
    expect(res.status).toBe(200);
    expect(db.audit.filter((v) => v.action === 'product.update')).toHaveLength(2);
  });
});
