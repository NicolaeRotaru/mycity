/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

/**
 * 9/12/2026 — SU «AI STUDIO» SI COLORAVANO DUE VOCI DEL MENU.
 *
 * Nicola, dal pannello di Pane Quotidiano: «quando schiaccio sulla voce del menu AI Studio si crea il
 * riquadro di sottofondo anche alla voce Prodotti». La regola che sceglie la voce accesa diceva, nel
 * commento, «products non resta attivo su products/ai-batch», ma il codice accendeva «Prodotti» su
 * ogni pagina che comincia con /seller/products/, AI Studio compresa. Il negoziante vedeva due voci
 * rosse e non capiva dove fosse.
 *
 * Qui si monta il guscio vero e si guarda quali voci hanno aria-current="page", che è anche quello
 * che porta lo sfondo rosso: su AI Studio una sola, AI Studio. Su «Nuovo prodotto», che una voce sua
 * non ce l'ha, resta accesa «Prodotti».
 */
let percorso = '/seller/products/ai-batch';
vi.mock('next/navigation', () => ({
  usePathname: () => percorso,
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, prefetch: _p, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('@tanstack/react-query', () => ({
  useQuery: (o: { queryKey: unknown[] }) => ({ data: o.queryKey.includes('list') ? [] : 0 }),
  useQueryClient: () => ({ invalidateQueries: async () => undefined }),
}));
vi.mock('@/lib/supabase/client', () => ({ supabase: { auth: { signOut: async () => ({}) }, from: () => ({}) } }));
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ profile: { id: 's-1', role: 'seller', store_name: 'Forno', is_approved: true }, userEmail: 'f@f.it', isAuthenticated: true, isSeller: true }),
}));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as never;

const { default: SellerShell } = await import('@/components/seller/SellerShell');
const { AI_NEGOZI_ACCESA } = await import('@/lib/funzioni-al-lancio');

async function vociAccese(su: string): Promise<string[]> {
  percorso = su;
  const div = document.createElement('div');
  document.body.appendChild(div);
  const root = createRoot(div);
  await act(async () => { root.render(createElement(SellerShell, null, createElement('p', null, 'contenuto'))); });
  const accese = [...div.querySelectorAll('aside[aria-label="Menu venditore"] nav a[aria-current="page"]')]
    .map((a) => (a.textContent ?? '').trim());
  act(() => root.unmount());
  div.remove();
  return accese;
}

describe('la voce accesa del menu del negozio', () => {
  it.runIf(AI_NEGOZI_ACCESA)('su AI Studio è accesa solo «AI Studio», non anche «Prodotti»', async () => {
    expect(await vociAccese('/seller/products/ai-batch')).toEqual(['AI Studio']);
  });

  it('sul catalogo è accesa solo «Prodotti»', async () => {
    expect(await vociAccese('/seller/products')).toEqual(['Prodotti']);
  });

  it('su «Nuovo prodotto», che non ha una voce sua, resta accesa «Prodotti»', async () => {
    expect(await vociAccese('/seller/products/new')).toEqual(['Prodotti']);
  });

  it.runIf(!AI_NEGOZI_ACCESA)('con l’AI spenta la voce AI Studio non c’è, e la sua pagina resta sotto «Prodotti»', async () => {
    expect(await vociAccese('/seller/products/ai-batch')).toEqual(['Prodotti']);
  });
});
