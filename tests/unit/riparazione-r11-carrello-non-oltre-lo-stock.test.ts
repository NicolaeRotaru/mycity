/**
 * @vitest-environment jsdom
 */
/**
 * Con «Aggiungi al carrello» ripetuto la scheda portava nel carrello più pezzi di quelli disponibili e
 * diceva sempre «aggiunto». Adesso la quantità non supera lo stock (contando ciò che c'è già) e il
 * messaggio dice il vero. Scheda VERA, carrello vero (lib/cart), orologio finto per passare il freno
 * del doppio tocco fra un clic e l'altro.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { accendi, clicca } from './aiuti/schermo';

const mondo = vi.hoisted(() => ({
  prodotto: null as null | Record<string, unknown>,
  avvisi: [] as Array<{ tipo: string; testo: string; id?: unknown }>,
}));
const { nulla } = vi.hoisted(() => ({ nulla: () => null }));

// React 18 in node_modules non ha `use`: la pagina lo usa solo per leggere `params`.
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
vi.mock('sonner', () => {
  const segna = (tipo: string) => (testo: string, opzioni?: { id?: unknown }) => {
    mondo.avvisi.push({ tipo, testo: String(testo), id: opzioni?.id });
  };
  return {
    toast: Object.assign(segna('toast'), {
      success: segna('success'),
      error: segna('error'),
      info: segna('info'),
      warning: segna('warning'),
      message: segna('message'),
    }),
  };
});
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
  useProfile: () => ({ isAuthenticated: true, profile: { id: 'cliente-1' }, isSeller: false, isAdmin: false }),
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
vi.mock('@/components/ui/DeliveryCutoff', () => ({ DeliveryCutoff: nulla }));
vi.mock('@/components/ui/SocialProof', () => ({ SocialProof: nulla }));

import ProductPage from '@/app/product/[id]/page';

const scheda = {
  id: 'p-1', name: 'Filone', description: null, price: 4, images: [], seller_id: 'neg-1', status: 'active',
  created_at: '2026-01-01T00:00:00Z', category_id: null, stock: 3, attributes: null, unit: null,
  compare_at_price: null, condition: null, express_enabled: null, has_variants: false, tags: null,
  categories: null,
  profiles: { id: 'neg-1', store_name: 'Forno', is_approved: true, offers_express: null, store_hours: null },
};

import { getCart } from '@/lib/cart';

let schermo: ReturnType<typeof accendi> | null = null;
afterEach(() => {
  schermo?.smonta();
  schermo = null;
  vi.useRealTimers();
  localStorage.clear();
  mondo.avvisi = [];
});

async function apri() {
  (globalThis as Record<string, unknown>).IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  (window.HTMLElement.prototype as unknown as { scrollTo: () => void }).scrollTo = () => undefined;
  mondo.prodotto = scheda;
  schermo = accendi(ProductPage, { params: { valore: { id: 'p-1' } } });
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return schermo.radice;
}
const pezzi = () => getCart().filter((c) => c.id === 'p-1').reduce((t, c) => t + c.quantity, 0);

describe('il carrello non supera i pezzi disponibili', () => {
  it('lo stock è 3: cinque «Aggiungi» portano 3 pezzi, e dopo il terzo il messaggio dice che sono tutti', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const radice = await apri();
    const pulsante = radice.querySelector('#acquisto-principale')!;
    for (let i = 0; i < 5; i++) {
      vi.setSystemTime(new Date(Date.UTC(2026, 11, 11, 10, 0, i * 10)));
      await act(async () => { clicca(pulsante); });
    }
    expect(pezzi(), 'nel carrello più pezzi dello stock').toBe(3);
    const testi = mondo.avvisi.map((a) => a.testo);
    expect(testi.filter((t) => /aggiunto al carrello/i.test(t))).toHaveLength(3);
    const ultimo = testi[testi.length - 1];
    expect(ultimo).toContain('Ne hai già 3 nel carrello, sono tutti quelli disponibili');
    expect(ultimo).not.toMatch(/aggiunto al carrello/i);
  });

  it('quantità 2 con 2 già dentro e stock 3: ne entra 1, e il messaggio dice quanti ne ha ora', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const radice = await apri();
    const piu = radice.querySelector('button[aria-label="Aumenta quantità"]')!;
    await act(async () => { clicca(piu); });
    const pulsante = radice.querySelector('#acquisto-principale')!;
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 11, 10, 0, 0)));
    await act(async () => { clicca(pulsante); });
    expect(pezzi()).toBe(2);
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 11, 10, 0, 30)));
    await act(async () => { clicca(pulsante); });
    expect(pezzi()).toBe(3);
    expect(mondo.avvisi[mondo.avvisi.length - 1].testo).toContain('ne hai ora 3 nel carrello, sono tutti quelli disponibili');
  });

  it('carrello 5 con stock 3: il messaggio non dice 5, dice i pezzi disponibili e non aggiunge nulla', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    localStorage.setItem('cart', JSON.stringify([{ id: 'p-1', name: 'Filone', price: 4, quantity: 5, sellerId: 'neg-1' }]));
    const radice = await apri();
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 11, 10, 0, 0)));
    await act(async () => { clicca(radice.querySelector('#acquisto-principale')!); });
    expect(pezzi()).toBe(5);
    const ultimo = mondo.avvisi[mondo.avvisi.length - 1].testo;
    expect(ultimo).toContain('tutti i pezzi disponibili (3)');
    expect(ultimo).not.toContain('Ne hai già 5');
  });
});
