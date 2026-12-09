/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

/**
 * 9/12/2026 — L'ASSISTENTE DEL PANNELLO DEL NEGOZIO È L'AD.
 *
 * Nicola: «Raggiungi l'ai nel pannello del venditore e collega l'ai all'ad, l'ai deve essere quella di AD». In cima
 * al menu e in basso a destra c'era il Copilot, che chiedeva un'API a pagamento ed era spento (carta #209, e il 9/12
 * Nicola ha escluso l'API). Adesso negli stessi due posti c'è «Scrivi all'AD», che porta a /seller/scrivi-all-ad:
 * l'AD prepara il lavoro, Nicola lo approva in Admin e va nella vetrina (lib/ad/richieste-dei-negozi.ts).
 *
 * Qui si monta il guscio vero: il negozio approvato vede i due collegamenti, SDG (che è di Nicola) e il negozio
 * ancora in revisione no; nessuno vede più il Copilot.
 */
let percorso = '/seller/dashboard';
let idNegozio = 's-1';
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
  useProfile: () => ({ profile: { id: idNegozio, role: 'seller', store_name: 'Forno', is_approved: true }, userEmail: 'f@f.it', isAuthenticated: true, isSeller: true }),
}));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as never;

const { default: SellerShell, PERCORSO_SCRIVI_ALL_AD } = await import('@/components/seller/SellerShell');
const { SDG_SELLER_ID } = await import('@/lib/products/sdgSeller');

async function collegamenti(opz: { su?: string; id?: string; menu?: 'completo' | 'solo_account' } = {}) {
  percorso = opz.su ?? '/seller/dashboard';
  idNegozio = opz.id ?? 's-1';
  const div = document.createElement('div');
  document.body.appendChild(div);
  const root = createRoot(div);
  await act(async () => {
    root.render(createElement(SellerShell, { menu: opz.menu ?? 'completo' } as never, createElement('p', null, 'contenuto')));
  });
  const versoAd = [...div.querySelectorAll(`a[href="${PERCORSO_SCRIVI_ALL_AD}"]`)].map((a) => (a.textContent ?? '').trim());
  const copilot = div.querySelectorAll('a[href="/seller/products/ai-batch"][title*="Copilot"], a[aria-label*="Copilot"]').length;
  act(() => root.unmount());
  div.remove();
  return { versoAd, copilot };
}

describe('«Scrivi all\'AD» al posto del Copilot', () => {
  it('il negozio approvato lo trova in cima al menu e nel bottone in basso', async () => {
    const { versoAd, copilot } = await collegamenti();
    expect(PERCORSO_SCRIVI_ALL_AD).toBe('/seller/scrivi-all-ad');
    expect(versoAd).toHaveLength(2);
    expect(versoAd.every((t) => t.includes('Scrivi all'))).toBe(true);
    expect(copilot).toBe(0);
  });

  it('sulla sua pagina resta solo la voce del menu, accesa', async () => {
    const { versoAd } = await collegamenti({ su: '/seller/scrivi-all-ad' });
    expect(versoAd).toHaveLength(1);
  });

  it('SDG, che è di Nicola, non scrive a sé stesso', async () => {
    expect((await collegamenti({ id: SDG_SELLER_ID })).versoAd).toHaveLength(0);
  });

  it('il pannello con il solo account (negozio non ancora approvato) non lo mostra', async () => {
    expect((await collegamenti({ menu: 'solo_account' })).versoAd).toHaveLength(0);
  });
});
