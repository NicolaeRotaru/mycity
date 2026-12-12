/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
vi.mock('@/lib/funzioni-al-lancio', async (originale) => ({ ...((await originale()) as Record<string, unknown>), AI_NEGOZI_ACCESA: true }));

/**
 * «Ordina le foto con l'AI» con piu di otto foto: la rotta rifiuta con una frase chiara (prima
 * ordinava le prime otto e restituiva indici di una lista diversa) e il modulo dice «riordinate»
 * solo se ha davvero applicato l'ordine.
 */

const toast = vi.hoisted(() => Object.assign(vi.fn(), {
  success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), loading: vi.fn(() => 't1'), dismiss: vi.fn(),
}));
vi.mock('sonner', () => ({ toast }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/' }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }), getUser: async () => ({ data: { user: { id: 's1' } } }) } },
}));
vi.mock('@/components/seller/ProductImagesField', () => ({ default: () => null }));

const conCtx = vi.hoisted(() => (h: (ctx: { user: { id: string }; req: Request }) => unknown) => (req: Request) =>
  h({ user: { id: 'seller-1' }, req }));
vi.mock('@/lib/api/middleware', () => ({ withSellerAuth: conCtx }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), spesa: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
const runMessageMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/run', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/run')>();
  return { ...actual, runMessage: (...a: unknown[]) => runMessageMock(...a) };
});

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const { default: ProductForm } = await import('@/components/seller/ProductForm');
const { POST } = await import('@/app/api/vision/photo-order/route');
const { __resetRateLimitBuckets } = await import('@/lib/rate-limit');

const STORAGE = 'https://abcdefgh.supabase.co/storage/v1/object/public/products';
const nove = Array.from({ length: 9 }, (_, i) => `${STORAGE}/${i}.jpg`);

function richiesta(corpo: unknown): never {
  return new Request('http://localhost/api/vision/photo-order', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo),
  }) as never;
}

describe('rotta: piu di otto foto', () => {
  beforeEach(() => {
    __resetRateLimitBuckets();
    runMessageMock.mockReset();
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
  });
  it('con nove foto rifiuta con una frase chiara e non chiama il modello', async () => {
    const r = await POST(richiesta({ imageUrls: nove }));
    expect(r.status).toBe(400);
    const c = (await r.json()) as { error?: { message?: string } };
    expect(c.error?.message ?? '').toMatch(/al massimo 8 foto/);
    expect(runMessageMock).not.toHaveBeenCalled();
  });
  it('con una foto su un altro sito rifiuta e non chiama il modello', async () => {
    const r = await POST(richiesta({ imageUrls: [nove[0], nove[1], 'https://altro.example/x.jpg'] }));
    expect(r.status).toBe(400);
    expect(runMessageMock).not.toHaveBeenCalled();
  });
  it('con due foto di cui una su un altro sito dice quale controllo è fallito, non «servono almeno 2 foto»', async () => {
    const r = await POST(richiesta({ imageUrls: [nove[0], 'https://altro.example/x.jpg'] }));
    expect(r.status).toBe(400);
    const c = (await r.json()) as { error?: { message?: string } };
    expect(c.error?.message ?? '').toMatch(/solo foto caricate su MyCity/);
    expect(c.error?.message ?? '').not.toMatch(/almeno 2 foto/);
    expect(runMessageMock).not.toHaveBeenCalled();
  });
  it('con una foto sola, nostra, dice ancora che ne servono almeno 2', async () => {
    const r = await POST(richiesta({ imageUrls: [nove[0]] }));
    expect(r.status).toBe(400);
    const c = (await r.json()) as { error?: { message?: string } };
    expect(c.error?.message ?? '').toMatch(/almeno 2 foto/);
    expect(runMessageMock).not.toHaveBeenCalled();
  });
});

describe('modulo: «riordinate» solo se riordinate', () => {
  let div: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.clearAllMocks();
    toast.loading.mockReturnValue('t1');
  });
  afterEach(() => {
    root.unmount();
    div.remove();
    vi.unstubAllGlobals();
  });

  async function monta(images: string[]) {
    div = document.createElement('div');
    document.body.appendChild(div);
    root = createRoot(div);
    await act(async () => {
      root.render(createElement(ProductForm, {
        mode: 'edit', categories: [{ id: 'c1', name: 'Casa', slug: 'casa', parent_id: null }], aiAccesa: true,
        sellerOffersExpress: true, consegnaDelNegozioNonLetta: false, onSubmit: () => {},
        initialValues: { name: 'Sedia', description: 'x', price: 4, unit: 'pezzo', stock: 1, category_id: 'c1',
          images, attributes: {}, tags: [], status: 'available', variants: [] },
      }));
    });
  }
  async function premi() {
    const b = [...div.querySelectorAll('button')].find((x) => /Ordina foto/.test(x.textContent ?? ''));
    expect(b, 'il pulsante non è a video').toBeTruthy();
    await act(async () => { b!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }

  it('se l\'ordine ricevuto non combacia con le foto del modulo non dice «Foto riordinate»', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ order: [1, 0, 2, 3, 4, 5, 6, 7], cover: 1, tips: [] }), { status: 200 }));
    await monta(nove);
    await premi();
    const messaggi = toast.success.mock.calls.map((c) => String(c[0]));
    expect(messaggi.some((m) => /riordinate/i.test(m))).toBe(false);
    expect(toast.error).toHaveBeenCalled();
  });

  it('se l\'ordine combacia dice «Foto riordinate»', async () => {
    const tre = nove.slice(0, 3);
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ order: [2, 0, 1], cover: 2, tips: [] }), { status: 200 }));
    await monta(tre);
    await premi();
    expect(toast.success.mock.calls.some((c) => /Foto riordinate/.test(String(c[0])))).toBe(true);
  });
});
