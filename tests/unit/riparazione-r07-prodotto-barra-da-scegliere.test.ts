// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { accendi } from './aiuti/schermo';

/**
 * Al telefono la barra d'acquisto in fondo non scrive «Esaurito» su un prodotto con le taglie tutte
 * disponibili solo perché il cliente non ha ancora scelto la taglia: scrive «Scegli» («Scegli le
 * opzioni» per il lettore di schermo) e porta ai selettori. «Esaurito» resta per il prodotto che
 * non c'è più. Si rendono la scheda vera e la barra vera, col pulsante principale sotto la piega.
 */
const mondo = vi.hoisted(() => ({
  prodotto: null as null | Record<string, unknown>,
  varianti: [] as Array<Record<string, unknown>>,
  avvisi: [] as string[],
}));
const { nulla } = vi.hoisted(() => ({ nulla: () => null }));

vi.mock('react', async (importOriginal) => {
  const vero = await importOriginal<typeof import('react')>();
  return { ...vero, use: (p: { valore: unknown }) => p.valore };
});
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, back: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/product/p-1',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('sonner', () => ({
  toast: Object.assign(() => undefined, {
    success: () => undefined,
    error: (m: string) => { mondo.avvisi.push(m); },
    info: () => undefined,
  }),
}));
vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));
vi.mock('@/lib/cart-sync', () => ({ syncAbandonedCart: () => undefined }));
vi.mock('@/lib/analytics/events', () => ({
  trackAddToCart: () => undefined,
  trackRemoveFromCart: () => undefined,
  trackReviewSubmitted: () => undefined,
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: (o: { queryKey: readonly unknown[] }) => {
    const k = o.queryKey;
    if (k[0] === 'products' && k[1] === 'detail') return { data: mondo.prodotto, isLoading: false, isError: false, refetch: () => undefined };
    if (k[0] === 'product-active-discount') return { data: 0, isError: false };
    if (k[0] === 'product-variants') return { data: mondo.varianti, isError: false, refetch: () => undefined };
    return { data: undefined, isLoading: false, isError: false, refetch: () => undefined };
  },
  useMutation: () => ({ mutate: () => undefined, mutateAsync: async () => undefined, isPending: false }),
  useQueryClient: () => ({ invalidateQueries: () => undefined, setQueryData: () => undefined }),
}));
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ isAuthenticated: true, profile: { id: 'cliente-1' }, isSeller: false, isAdmin: false }),
}));
vi.mock('@/components/hooks/useShoppingMode', () => ({ useShoppingMode: () => 'shop', useCanPurchase: () => true }));
vi.mock('@/components/hooks/useFavorites', () => ({
  useFavorites: () => ({ favorites: new Set(), lettoDavvero: true, toggle: { mutate: () => undefined } }),
}));
vi.mock('@/components/hooks/useExternalProduct', () => ({ useExternalProduct: () => ({}) }));
vi.mock('@/components/hooks/useBottomSheetA11y', () => ({ useBottomSheetA11y: () => undefined }));
vi.mock('@/components/checkout/PaymentMethodSelector', () => ({ ricordaMetodoScelto: () => undefined }));
vi.mock('@/components/ContactSellerButton', () => ({ default: nulla }));
vi.mock('@/components/ProductViewTracker', () => ({ default: nulla }));
vi.mock('@/components/ProductQA', () => ({ default: nulla }));
vi.mock('@/components/RecentlyViewed', () => ({ default: nulla }));
vi.mock('@/components/QuandoSiVede', () => ({ default: nulla }));
vi.mock('@/components/SimilarProducts', () => ({ default: nulla }));
vi.mock('@/components/ActivePromoBadge', () => ({ default: nulla }));
vi.mock('@/components/AddToListButton', () => ({ default: nulla }));
vi.mock('@/components/PhotoReviewUpload', () => ({ default: nulla }));
vi.mock('@/components/products/SellerCard', () => ({ SellerCard: nulla }));
vi.mock('@/components/products/VendutoDa', () => ({ VendutoDa: nulla }));
vi.mock('@/components/Segnala', () => ({ Segnala: nulla }));
vi.mock('@/components/products/AllergensAccordion', () => ({ AllergensAccordion: nulla }));
vi.mock('@/components/products/FrequentlyBoughtTogether', () => ({ FrequentlyBoughtTogether: nulla }));
vi.mock('@/components/ui/SocialProof', () => ({ SocialProof: nulla }));
vi.mock('@/components/ui/DeliveryCutoff', () => ({ DeliveryCutoff: nulla }));

import ProductPage from '@/app/product/[id]/page';

const maglia = {
  id: 'p-1', name: 'Maglia', description: null, price: 25, images: [], seller_id: 'neg-1', status: 'active',
  created_at: '2026-01-01T00:00:00Z', category_id: null, stock: 12, attributes: null, unit: null,
  compare_at_price: null, condition: null, express_enabled: null, has_variants: true, tags: null, categories: null,
  profiles: { id: 'neg-1', store_name: 'Boutique', is_approved: true, offers_express: null, store_hours: null },
};
const taglie = (stock: number) => ['S', 'M', 'L'].map((t) => ({ id: `v-${t}`, options: { Taglia: t }, label: t, stock }));

// Il pulsante principale sta sotto la piega: l'osservatore dice subito «non si vede».
class OsservatoreSottoLaPiega {
  constructor(private cb: (voci: Array<{ isIntersecting: boolean }>) => void) {}
  observe() { this.cb([{ isIntersecting: false }]); }
  unobserve() {}
  disconnect() {}
}

let schermo: ReturnType<typeof accendi> | null = null;
afterEach(() => {
  schermo?.smonta();
  schermo = null;
  localStorage.clear();
  mondo.avvisi = [];
});

async function apri(varianti: Array<Record<string, unknown>>) {
  (globalThis as Record<string, unknown>).IntersectionObserver = OsservatoreSottoLaPiega;
  (window.HTMLElement.prototype as unknown as { scrollTo: () => void }).scrollTo = () => undefined;
  (window.HTMLElement.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => undefined;
  mondo.prodotto = maglia;
  mondo.varianti = varianti;
  schermo = accendi(ProductPage, { params: { valore: { id: 'p-1' } } });
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const barra = schermo.radice.querySelector('[aria-label="Acquisto rapido"]') as HTMLElement | null;
  expect(barra, 'la barra in fondo deve esserci col pulsante principale sotto la piega').not.toBeNull();
  const pulsante = Array.from(barra!.querySelectorAll('button')).at(-1)!;
  return { radice: schermo.radice, barra: barra!, pulsante };
}

describe('la barra in fondo con la taglia ancora da scegliere', () => {
  it('taglie tutte disponibili, nessuna scelta: niente «Esaurito» né «Non disponibile»', async () => {
    const { barra, pulsante } = await apri(taglie(4));
    expect(barra.textContent).not.toContain('Esaurito');
    expect(barra.textContent).not.toContain('Non disponibile');
    expect(pulsante.getAttribute('aria-label')).toBe('Scegli le opzioni');
    expect(pulsante.textContent).toContain('Scegli');
  });

  it('il tocco porta ai selettori delle taglie', async () => {
    const { radice, pulsante } = await apri(taglie(4));
    const primaTaglia = radice.querySelector('[role="group"][aria-labelledby="opt-Taglia"] button');
    expect(primaTaglia, 'i selettori delle taglie ci sono').not.toBeNull();
    await act(async () => { pulsante.click(); });
    expect(document.activeElement).toBe(primaTaglia);
  });

  it('tutte le taglie esaurite: la barra dice ancora «Esaurito»', async () => {
    const { barra, pulsante } = await apri(taglie(0));
    expect(barra.textContent).toContain('Esaurito');
    expect(pulsante.getAttribute('aria-label')).toBe('Non disponibile');
    expect(pulsante.getAttribute('aria-disabled')).toBe('true');
  });
});
