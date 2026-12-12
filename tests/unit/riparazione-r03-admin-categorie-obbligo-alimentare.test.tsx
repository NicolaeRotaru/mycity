/**
 * @vitest-environment jsdom
 */
/**
 * R03-001 / R03-002 — Le pagine prodotto dell'admin leggevano le categorie con quattro colonne, ma
 * riempiono la stessa chiave di memoria delle pagine del venditore (`queryKeys.categories.form`) che
 * leggono tutto: l'obbligo alimentare (`richiede_dichiarazioni_alimentari`) non arrivava al modulo.
 * Qui il Supabase finto risponde come PostgREST (solo le colonne chieste) e si guarda cosa riceve il modulo.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type Riga = Record<string, unknown>;

const stato = vi.hoisted(() => ({
  categorieAlModulo: null as Array<Record<string, unknown>> | null,
}));

const ALBERO: Riga[] = [
  { id: 'gastro', name: 'Gastronomia', slug: 'gastronomia', parent_id: null, richiede_dichiarazioni_alimentari: true },
  { id: 'casa', name: 'Casa', slug: 'casa', parent_id: null, richiede_dichiarazioni_alimentari: false },
];
const ID = '11111111-1111-4111-8111-111111111111';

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
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => createElement('a', { href }, children),
}));
vi.mock('sonner', () => ({ toast: Object.assign(() => undefined, { success: () => undefined, error: () => undefined }) }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    from: (tavola: string) => ({
      select(colonne: string) {
        const nomi = colonne.split(',').map((x) => x.trim());
        const righe = (): Riga[] => {
          if (tavola === 'categories') {
            return ALBERO.map((r) => (colonne.trim() === '*' ? { ...r } : Object.fromEntries(nomi.map((n) => [n, r[n]]))));
          }
          if (tavola === 'products') {
            return [{ id: ID, seller_id: 's1', name: 'Ragù', description: 'Ragù di carne.', price: 7, compare_at_price: null, unit: 'pezzo', condition: 'new', stock: 3, category_id: 'gastro', images: [], attributes: {}, tags: [], express_enabled: null, status: 'available' }];
          }
          return [];
        };
        const catena: Record<string, unknown> = {
          eq: () => catena,
          order: () => catena,
          maybeSingle: async () => ({ data: righe()[0] ?? null, error: null }),
          single: async () => ({ data: righe()[0] ?? null, error: null }),
          then: (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve({ data: righe(), error: null }).then(ok, ko),
        };
        return catena;
      },
    }),
  },
}));
vi.mock('@/lib/products/persistVariants', () => ({ loadProductVariants: async () => [] }));
vi.mock('@/components/admin/ExternalDataPanel', () => ({ default: () => null }));
vi.mock('@/components/products/ImportFromUrlBox', () => ({ default: () => null }));
vi.mock('@/components/seller/ProductForm', () => ({
  default: function ModuloFinto(props: { categories: Array<Record<string, unknown>> }) {
    stato.categorieAlModulo = props.categories;
    return null;
  },
}));

let root: Root | null = null;
let radice: HTMLElement | null = null;

async function finche(condizione: () => boolean) {
  for (let i = 0; i < 80 && !condizione(); i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
  }
}

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  stato.categorieAlModulo = null;
  radice = document.createElement('div');
  document.body.appendChild(radice);
  root = createRoot(radice);
});

afterEach(() => {
  act(() => root?.unmount());
  radice?.remove();
});

async function apri(elemento: (qc: QueryClient) => ReturnType<typeof createElement>) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => root!.render(createElement(QueryClientProvider, { client: qc }, elemento(qc))));
  await finche(() => (stato.categorieAlModulo?.length ?? 0) > 0);
}

const obbligoDi = (id: string) => stato.categorieAlModulo?.find((c) => c.id === id)?.richiede_dichiarazioni_alimentari;

describe('R03-001 / R03-002 — le pagine prodotto dell\'admin portano al modulo l\'obbligo alimentare', () => {
  it('«Nuovo prodotto» dell\'admin: la radice con l\'obbligo arriva al modulo con la sua colonna', async () => {
    const { default: Pagina } = await import('@/app/admin/products/new/page');
    await apri(() => createElement(Pagina));
    expect(stato.categorieAlModulo, 'il modulo non si è aperto').not.toBeNull();
    expect(obbligoDi('gastro')).toBe(true);
    expect(obbligoDi('casa')).toBe(false);
  });

  it('«Modifica prodotto» dell\'admin: la radice con l\'obbligo arriva al modulo con la sua colonna', async () => {
    const { default: Pagina } = await import('@/app/admin/products/[id]/edit/page');
    await apri(() => createElement(Pagina as never, { params: { valore: { id: ID } } }));
    expect(stato.categorieAlModulo, 'il modulo non si è aperto').not.toBeNull();
    expect(obbligoDi('gastro')).toBe(true);
    expect(obbligoDi('casa')).toBe(false);
  });
});
