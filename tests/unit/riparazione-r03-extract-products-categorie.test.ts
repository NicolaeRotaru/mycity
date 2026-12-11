import { describe, it, expect, vi, beforeEach } from 'vitest';

const stato = vi.hoisted(() => ({ errore: null as null | { message: string }, avvisi: [] as unknown[][] }));

vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (g: (c: { user: { id: string }; req: Request; supaUtente: unknown }) => unknown) => (req: Request) => g({ user: { id: 'seller-r03-014' }, req, supaUtente: supaUtenteFinto() }),
}));
// Le categorie si leggono col client di chi chiama: l'errore sta qui.
const supaUtenteFinto = () => ({
  from: () => ({ select: () => ({ order: () => Promise.resolve(stato.errore ? { data: null, error: stato.errore } : { data: [{ id: 'casa-top', name: 'Casa', slug: 'casa', parent_id: null }], error: null }) }) }),
});
vi.mock('@/lib/supabase/server', () => ({
  // Con la chiave di servizio la lettura cade: la rotta deve usare il client di chi chiama.
  getAdminSupabase: () => ({
    from: () => ({ select: () => ({ order: () => Promise.resolve({ data: null, error: { message: 'le categorie si leggono col client di chi chiama, non con la chiave di servizio' } }) }) }),
  }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: (...a: unknown[]) => { stato.avvisi.push(a); } } }));
const runMessageMock = vi.fn();
vi.mock('@/lib/ai/run', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/run')>();
  return { ...actual, runMessage: (...a: unknown[]) => runMessageMock(...a) };
});

import { POST } from '@/app/api/vision/extract-products/route';

const IMG = { image_base64: '/9j/4AAQSkZJRgABAQAAAQABAAA=', media_type: 'image/jpeg' as const };
const chiama = () => (POST as unknown as (r: Request) => Promise<Response>)(
  new Request('http://localhost/api/vision/extract-products', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ images: [IMG, IMG] }) }),
);

describe('extract-products: la lettura delle categorie caduta non lascia bozze senza categoria', () => {
  beforeEach(() => {
    stato.errore = null; stato.avvisi = []; runMessageMock.mockReset();
    process.env.ANTHROPIC_API_KEY = 'sk-test';
    runMessageMock.mockResolvedValue({ toolInput: { products: [{ image_indexes: [0, 1], name: 'Lampada', category_slug: 'casa', suggested_price_eur: 9.99, policy_ok: true }] } });
  });

  it('con l’errore risponde 503, lascia una traccia e non paga il modello', async () => {
    stato.errore = { message: 'canceling statement due to statement timeout' };
    const r = await chiama();
    expect(r.status).toBe(503);
    expect(stato.avvisi.length).toBe(1);
    expect(runMessageMock).not.toHaveBeenCalled();
  });

  it('senza errore le categorie arrivano e il modello è chiamato', async () => {
    const r = await chiama();
    expect(r.status).toBe(200);
    const corpo = await r.json();
    expect(JSON.stringify(corpo)).toContain('casa-top');
  });
});
