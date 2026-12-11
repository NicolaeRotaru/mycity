/**
 * @vitest-environment jsdom
 */
/**
 * R01-006 — Dopo il «c'è già» del vincolo, la scheda rilegge la propria recensione. All'amministratore la
 * regola di lettura dà anche le nascoste: la riga torna e la frase «nascosta» non scattava, restava quella
 * falsa «resta pubblicata la recensione di prima». Qui la scheda VERA con l'invio vero davanti a un
 * database finto che risponde come a un amministratore (o come a un cliente, senza la riga nascosta).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type Riga = Record<string, unknown>;
const mondo = vi.hoisted(() => ({
  prodotto: null as null | Record<string, unknown>,
  avvisi: [] as string[],
  // Le recensioni di questo prodotto che chi guarda riesce a LEGGERE (la regola della 999zo toglie
  // le nascoste a tutti, tranne allo staff: qui le righe sono già quelle che il database darebbe).
  righe: [] as Riga[],
  inserimenti: 0,
  // Vero = database prima della 999zo: chiedere la colonna nascosta_il è un errore.
  senzaColonna: false,
  admin: false,
  // Vero = la lettura delle recensioni cade (errore passeggero).
  lettureCadono: false,
}));
const { nulla, domanda } = vi.hoisted(() => {
  const domanda = (tabella: string) => {
    const filtri: Array<(r: Record<string, unknown>) => boolean> = [];
    let inserisce = false;
    let colonne = '';
    const b = {
      select: (c?: string) => { colonne = c ?? ''; return b; },
      insert: () => { inserisce = true; mondo.inserimenti += 1; return b; },
      eq: (c: string, v: unknown) => { filtri.push((r) => r[c] === v); return b; },
      is: () => b,
      order: () => b,
      limit: () => b,
      then: (ok: (x: unknown) => unknown, ko?: (e: unknown) => unknown) => {
        let esito: unknown;
        if (tabella === 'order_items') esito = { data: [{ id: 'oi-1' }], error: null };
        else if (tabella === 'reviews' && inserisce) {
          esito = { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "reviews_product_user_unique"' } };
        } else if (tabella === 'reviews' && mondo.lettureCadono) {
          esito = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
        } else if (tabella === 'reviews' && mondo.senzaColonna && colonne.includes('nascosta_il')) {
          esito = { data: null, error: { code: '42703', message: 'column reviews.nascosta_il does not exist' } };
        } else if (tabella === 'reviews') esito = { data: mondo.righe.filter((r) => filtri.every((f) => f(r))), error: null };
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
    // Sono vere solo le domande delle recensioni di p-1 (compresa «la mia recensione»); il resto è fermo.
    useQuery: (o: { queryKey: readonly unknown[] }) => {
      const k = o.queryKey;
      if (k[0] === 'reviews' && k[1] === 'p-1') return vero.useQuery(o as never);
      if (k[0] === 'products' && k[1] === 'detail') return { data: mondo.prodotto, isLoading: false, isError: false, refetch: () => undefined };
      return { data: undefined, isLoading: false, isError: false, refetch: () => undefined };
    },
    useQueryClient: () => ({ invalidateQueries: () => undefined, setQueryData: () => undefined }),
  };
});
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ isAuthenticated: true, profile: { id: 'cliente-1' }, isSeller: false, isAdmin: mondo.admin }),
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
  vi.setSystemTime(new Date('2026-12-11T10:00:00Z'));
});
afterEach(() => {
  act(() => root?.unmount()); root = null; box?.remove(); box = null;
  mondo.avvisi = []; mondo.righe = []; mondo.inserimenti = 0; mondo.senzaColonna = false; mondo.admin = false; mondo.lettureCadono = false;
  vi.useRealTimers();
});

const pausa = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const modulo = () => box!.querySelector('[role="group"][aria-label="Il tuo voto"]')?.closest('form') ?? null;

async function apri() {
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
  for (let i = 0; i < 6; i++) await pausa();
  return box!.querySelector('#recensioni')!.textContent ?? '';
}

async function inviaUnaRecensione() {
  await apri();
  const m = modulo()!;
  expect(m, 'il modulo della recensione non c è').not.toBeNull();
  const tre = m.querySelector('button[aria-label="3 stelle"]') as HTMLButtonElement;
  await act(async () => { tre.click(); });
  await act(async () => { m.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
  for (let i = 0; i < 8; i++) await pausa();
}

describe('R01-006 · l\'amministratore con la propria recensione nascosta non legge «resta pubblicata»', () => {
  it('IL CASO CHE ROMPEVA — la sua riga torna (è staff) ma nascosta: si dice nascosta', async () => {
    mondo.admin = true;
    mondo.righe = [{ id: 'r-1', product_id: 'p-1', user_id: 'cliente-1', nascosta_il: '2026-12-03T20:00:00Z' }];
    await inviaUnaRecensione();
    expect(mondo.inserimenti, 'l invio non è partito').toBe(1);
    const detto = mondo.avvisi.join(' ');
    expect(detto, 'all amministratore con la recensione nascosta si dice che resta pubblicata').not.toContain('resta pubblicata');
    expect(detto).toContain('nascosta dallo staff');
  });

  it('il cliente con la recensione nascosta (la riga non torna) legge ancora che è nascosta', async () => {
    mondo.righe = [];
    await inviaUnaRecensione();
    expect(mondo.avvisi.join(' ')).toContain('nascosta dallo staff');
  });

  it('se la lettura cade resta la frase di sempre, non un «nascosta» inventato', async () => {
    mondo.lettureCadono = true;
    await inviaUnaRecensione();
    const detto = mondo.avvisi.join(' ');
    expect(detto).toContain('resta pubblicata la recensione di prima');
    expect(detto).not.toContain('nascosta dallo staff');
  });
});
