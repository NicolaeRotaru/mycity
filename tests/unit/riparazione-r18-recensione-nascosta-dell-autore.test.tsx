/**
 * @vitest-environment jsdom
 */
/**
 * R18-002 — Chi ha la recensione nascosta dallo staff (999zo) non la vede più: la regola di lettura
 * restrittiva vale anche per l'autore. Rivedeva il modulo, scriveva, e il vincolo (product_id, user_id)
 * gli rispondeva «Hai già recensito questo prodotto: resta pubblicata la recensione di prima» — falso,
 * perché è nascosta. Qui la scheda VERA con l'invio vero (React Query) davanti a un database finto:
 * l'inserimento urta il vincolo e la lettura della propria recensione torna vuota (nascosta) o no.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mondo = vi.hoisted(() => ({
  prodotto: null as null | Record<string, unknown>,
  avvisi: [] as string[],
  // Le recensioni che l'autore riesce a LEGGERE: con la sua nascosta, nessuna (regola della 999zo).
  leggibili: [] as Array<Record<string, unknown>>,
  inserimenti: 0,
}));
const { nulla, domanda } = vi.hoisted(() => {
  const domanda = (tabella: string) => {
    const filtri: Array<(r: Record<string, unknown>) => boolean> = [];
    let inserisce = false;
    const b = {
      select: () => b,
      insert: () => { inserisce = true; mondo.inserimenti += 1; return b; },
      eq: (c: string, v: unknown) => { filtri.push((r) => r[c] === v); return b; },
      is: () => b,
      order: () => b,
      limit: () => b,
      then: (ok: (x: unknown) => unknown, ko?: (e: unknown) => unknown) => {
        let esito: unknown;
        // Il cliente ha un ordine consegnato con questo prodotto: può recensire.
        if (tabella === 'order_items') esito = { data: [{ id: 'oi-1' }], error: null };
        else if (tabella === 'reviews' && inserisce) {
          // La sua recensione di prima c'è (anche se nascosta): il vincolo la trova.
          esito = { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "reviews_product_user_unique"' } };
        } else if (tabella === 'reviews') esito = { data: mondo.leggibili.filter((r) => filtri.every((f) => f(r))), error: null };
        else esito = { data: [], error: null };
        return Promise.resolve(esito).then(ok, ko);
      },
    };
    return b;
  };
  return { nulla: () => null, domanda };
});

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
vi.mock('sonner', () => ({
  toast: Object.assign(() => undefined, {
    success: (m: string) => { mondo.avvisi.push(`ok:${m}`); },
    error: (m: string) => { mondo.avvisi.push(`err:${m}`); },
    info: () => undefined,
  }),
}));
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: (t: string) => domanda(t),
    rpc: async () => ({ data: 0, error: null }),
    auth: { getUser: async () => ({ data: { user: { id: 'cliente-1' } } }) },
  },
}));
vi.mock('@/lib/cart-sync', () => ({ syncAbandonedCart: () => undefined }));
vi.mock('@/lib/analytics/events', () => ({
  trackAddToCart: () => undefined,
  trackRemoveFromCart: () => undefined,
  trackReviewSubmitted: () => undefined,
}));
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const vero = await importOriginal<typeof import('@tanstack/react-query')>();
  return {
    ...vero,
    // Le domande sono ferme (anche «può recensire?», quindi il modulo c'è); l'invio è quello vero.
    useQuery: (o: { queryKey: readonly unknown[] }) => {
      const k = o.queryKey;
      if (k[0] === 'products' && k[1] === 'detail') return { data: mondo.prodotto, isLoading: false, isError: false, refetch: () => undefined };
      return { data: undefined, isLoading: false, isError: false, refetch: () => undefined };
    },
    useQueryClient: () => ({ invalidateQueries: () => undefined, setQueryData: () => undefined }),
  };
});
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

const SCHEDA = {
  id: 'p-1', name: 'Focaccia', description: null, price: 4, images: [], seller_id: 'neg-1', status: 'active',
  created_at: '2026-01-01T00:00:00Z', category_id: null, stock: 20, attributes: null, unit: null,
  compare_at_price: null, condition: null, express_enabled: null, has_variants: false, tags: null,
  categories: null,
  profiles: { id: 'neg-1', store_name: 'Forno Bianchi', is_approved: true, offers_express: null, store_hours: null },
};

let root: Root | null = null;
let box: HTMLElement | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
});
afterEach(() => {
  act(() => root?.unmount()); root = null; box?.remove(); box = null;
  mondo.avvisi = []; mondo.leggibili = []; mondo.inserimenti = 0;
  vi.useRealTimers();
});

const pausa = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const modulo = () => box!.querySelector('[role="group"][aria-label="Il tuo voto"]')?.closest('form') ?? null;

async function apriEScrivi() {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as Record<string, unknown>).IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  (window.HTMLElement.prototype as unknown as { scrollTo: () => void }).scrollTo = () => undefined;
  mondo.prodotto = SCHEDA;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  box = document.createElement('div');
  document.body.appendChild(box);
  await act(async () => {
    root = createRoot(box!);
    root.render(createElement(QueryClientProvider, { client: qc }, createElement(ProductPage, { params: { valore: { id: 'p-1' } } } as never)));
  });
  for (let i = 0; i < 4; i++) await pausa();
  const m = modulo()!;
  expect(m, 'il modulo della recensione non c è').not.toBeNull();
  const tre = m.querySelector('button[aria-label="3 stelle"]') as HTMLButtonElement;
  await act(async () => { tre.click(); });
  await act(async () => { m.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
  for (let i = 0; i < 8; i++) await pausa();
  return box!.querySelector('#recensioni')!.textContent ?? '';
}

describe('R18-002 · chi ha la recensione nascosta lo sa, invece di leggere «resta pubblicata»', () => {
  it('IL CASO CHE ROMPEVA — recensione nascosta: dice che è nascosta, non «resta pubblicata», e il modulo lascia il posto alla frase', async () => {
    mondo.leggibili = [];
    const sezione = await apriEScrivi();
    expect(mondo.inserimenti, 'l invio non è partito').toBe(1);
    const detto = mondo.avvisi.join(' ');
    expect(detto, 'all autore della recensione nascosta si dice che è ancora pubblicata').not.toContain('resta pubblicata');
    expect(detto).toContain('nascosta dallo staff');
    expect(modulo(), 'il modulo resta e invita a riscrivere una recensione che non si può pubblicare').toBeNull();
    expect(sezione).toContain('nascosta dallo staff');
  });

  it('recensione di prima visibile: resta la frase di sempre e il modulo resta', async () => {
    mondo.leggibili = [{ id: 'r-1', product_id: 'p-1', user_id: 'cliente-1' }];
    await apriEScrivi();
    const detto = mondo.avvisi.join(' ');
    expect(detto).toContain('Hai già recensito questo prodotto: resta pubblicata la recensione di prima.');
    expect(detto).not.toContain('nascosta dallo staff');
    expect(modulo()).not.toBeNull();
  });
});
