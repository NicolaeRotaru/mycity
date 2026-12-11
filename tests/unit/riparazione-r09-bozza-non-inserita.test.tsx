// @vitest-environment jsdom
/**
 * R09-001 — Da «Prodotti da inserire», «Salva come bozza» diceva «Prodotto inserito nella vetrina»
 * e contava la bozza fra gli «Inseriti adesso». Una bozza non è in vetrina: ora lo dice e non la conta.
 * La pagina VERA, con un modulo finto che consegna il prodotto con l'intento voluto.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mondo = vi.hoisted(() => ({ messaggi: [] as string[] }));
const NEGOZIO = '11111111-1111-1111-1111-111111111111';

vi.mock('sonner', () => ({
  toast: Object.assign(() => undefined, {
    error: () => undefined, warning: () => undefined, info: () => undefined,
    success: (m: string) => { mondo.messaggi.push(m); },
  }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  usePathname: () => '/admin/products/new',
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => createElement('a', { href }, children) }));
vi.mock('@/components/products/ImportFromUrlBox', () => ({ default: () => null }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    from: (tavola: string) => {
      const c: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'order']) c[m] = () => c;
      c.then = (ok: (x: unknown) => unknown, ko?: (e: unknown) => unknown) => {
        let r: unknown = { data: [], error: null };
        if (tavola === 'profiles') r = { data: [{ id: NEGOZIO, store_name: 'Pane Quotidiano', offers_express: false }], error: null };
        return Promise.resolve(r).then(ok, ko);
      };
      return c;
    },
  },
}));
vi.mock('@/components/seller/ProductForm', async () => {
  const { createElement: ce } = await import('react');
  return {
    default: (p: { onSubmit: (pl: unknown, ctx: unknown) => unknown }) => ce('div', null,
      ce('button', { id: 'pubblica', type: 'button', onClick: () => p.onSubmit({ name: 'x' }, { intent: 'publish', variants: [] }) }),
      ce('button', { id: 'bozza', type: 'button', onClick: () => p.onSubmit({ name: 'x' }, { intent: 'draft', variants: [] }) })),
  };
});

const { default: Pagina } = await import('@/app/admin/products/new/page');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let c: HTMLDivElement;
const pausa = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

afterEach(async () => {
  await act(async () => root.unmount());
  c.remove();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  mondo.messaggi = [];
});

async function apri() {
  window.history.replaceState(null, '', `/admin/products/new?negozio=${NEGOZIO}`);
  vi.stubGlobal('scrollTo', () => undefined);
  window.scrollTo = () => undefined;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { id: 'p1' } }), { status: 200, headers: { 'content-type': 'application/json' } })));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  c = document.createElement('div');
  document.body.appendChild(c);
  root = createRoot(c);
  await act(async () => root.render(createElement(QueryClientProvider, { client: qc }, createElement(Pagina))));
  for (let i = 0; i < 6; i++) await pausa();
}
const clic = async (id: string) => {
  await act(async () => { (c.querySelector(`#${id}`) as HTMLButtonElement).click(); });
  for (let i = 0; i < 6; i++) await pausa(5);
};

describe('R09-001 · da «Prodotti da inserire», la bozza non è un prodotto inserito', () => {
  it('«Salva come bozza» non dice «inserito nella vetrina» e non entra nel conto', async () => {
    await apri();
    await clic('bozza');
    expect(mondo.messaggi.length, 'controprova: il salvataggio è riuscito').toBe(1);
    expect(mondo.messaggi[0]).not.toMatch(/inserito nella vetrina/i);
    expect(mondo.messaggi[0]).toMatch(/bozza/i);
    expect(c.querySelector('[data-testid="inseriti-adesso"]')).toBeNull();
  });

  it('«Pubblica» invece lo conta e lo dice in vetrina', async () => {
    await apri();
    await clic('pubblica');
    expect(mondo.messaggi[0]).toMatch(/inserito nella vetrina/i);
    expect(c.querySelector('[data-testid="inseriti-adesso"]')?.textContent).toMatch(/1/);
  });
});
