/**
 * @vitest-environment jsdom
 */
/**
 * R11-001 — Il riquadro «Hai solo le foto?» in «Nuovo prodotto» (app/seller/products/new/page.tsx) montato davvero:
 * si vede solo quando «Manda le foto» è accesa, porta a PERCORSO_MANDA_LE_FOTO, resta nascosto se la rotta dice
 * «spenta», se cade, e in «Duplica prodotto». Prova di sole prove: la pagina non cambia.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PERCORSO_MANDA_LE_FOTO } from '@/lib/products/schede-dalle-foto';

const mondo = vi.hoisted(() => ({
  indirizzo: '',
  rotta: 'accesa' as 'accesa' | 'spenta' | 'cade' | 'errore',
  chiamate: [] as string[],
}));

vi.mock('next-intl', () => import('./aiuti/finti/next-intl.mjs'));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(mondo.indirizzo),
}));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/seller/ProductForm', () => ({ default: () => createElement('p', null, 'MODULO') }));
vi.mock('@/components/seller/BulkPhotoCreate', () => ({ default: () => null }));
vi.mock('@/components/products/ImportFromUrlBox', () => ({ default: () => null }));
vi.mock('@/lib/products/persistVariants', () => ({ loadProductVariants: async () => [], saveProductVariants: async () => undefined }));
vi.mock('@/lib/queries/consegna-veloce-del-negozio', () => ({
  useConsegnaVeloceDelNegozio: () => ({ offre: false, inLettura: false, nonLetta: false }),
}));
vi.mock('@/lib/supabase/client', () => {
  const lettura = () => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'order', 'limit']) q[m] = () => q;
    q.then = (ok: (x: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
    q.maybeSingle = async () => ({ data: null, error: null });
    q.single = async () => ({ data: { id: 'p-1', seller_id: 's1', name: 'Pane', images: [], attributes: {} }, error: null });
    return q;
  };
  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: 's1' } } }) },
      from: () => lettura(),
      rpc: async () => ({ data: true, error: null }),
    },
  };
});
vi.stubGlobal('fetch', async (url: string) => {
  mondo.chiamate.push(String(url));
  if (mondo.rotta === 'cade') throw new TypeError('Failed to fetch');
  if (mondo.rotta === 'errore') return new Response('{}', { status: 500 });
  return new Response(JSON.stringify({ ok: true, data: { attiva: mondo.rotta === 'accesa' } }), { status: 200 });
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { default: Pagina } = await import('@/app/seller/products/new/page');

let root: Root | null = null;
let div: HTMLDivElement | null = null;
const gira = async (n = 8) => { for (let i = 0; i < n; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
async function monta(rottaGiaAccesa = false) {
  div = document.createElement('div');
  document.body.appendChild(div);
  root = createRoot(div);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  // Risposta della rotta già in cache come «accesa»: così, se la pagina la leggesse anche con ?from=, il riquadro lo mostrerebbe.
  if (rottaGiaAccesa) qc.setQueryData(['seller', 'schede-dalle-foto', 'accesa'], true);
  await act(async () => { root!.render(createElement(QueryClientProvider, { client: qc }, createElement(Pagina))); });
  await gira();
}
const riquadro = () => Array.from(div!.querySelectorAll('a')).find((a) => a.textContent?.includes('Hai solo le foto?')) as HTMLAnchorElement | undefined;

beforeEach(() => { mondo.indirizzo = ''; mondo.rotta = 'accesa'; mondo.chiamate = []; });
afterEach(async () => {
  await act(async () => { root?.unmount(); });
  div?.remove();
  root = null;
});

describe('R11-001 «Nuovo prodotto»: il riquadro «Hai solo le foto?»', () => {
  it('«Manda le foto» accesa: il riquadro c\'è e porta alla pagina delle foto', async () => {
    await monta();
    const a = riquadro();
    expect(a, 'il riquadro non c\'è con «Manda le foto» accesa').toBeTruthy();
    expect(a!.getAttribute('href')).toBe(PERCORSO_MANDA_LE_FOTO);
    expect(a!.textContent).toContain('la scheda la scriviamo noi');
    expect(a!.textContent).toContain('Manda le foto');
    expect(mondo.chiamate).toContain('/api/seller/schede-dalle-foto');
  });

  it('«Manda le foto» spenta: il riquadro non si vede', async () => {
    mondo.rotta = 'spenta';
    await monta();
    expect(riquadro()).toBeUndefined();
    expect(div!.textContent).toContain('MODULO');
  });

  it('la rotta risponde con un errore: il riquadro resta nascosto, la pagina si apre lo stesso', async () => {
    mondo.rotta = 'errore';
    await monta();
    expect(riquadro()).toBeUndefined();
    expect(div!.textContent).toContain('MODULO');
  });

  it('la rete cade: il riquadro resta nascosto', async () => {
    mondo.rotta = 'cade';
    await monta();
    expect(riquadro()).toBeUndefined();
  });

  it('«Duplica prodotto» (?from=): niente riquadro e la rotta non viene nemmeno chiesta', async () => {
    mondo.indirizzo = 'from=p-1';
    await monta();
    expect(riquadro()).toBeUndefined();
    expect(mondo.chiamate).not.toContain('/api/seller/schede-dalle-foto');
  });

  it('«Duplica prodotto» (?from=) con la rotta che direbbe «acceso»: il riquadro resta nascosto', async () => {
    mondo.indirizzo = 'from=p-1';
    await monta(true);
    expect(riquadro(), 'il riquadro si vede in «Duplica prodotto»').toBeUndefined();
    expect(div!.textContent).toContain('Duplica prodotto');
  });
});
