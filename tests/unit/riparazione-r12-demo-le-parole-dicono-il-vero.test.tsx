/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * R12 — In modalità demo (negozio approvato che il database non mette in vetrina) il modulo del nuovo
 * prodotto diceva «Pubblica prodotto» e «come la vede il cliente», e la pagina «Prodotto pubblicato!»:
 * i clienti non vedono niente. In demo le parole dicono il vero; fuori demo restano com'erano.
 */
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn() }) }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/' }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }), getUser: async () => ({ data: { user: { id: 's1' } } }) } },
}));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

async function monta(demo: boolean) {
  const { default: ProductForm } = await import('@/components/seller/ProductForm');
  const div = document.createElement('div');
  document.body.appendChild(div);
  const root = createRoot(div);
  await act(async () => {
    root.render(createElement(ProductForm, {
      mode: 'create', categories: [{ id: 'c1', name: 'Casa', slug: 'casa', parent_id: null }], aiAccesa: false,
      sellerOffersExpress: false, consegnaDelNegozioNonLetta: false, onSubmit: vi.fn() as never,
      vetrinaNonVisibile: demo,
    } as never));
  });
  return { div, root };
}

describe('R12 — il modulo del nuovo prodotto in demo', () => {
  it('in demo non promette né la pubblicazione né la vista del cliente', async () => {
    const { div, root } = await monta(true);
    const testo = div.textContent ?? '';
    expect(testo).not.toMatch(/Pubblica prodotto/);
    expect(testo).not.toMatch(/come la vede il cliente/i);
    expect(testo).toMatch(/Salva il prodotto/);
    expect(testo).toMatch(/quando la vetrina sarà visibile/);
    root.unmount();
  });

  it('fuori demo le parole restano com\'erano', async () => {
    const { div, root } = await monta(false);
    const testo = div.textContent ?? '';
    expect(testo).toMatch(/Pubblica prodotto/);
    expect(testo).toMatch(/come la vede il cliente/i);
    expect(testo).not.toMatch(/Salva il prodotto/);
    root.unmount();
  });
});

describe('R12 — la pagina del nuovo prodotto', () => {
  const pagina = readFileSync(join(process.cwd(), 'app/seller/products/new/page.tsx'), 'utf8');
  it('legge la regola della demo e la passa al modulo; il toast non dice «pubblicato» in demo', () => {
    expect(pagina).toMatch(/inModalitaDemo\(/);
    expect(pagina).toMatch(/vetrinaNonVisibile=\{/);
    expect(pagina).toMatch(/Prodotto salvato: i clienti lo vedranno quando la tua vetrina sarà visibile/);
    expect(pagina).toMatch(/'Prodotto pubblicato!'/);
  });
});
