/**
 * @vitest-environment jsdom
 */
/**
 * La vetrina (useStorePageData) legge il sito salvato UNA volta per sito, non a ogni disegno: quando una parte del sito
 * è scartata, `normalizeSite` scrive un avviso nel registro (e a Sentry), e senza memoria lo riscriveva a ogni disegno,
 * per ogni visitatore.
 * Caso (dato → atteso): un negozio col tema del sito non valido, la pagina disegnata più volte (le domande che
 * arrivano, poi due disegni in più) → un avviso solo.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const STORE = vi.hoisted(() => ({
  id: 'negozio-1',
  store_name: 'Bottega di prova',
  is_approved: true,
  store_customization: null,
  // Un tema che non esiste: la lettura del sito lo scarta e lo scrive nel registro.
  store_site: { theme: 'tema-che-non-esiste', pages: [] },
}));

vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('@/lib/queries/catalogo', () => ({
  domandaNegozio: (_client: unknown, id: string) => ({ queryKey: ['negozio-di-prova', id], queryFn: async () => STORE }),
}));
vi.mock('@/lib/queries/seller-public-profiles', () => ({ fetchNomiPubblici: async () => new Map() }));
vi.mock('@/lib/queries/profili-pubblici', () => ({ conAutoriPubblici: async () => [] }));
vi.mock('@/lib/supabase/client', () => {
  const vuoto = { data: [], error: null };
  const domanda = (): Record<string, unknown> => {
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'order', 'limit', 'lte', 'gte']) b[m] = () => b;
    b.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(vuoto).then(ok, ko);
    return b;
  };
  return { supabase: { from: () => domanda(), rpc: async () => vuoto } };
});

import { logger } from '@/lib/logger';
import { leggiSito } from '@/lib/store-site';
import { useStorePageData } from '@/components/store-sections/useStorePageData';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let radice: Root | null = null;
afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
});

const giri = async (n = 10) => {
  for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};

describe('la vetrina scrive l\'avviso del sito scartato una volta, non a ogni disegno', () => {
  it('due disegni in più dopo che il negozio è arrivato: un avviso solo', async () => {
    // Il dato della prova è davvero un sito con una parte scartata.
    expect(leggiSito(STORE.store_site).scartate.length).toBeGreaterThan(0);

    let disegniColNegozio = 0;
    function Vetrina({ giro }: { giro: number }) {
      const dati = useStorePageData('negozio-1');
      if (dati.store) disegniColNegozio += 1;
      return createElement('p', null, `${giro}-${dati.site.theme}`);
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const disegna = (giro: number) =>
      act(() => radice!.render(createElement(QueryClientProvider, { client }, createElement(Vetrina, { giro }))));

    const contenitore = document.createElement('div');
    document.body.appendChild(contenitore);
    radice = createRoot(contenitore);
    disegna(0);
    await giri();
    disegna(1);
    disegna(2);
    await giri(2);

    const avvisi = vi.mocked(logger.warn).mock.calls.filter(([testo]) => String(testo).includes('parti del sito salvato scartate'));
    // La pagina si è disegnata più volte col negozio: senza memoria, un avviso per disegno.
    expect(disegniColNegozio).toBeGreaterThanOrEqual(3);
    expect(avvisi).toHaveLength(1);
  });
});
