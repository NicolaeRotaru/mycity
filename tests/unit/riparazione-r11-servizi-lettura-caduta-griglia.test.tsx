/**
 * @vitest-environment jsdom
 */
/**
 * R11-008 — La griglia vera, con la lettura dei servizi caduta: un servizio non si offre come
 * prodotto da mettere nel carrello. Si guarda quello che vede il cliente (il «+» sulla scheda),
 * non la funzione. La lettura dei servizi (`leggiServizi` e `useServizi`) è quella vera: finto
 * solo il database (cade con un timeout) e la scheda, che mostra il «+» solo se non è un servizio.
 */
import { describe, it, expect, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    rpc: async () => ({ data: [], error: null }),
    // La lettura dei servizi: cade con un timeout (non è «colonna mancante»).
    from: () => ({
      select: () => ({
        in: () => ({ eq: async () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }) }),
      }),
    }),
  },
}));
vi.mock('@/lib/queries/griglia-prodotti', () => ({
  leggiProdottiDellaGriglia: async () => [
    { id: 'taglio', name: 'Taglio donna', price: 30, compare_at_price: null, images: [], seller_id: 's1', stock: null, category_id: null, profiles: { store_name: 'Parrucchiere', store_hours: null } },
  ],
}));
vi.mock('@/components/ProductCard', async () => {
  const { createElement: ce } = await import('react');
  // Come la scheda vera: il «+» del carrello c'è solo se l'annuncio NON è un servizio.
  return {
    default: ({ id, name, servizio }: { id: string; name: string; servizio?: unknown }) =>
      ce('div', { 'data-id': id }, name, servizio ? null : ce('button', { 'aria-label': 'Aggiungi al carrello' }, '+')),
  };
});
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('@/lib/analytics/events', () => ({ trackSearchPerformed: () => undefined }));
vi.mock('@/lib/logger', () => ({ logger: { warn: () => undefined, error: () => undefined, info: () => undefined } }));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});

import ProductGrid from '@/components/ProductGrid';

describe('R11-008 · la lettura dei servizi cade: la griglia non offre il servizio come prodotto', () => {
  it('il «Taglio donna» (un servizio) non mostra il «+» del carrello', async () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as Record<string, unknown>).IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const radice = document.createElement('div');
    document.body.appendChild(radice);
    const root = createRoot(radice);
    await act(async () => {
      root.render(createElement(QueryClientProvider, { client }, createElement(ProductGrid, { limit: 4 } as never)));
    });
    for (let i = 0; i < 30; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(radice.textContent).toContain('Taglio donna');
    expect(radice.querySelector('[aria-label="Aggiungi al carrello"]')).toBeNull();
    act(() => root.unmount());
  });
});
