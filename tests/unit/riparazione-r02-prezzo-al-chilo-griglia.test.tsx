// @vitest-environment jsdom
/**
 * R02-006 — Nelle griglie il prezzo al chilo non compariva mai. Ora la scheda della griglia scrive
 * «(€/kg)» o «(€/L)» come la pagina del prodotto, solo per gli alimenti con una quantità netta leggibile.
 */
import { describe, it, expect, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next/image', () => ({ default: ({ src, alt }: { src: string; alt: string }) => createElement('img', { src, alt }) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...r }: { href: string; children?: unknown }) => createElement('a', { href, ...r }, children as never) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/cart', () => ({ addToCart: vi.fn() }));
vi.mock('@/components/hooks/useFavorites', () => ({ useFavorites: () => ({ favorites: new Set<string>(), lettoDavvero: true, toggle: vi.fn() }) }));
vi.mock('@/components/hooks/useProfile', () => ({ useProfile: () => ({ isSeller: false, isAdmin: false }) }));
vi.mock('@/components/hooks/useShoppingMode', () => ({ useShoppingMode: () => true, useCanPurchase: () => true }));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const { default: ProductCard } = await import('@/components/ProductCard');

async function scheda(extra: Record<string, unknown>) {
  const div = document.createElement('div');
  document.body.appendChild(div);
  const root = createRoot(div);
  await act(async () => {
    root.render(createElement(ProductCard, { id: 'p1', name: 'Pasta', price: 3.15, images: ['https://x/y.jpg'], storeName: 'Forno', sellerId: 's1', stock: 20, ...extra }));
  });
  return { div, root };
}

describe('R02-006 — il prezzo al chilo nella griglia', () => {
  it('alimento con peso netto: 3,15 € per 400 g sono 7,88 €/kg, come nella scheda', async () => {
    const { div, root } = await scheda({ categorySlug: 'alimentari', unit: 'pezzo', attributes: { peso: '400 g' } });
    expect(div.textContent).toMatch(/7,88\s*€?\s*\/kg/);
    root.unmount();
  });
  it('liquido: al litro', async () => {
    const { div, root } = await scheda({ price: 2, attributes: { peso: '50 cl', ingredienti: 'acqua' } });
    expect(div.textContent).toMatch(/4,00\s*€?\s*\/L/);
    root.unmount();
  });
  it('con la promo il conto parte dal prezzo che si paga', async () => {
    const { div, root } = await scheda({ price: 10, discountPercent: 20, categorySlug: 'alimentari', attributes: { peso: '1 kg' } });
    expect(div.textContent).toMatch(/8,00\s*€?\s*\/kg/);
    root.unmount();
  });
  it('niente riga: non alimento, quantità non leggibile, o venduto a peso', async () => {
    for (const extra of [
      { categorySlug: 'abbigliamento', attributes: { peso: '400 g' } },
      { categorySlug: 'alimentari', attributes: { peso: '6 pezzi' } },
      { categorySlug: 'alimentari', attributes: {} },
      { categorySlug: 'alimentari', unit: 'kg', attributes: { peso: '400 g' } },
      {},
    ]) {
      const { div, root } = await scheda(extra);
      expect(div.querySelector('[data-testid="prezzo-unitario"]')).toBeNull();
      root.unmount();
    }
  });
});
