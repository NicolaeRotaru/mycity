/**
 * @vitest-environment jsdom
 */
/**
 * R09-012 — Cercando il prodotto dal codice a barre, se la rete cade il negoziante non vedeva
 * nessun avviso: il «Cerco il prodotto…» spariva e basta. Ora il caricamento si chiude con un
 * avviso che dice che il codice è salvato e la ricerca non è riuscita.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

const avvisi = vi.hoisted(() => ({ visti: [] as string[] }));
vi.mock('sonner', () => {
  const dice = (m: unknown) => { if (typeof m === 'string') avvisi.visti.push(m); return 'id'; };
  return { toast: Object.assign(vi.fn(), { success: dice, error: dice, info: dice, warning: dice, loading: vi.fn(() => 'tid'), dismiss: vi.fn() }) };
});
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/' }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@/components/seller/BarcodeScanner', async () => {
  const { createElement: ce } = await import('react');
  return { default: (p: { onDetected: (c: string) => void }) => ce('button', { id: 'finto-lettore', type: 'button', onClick: () => p.onDetected('8001234567890') }) };
});
vi.mock('@/lib/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }), getUser: async () => ({ data: { user: { id: 's1' } } }) } },
}));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = function scrollIntoView() {} as never;

const montati: { unmount: () => void }[] = [];
afterEach(() => { while (montati.length > 0) montati.pop()!.unmount(); vi.unstubAllGlobals(); avvisi.visti = []; });

describe('R09-012 · codice a barre con la rete caduta', () => {
  it('la ricerca online che cade lascia un avviso al negoziante', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const { default: ProductForm } = await import('@/components/seller/ProductForm');
    const div = document.createElement('div');
    document.body.appendChild(div);
    const root = createRoot(div);
    montati.push(root);
    await act(async () => {
      root.render(createElement(ProductForm, {
        mode: 'create', categories: [], aiAccesa: true, sellerOffersExpress: false, onSubmit: vi.fn(),
      } as never));
    });
    const lettore = div.querySelector('#finto-lettore') as HTMLButtonElement;
    expect(lettore, 'controprova: il lettore finto c\'è').toBeTruthy();
    await act(async () => { lettore.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(avvisi.visti.some((m) => /EAN/.test(m) && /non è riuscita/.test(m))).toBe(true);
  });
});
