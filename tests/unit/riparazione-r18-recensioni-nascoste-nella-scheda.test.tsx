/**
 * @vitest-environment jsdom
 */
/**
 * R18-003 — La regola di lettura della 999zo lascia all'amministratore anche le recensioni nascoste
 * (nascosta_il): nella scheda del prodotto comparivano come le altre e pesavano nella media.
 * Qui la scheda VERA, con le due domande delle recensioni vere (React Query) davanti a un database
 * finto che risponde come a un amministratore: dà anche le righe nascoste, a meno che la domanda
 * non le tolga. E prima della 999zo (colonna assente) la scheda deve leggere come prima.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type Riga = Record<string, unknown>;
const mondo = vi.hoisted(() => ({
  prodotto: null as null | Record<string, unknown>,
  // Le recensioni nel database. Il database finto risponde come a un amministratore (is_admin()):
  // la regola restrittiva non toglie le nascoste, le toglie solo un filtro della domanda.
  recensioni: [] as Array<Record<string, unknown>>,
  // Vero = database prima della 999zo: la colonna nascosta_il non c'è e un filtro su di lei è un errore.
  senzaColonna: false,
  // R01-009 — Vero = un errore passeggero (non «colonna assente») sulle domande col filtro nascosta_il.
  erroreSulFiltro: false,
}));
const { nulla, domanda } = vi.hoisted(() => {
  const domanda = (tabella: string) => {
    const filtri: Array<(r: Record<string, unknown>) => boolean> = [];
    let chiedeLaColonna = false;
    const b = {
      select: () => b,
      eq: (c: string, v: unknown) => { filtri.push((r) => r[c] === v); return b; },
      is: (c: string, v: unknown) => {
        if (c === 'nascosta_il') chiedeLaColonna = true;
        filtri.push((r) => (r[c] ?? null) === v);
        return b;
      },
      order: () => b,
      limit: () => b,
      then: (ok: (x: unknown) => unknown, ko?: (e: unknown) => unknown) => {
        const esito = tabella !== 'reviews'
          ? { data: [], error: null }
          : mondo.erroreSulFiltro && chiedeLaColonna
            ? { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }
          : mondo.senzaColonna && chiedeLaColonna
            ? { data: null, error: { code: '42703', message: 'column reviews.nascosta_il does not exist' } }
            : { data: mondo.recensioni.filter((r) => filtri.every((f) => f(r))), error: null };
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
  toast: Object.assign(() => undefined, { success: () => undefined, error: () => undefined, info: () => undefined }),
}));
vi.mock('@/lib/supabase/client', () => ({
  supabase: { from: (t: string) => domanda(t), rpc: async () => ({ data: 0, error: null }) },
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
    // Solo le due domande delle recensioni (riepilogo ed elenco) sono quelle vere: il resto è fermo.
    useQuery: (o: { queryKey: readonly unknown[] }) => {
      const k = o.queryKey;
      if (k[0] === 'reviews' && k[1] === 'p-1') return vero.useQuery(o as never);
      if (k[0] === 'products' && k[1] === 'detail') return { data: mondo.prodotto, isLoading: false, isError: false, refetch: () => undefined };
      return { data: undefined, isLoading: false, isError: false, refetch: () => undefined };
    },
    useMutation: () => ({ mutate: () => undefined, mutateAsync: async () => undefined, isPending: false }),
    useQueryClient: () => ({ invalidateQueries: () => undefined, setQueryData: () => undefined }),
  };
});
// Chi guarda è un amministratore collegato.
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ isAuthenticated: true, profile: { id: 'admin-1', role: 'admin' }, isSeller: false, isAdmin: true }),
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
const recensione = (id: string, rating: number, comment: string, extra: Riga = {}): Riga => ({
  id, product_id: 'p-1', rating, comment, created_at: '2026-11-20T10:00:00Z', user_id: `cliente-${id}`,
  photo_urls: null, verified_purchase: true, ...extra,
});

let root: Root | null = null;
let box: HTMLElement | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
});
afterEach(() => {
  act(() => root?.unmount()); root = null; box?.remove(); box = null;
  mondo.recensioni = []; mondo.senzaColonna = false; mondo.erroreSulFiltro = false;
  vi.useRealTimers();
});

async function apri() {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  // Senza il sensore la scheda chiede subito anche l'elenco dei commenti (com'era prima del sensore).
  delete (globalThis as Record<string, unknown>).IntersectionObserver;
  (window.HTMLElement.prototype as unknown as { scrollTo: () => void }).scrollTo = () => undefined;
  mondo.prodotto = SCHEDA;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  box = document.createElement('div');
  document.body.appendChild(box);
  await act(async () => {
    root = createRoot(box!);
    root.render(createElement(QueryClientProvider, { client: qc }, createElement(ProductPage, { params: { valore: { id: 'p-1' } } } as never)));
  });
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const sezione = box.querySelector('#recensioni') as HTMLElement;
  return { titolo: sezione.querySelector('h2')!.textContent ?? '', sezione: sezione.textContent ?? '' };
}

describe('R18-003 · le recensioni nascoste non si vedono nella scheda, nemmeno da amministratore', () => {
  it('IL CASO CHE ROMPEVA — con una recensione nascosta da 1 stella la media resta 5,0 su una recensione, e il suo testo non compare', async () => {
    mondo.recensioni = [
      recensione('r1', 5, 'Buonissima, la ricompro', { nascosta_il: null }),
      recensione('r2', 1, 'Testo tolto dallo staff', { nascosta_il: '2026-12-03T20:00:00Z' }),
    ];
    const s = await apri();
    expect(s.titolo, 'la recensione nascosta pesa nella media o nel numero').toContain('5,0 (1)');
    expect(s.sezione).toContain('Buonissima, la ricompro');
    expect(s.sezione, 'la recensione nascosta compare nell elenco').not.toContain('Testo tolto dallo staff');
  });

  it('prima della 999zo (colonna assente) la scheda legge come prima: tutte le recensioni, media su tutte', async () => {
    mondo.senzaColonna = true;
    mondo.recensioni = [recensione('r1', 5, 'Buonissima, la ricompro'), recensione('r2', 3, 'Un po secca')];
    const s = await apri();
    expect(s.titolo, 'senza la colonna la scheda ha perso le recensioni').toContain('4,0 (2)');
    expect(s.sezione).toContain('Buonissima, la ricompro');
    expect(s.sezione).toContain('Un po secca');
  });

  // R01-009 — Un errore passeggero sulla domanda col filtro NON è «la colonna non c'è»: rileggere senza
  // filtro farebbe vedere (e contare) le nascoste all'amministratore. Con `if (error)` al posto di
  // `colonnaNonTrovata` questa prova diventa rossa.
  it('un errore passeggero sul filtro non fa rileggere senza filtro: le nascoste restano fuori', async () => {
    mondo.erroreSulFiltro = true;
    mondo.recensioni = [
      recensione('r1', 5, 'Buonissima, la ricompro', { nascosta_il: null }),
      recensione('r2', 1, 'Testo tolto dallo staff', { nascosta_il: '2026-12-03T20:00:00Z' }),
    ];
    const s = await apri();
    expect(s.sezione, 'dopo un errore passeggero la scheda ha riletto senza filtro e mostra una nascosta').not.toContain('Testo tolto dallo staff');
    expect(s.titolo, 'dopo un errore passeggero la scheda conta le nascoste nella media').not.toContain('3,0 (2)');
    expect(s.titolo).not.toContain('(2)');
  });
});
