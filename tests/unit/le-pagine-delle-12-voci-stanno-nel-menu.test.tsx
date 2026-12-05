/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { existsSync } from 'node:fs';

/**
 * 5/12/2026, mattina — LE PAGINE DELLE 12 VOCI STANNO NEL MENU A SINISTRA.
 *
 * Nicola, dal telefono, col menu aperto su «Le 12 voci»: «aggiungi le voci anche dentro il menu a
 * sinistra». Alla domanda ha scelto le tre pagine nuove: «I tuoi numeri», «Vendite al banco» e
 * «Persone del negozio». Prima si aprivano solo dai link dentro la pagina delle 12 voci: chi voleva
 * scrivere l'incasso del giorno doveva passare di lì ogni volta.
 *
 * Qui si monta il guscio vero del pannello e si guarda il menu che il negoziante apre: le tre righe ci
 * sono, subito sotto «Le 12 voci», e ognuna porta a una pagina che esiste.
 */
vi.mock('next/navigation', () => ({
  usePathname: () => '/seller/vendite-al-banco',
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('@tanstack/react-query', () => ({
  useQuery: (o: { queryKey: unknown[] }) => ({ data: o.queryKey.includes('list') ? [] : 0 }),
  useQueryClient: () => ({ invalidateQueries: async () => undefined }),
}));
vi.mock('@/lib/supabase/client', () => ({ supabase: { auth: { signOut: async () => ({}) }, from: () => ({}) } }));
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ profile: { id: 's-1', role: 'seller', store_name: 'Forno' }, userEmail: 'f@f.it', isAuthenticated: true, isSeller: true }),
}));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as never;

const { default: SellerShell } = await import('@/components/seller/SellerShell');

async function vociDelMenu() {
  const div = document.createElement('div');
  document.body.appendChild(div);
  const root = createRoot(div);
  await act(async () => { root.render(createElement(SellerShell, null, createElement('p', null, 'contenuto'))); });
  const voci = [...div.querySelectorAll('aside[aria-label="Menu venditore"] nav a')].map((a) => ({
    testo: (a.textContent ?? '').trim(),
    href: a.getAttribute('href'),
    attiva: a.getAttribute('aria-current') === 'page',
  }));
  act(() => root.unmount());
  div.remove();
  return voci;
}

describe('le pagine delle 12 voci nel menu del negozio', () => {
  it('le tre pagine nuove stanno subito sotto «Le 12 voci», nell’ordine della pagina', async () => {
    const voci = await vociDelMenu();
    const i = voci.findIndex((v) => v.testo === 'Le 12 voci');
    expect(i, 'la voce «Le 12 voci» c’è').toBeGreaterThanOrEqual(0);
    expect(voci.slice(i, i + 4).map((v) => [v.testo, v.href])).toEqual([
      ['Le 12 voci', '/seller/dodici-voci'],
      ['I tuoi numeri', '/seller/numeri'],
      ['Vendite al banco', '/seller/vendite-al-banco'],
      ['Persone del negozio', '/seller/persone'],
    ]);
  });

  it('ogni riga porta a una pagina che esiste, e si accende la pagina aperta, una sola', async () => {
    const voci = await vociDelMenu();
    for (const href of ['/seller/numeri', '/seller/vendite-al-banco', '/seller/persone']) {
      expect(existsSync(`app${href}/page.tsx`), href).toBe(true);
    }
    expect(voci.filter((v) => v.attiva).map((v) => v.testo)).toEqual(['Vendite al banco']);
  });
});
