// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { accendi } from './aiuti/schermo';
import { FRASE_RESO, VOCE_CONSEGNA } from '@/lib/promesse-pubbliche';
import { FRASE_CONDIZIONI } from '@/lib/agenzia/preventivo';
import { FRASE_CONTANTI, PAGAMENTO_ONLINE_SERVIZI } from '@/lib/agenzia/pagamento-servizi';
import { SDG_SELLER_ID } from '@/lib/products/sdgSeller';

/**
 * La pagina di un abbonamento di SDG non promette consegna, pagamento alla consegna, costo di
 * consegna né reso come per la merce: il riquadro verde dice le condizioni del canone e, finché il
 * pagamento online è spento, che si paga in contanti di persona. Si rende la scheda vera.
 */
const mondo = vi.hoisted(() => ({ prodotto: null as null | Record<string, unknown> }));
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
  toast: Object.assign(() => undefined, { success: () => undefined, error: () => undefined, info: () => undefined }),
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
    if (k[0] === 'product-variants') return { data: [], isError: false, refetch: () => undefined };
    return { data: undefined, isLoading: false, isError: false, refetch: () => undefined };
  },
  useMutation: () => ({ mutate: () => undefined, mutateAsync: async () => undefined, isPending: false }),
  useQueryClient: () => ({ invalidateQueries: () => undefined, setQueryData: () => undefined }),
}));
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ isAuthenticated: true, profile: { id: 'titolare-1' }, isSeller: false, isAdmin: false }),
}));
vi.mock('@/components/hooks/useShoppingMode', () => ({ useShoppingMode: () => 'shop', useCanPurchase: () => true }));
vi.mock('@/components/hooks/useFavorites', () => ({
  useFavorites: () => ({ favorites: new Set(), lettoDavvero: true, toggle: { mutate: () => undefined } }),
}));
vi.mock('@/components/hooks/useExternalProduct', () => ({ useExternalProduct: () => ({}) }));
vi.mock('@/components/hooks/useBottomSheetA11y', () => ({ useBottomSheetA11y: () => undefined }));
vi.mock('@/components/checkout/PaymentMethodSelector', () => ({ ricordaMetodoScelto: () => undefined }));
vi.mock('@/components/StickyAddToCart', () => ({ default: nulla }));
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
// La promessa dell'orario di consegna: qui basta sapere se la scheda la mette.
vi.mock('@/components/ui/DeliveryCutoff', async () => {
  const { createElement: ce } = await import('react');
  return { DeliveryCutoff: () => ce('span', null, 'PROMESSA-ORARIO-DI-CONSEGNA') };
});

import ProductPage from '@/app/product/[id]/page';

function scheda(sellerId: string, storeName: string, nome: string, prezzo: number) {
  return {
    id: 'p-1', name: nome, description: null, price: prezzo, images: [], seller_id: sellerId, status: 'active',
    created_at: '2026-01-01T00:00:00Z', category_id: null, stock: null, attributes: null, unit: null,
    compare_at_price: null, condition: null, express_enabled: null, has_variants: false, tags: null, categories: null,
    profiles: { id: sellerId, store_name: storeName, is_approved: true, offers_express: null, store_hours: null },
  };
}

let schermo: ReturnType<typeof accendi> | null = null;
afterEach(() => {
  schermo?.smonta();
  schermo = null;
  localStorage.clear();
});

async function apri(prodotto: Record<string, unknown>) {
  (globalThis as Record<string, unknown>).IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  (window.HTMLElement.prototype as unknown as { scrollTo: () => void }).scrollTo = () => undefined;
  mondo.prodotto = prodotto;
  schermo = accendi(ProductPage, { params: { valore: { id: 'p-1' } } });
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return schermo.radice.textContent ?? '';
}

describe('la pagina di un abbonamento di SDG non promette consegna né reso', () => {
  it('niente orario di consegna, costo di consegna, pagamento alla consegna né reso in 14 giorni', async () => {
    const testo = await apri(scheda(SDG_SELLER_ID, 'SDG Agenzia', 'Abbonamento Business', 200));
    expect(testo).not.toContain('PROMESSA-ORARIO-DI-CONSEGNA');
    expect(testo).not.toContain(VOCE_CONSEGNA);
    expect(testo).not.toMatch(/alla consegna/i);
    expect(testo).not.toContain('paghi solo quando arriva');
    expect(testo).not.toContain(FRASE_RESO);
    expect(testo).not.toMatch(/14 giorni/);
  });

  it('dice le condizioni del canone e come si paga', async () => {
    const testo = await apri(scheda(SDG_SELLER_ID, 'SDG Agenzia', 'Abbonamento Business', 200));
    expect(testo).toContain('niente consegna e niente reso');
    expect(testo).toContain(FRASE_CONDIZIONI);
    if (!PAGAMENTO_ONLINE_SERVIZI) expect(testo).toContain(FRASE_CONTANTI);
  });

  it('un prodotto di un negozio continua a promettere consegna e reso', async () => {
    const testo = await apri(scheda('neg-1', 'Forno', 'Pane', 3));
    expect(testo).toContain('PROMESSA-ORARIO-DI-CONSEGNA');
    expect(testo).toContain(VOCE_CONSEGNA);
    expect(testo).toContain(FRASE_RESO);
  });
});
