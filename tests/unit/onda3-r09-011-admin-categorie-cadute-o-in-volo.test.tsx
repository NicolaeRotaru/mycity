/**
 * @vitest-environment jsdom
 */
/**
 * Onda 3 (R09-011) — LA MODIFICA PRODOTTO DELL'AMMINISTRATORE NON SI APRE CON LE CATEGORIE VUOTE.
 *
 * La voce (R10-012) e' chiusa sul codice di oggi: app/admin/products/[id]/edit/page.tsx aspetta le
 * categorie anche in caricamento (:178) e, senza elenco in memoria, con la lettura caduta o ferma
 * senza rete, mostra «Non riesco a leggere le categorie» con «Riprova» (:179-192). Il collaudo K02
 * aveva trovato la prova di allora debole: copriva solo il ramo senza rete. Qui gli altri due rami,
 * con rete: la lettura che CADE e la lettura ancora IN VOLO. La pagina vera, React Query vero.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { queryKeys } from '@/lib/queries/keys';

const stato = vi.hoisted(() => ({
  categorie: 'lette' as 'lette' | 'cadute' | 'in-volo',
  aperture: [] as number[],
}));

vi.mock('react', async (importOriginal) => {
  const vero = await importOriginal<typeof import('react')>();
  return { ...vero, use: (p: { valore: unknown }) => p.valore };
});
vi.mock('next-intl', async (importOriginal) => {
  const vero = await importOriginal<Record<string, unknown>>();
  const t = Object.assign((k: string) => k, { rich: (k: string) => k, raw: (k: string) => k, has: () => true });
  return { ...vero, useTranslations: () => t, useLocale: () => 'it' };
});
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, back: () => undefined, refresh: () => undefined }),
  usePathname: () => '/admin/products',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', async () => {
  const { createElement: crea } = await vi.importActual<typeof import('react')>('react');
  return { default: ({ href, children }: { href: unknown; children?: ReactNode }) => crea('a', { href: String(href) }, children) };
});
vi.mock('sonner', () => ({ toast: Object.assign(() => undefined, { success: () => undefined, error: () => undefined }) }));

const ID = '11111111-1111-4111-8111-111111111111';
const CATEGORIE = [{ id: 'cat-1', name: 'Abbigliamento', slug: 'abbigliamento', parent_id: null }];
const PRODOTTO = {
  id: ID, seller_id: 'seller-1', name: 'Maglietta', description: 'Cotone.', price: 18, compare_at_price: null,
  unit: 'pezzo', condition: 'new', stock: 5, category_id: 'cat-1', images: [], attributes: {}, tags: [],
  express_enabled: null, status: 'available',
};

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    from: (tavola: string) => ({
      select() {
        const risposta = (): Promise<{ data: unknown; error: unknown }> => {
          if (tavola === 'categories') {
            if (stato.categorie === 'cadute') return Promise.resolve({ data: null, error: { code: '500', message: 'lettura caduta' } });
            if (stato.categorie === 'in-volo') return new Promise(() => {});
            return Promise.resolve({ data: CATEGORIE, error: null });
          }
          return Promise.resolve({ data: [{ ...PRODOTTO }], error: null });
        };
        const catena = {
          eq: () => catena,
          order: () => catena,
          maybeSingle: async () => ({ data: { ...PRODOTTO }, error: null }),
          then: (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) => risposta().then(ok, ko),
        };
        return catena;
      },
    }),
  },
}));
vi.mock('@/lib/products/persistVariants', () => ({ loadProductVariants: async () => [] }));
vi.mock('@/components/admin/ExternalDataPanel', () => ({ default: () => null }));
vi.mock('@/components/seller/ProductForm', () => ({
  default: function ModuloFinto(props: { categories: unknown[] }) {
    stato.aperture.push(props.categories.length);
    return null;
  },
}));

let root: Root | null = null;
let radice: HTMLElement | null = null;

async function apri() {
  const { default: Pagina } = await import('@/app/admin/products/[id]/edit/page');
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(queryKeys.admin.product(ID), { ...PRODOTTO });
  act(() =>
    root!.render(createElement(QueryClientProvider, { client: qc }, createElement(Pagina as never, { params: { valore: { id: ID } } }))),
  );
  for (let i = 0; i < 40; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  }
}

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  stato.aperture = [];
  radice = document.createElement('div');
  document.body.appendChild(radice);
  root = createRoot(radice);
});
afterEach(() => {
  act(() => root?.unmount());
  radice?.remove();
});

describe('R09-011 — la modifica prodotto dell\'amministratore e le categorie non lette', () => {
  it('lettura delle categorie caduta, con la rete: niente modulo vuoto, l\'avviso e «Riprova»', async () => {
    stato.categorie = 'cadute';
    await apri();
    expect(stato.aperture, 'il modulo si è aperto senza categorie').toEqual([]);
    expect(radice!.textContent).toMatch(/Non riesco a leggere le categorie/);
    expect(Array.from(radice!.querySelectorAll('button')).some((b) => b.textContent === 'Riprova')).toBe(true);
  });

  it('lettura delle categorie ancora in volo: si aspetta, il modulo non parte con l\'elenco vuoto', async () => {
    stato.categorie = 'in-volo';
    await apri();
    expect(stato.aperture, 'il modulo si è aperto prima delle categorie').toEqual([]);
  });

  it('controprova: con le categorie lette il modulo si apre con le categorie', async () => {
    stato.categorie = 'lette';
    await apri();
    expect(stato.aperture.length).toBeGreaterThan(0);
    expect(stato.aperture.every((n) => n === 1)).toBe(true);
  });
});
