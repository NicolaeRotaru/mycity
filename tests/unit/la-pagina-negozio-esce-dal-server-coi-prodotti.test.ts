import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient, hashKey, hydrate } from '@tanstack/react-query';
import { queryKeys } from '@/lib/queries/keys';

/**
 * t-7cfd9d (11/12/2026) — La pagina di un negozio, letta come la legge un motore di ricerca senza
 * far girare il JavaScript, aveva 0 prodotti: il server precaricava vetrina, «Venduto da» e
 * stelle, ma non la prima pagina della griglia (`ProductGrid` dentro `StoreProductExplorer`).
 *
 * Qui il precarico VERO del negozio. La lettura dei prodotti è finta (una pagina di due prodotti),
 * il resto del database esplode: conta solo che lo stato del server contenga la voce con la
 * chiave ESATTA che la griglia del negozio cerca al primo disegno, con i prodotti dentro.
 */

const PANE = 'negozio-pane';

const { lettura } = vi.hoisted(() => ({
  lettura: {
    chieste: [] as Array<Record<string, unknown>>,
    rompi: false,
  },
}));

/** Un database che a ogni lettura risponde «errore»: vetrina, «Venduto da» e stelle cadono (e si riempiono dal browser). */
vi.mock('@/lib/supabase/anonimo', () => {
  const catena: unknown = new Proxy(() => catena, {
    get: (_t, nome) =>
      nome === 'then'
        ? (_ok: unknown, ko: (e: unknown) => void) => ko(new Error('in questa prova il database vero non serve'))
        : () => catena,
    apply: () => catena,
  });
  return { creaClientAnonimo: () => ({ from: () => catena, rpc: () => catena }) };
});
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/queries/griglia-prodotti', async (importOriginal) => {
  const vero = await importOriginal<typeof import('@/lib/queries/griglia-prodotti')>();
  return {
    ...vero,
    leggiProdottiDellaGriglia: async (_supa: unknown, d: Record<string, unknown>) => {
      lettura.chieste.push(d);
      if (lettura.rompi) throw new Error('database giù');
      return [
        { id: 'p-focaccia', name: 'Focaccia', price: 4.5, seller_id: PANE },
        { id: 'p-pane', name: 'Pane di grano duro', price: 3, seller_id: PANE },
      ];
    },
  };
});

/**
 * La chiave che `ProductGrid` costruisce al primo disegno nella vetrina del negozio, scritta a
 * mano con i valori iniziali di `StoreProductExplorer`: nessuna ricerca, nessuna categoria, prezzo
 * 0-500 (= nessun filtro), voto 0 (= nessun filtro), ordinamento «pertinenza», 96 righe.
 */
const chiaveDelPrimoDisegno = queryKeys.products.grid({
  categoryId: undefined,
  categoryIds: undefined,
  sellerId: PANE,
  search: undefined,
  limit: 96,
  maxPrice: undefined,
  minPrice: undefined,
  onlyOpenStores: undefined,
  onlyPromo: undefined,
  onlyInStock: undefined,
  minRating: undefined,
  soloRecensiti: undefined,
  sort: 'relevance',
  creatiDal: undefined,
});

beforeEach(() => {
  lettura.chieste.length = 0;
  lettura.rompi = false;
  vi.resetModules();
});

describe('t-7cfd9d — la pagina del negozio esce dal server coi prodotti', () => {
  it('lo stato del server contiene la prima pagina della griglia, con la chiave che la griglia cerca', async () => {
    const { precaricaNegozio } = await import('@/lib/queries/precarico');
    const stato = await precaricaNegozio(PANE);

    const voce = stato.queries.find((q) => q.queryHash === hashKey(chiaveDelPrimoDisegno));
    expect(voce, 'nessuna voce con la chiave della griglia del negozio: l\'HTML esce senza prodotti').toBeDefined();
    const dati = voce!.state.data as { pages: Array<Array<{ id: string }>>; pageParams: unknown[] };
    expect(dati.pageParams).toEqual([0]);
    expect(dati.pages[0].map((p) => p.id)).toEqual(['p-focaccia', 'p-pane']);

    // La lettura è quella della griglia al primo disegno: quel negozio, pertinenza, righe 0-95.
    expect(lettura.chieste).toHaveLength(1);
    expect(lettura.chieste[0]).toMatchObject({ sellerId: PANE, sort: 'relevance', tetto: 96, finestra: [0, 95] });
  });

  it('il browser, idratato con lo stato del server, trova i prodotti senza andare in rete', async () => {
    const { precaricaNegozio } = await import('@/lib/queries/precarico');
    const stato = await precaricaNegozio(PANE);
    const browser = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    hydrate(browser, stato);
    const dati = browser.getQueryData(chiaveDelPrimoDisegno) as { pages: Array<Array<{ id: string }>> } | undefined;
    expect(dati?.pages[0]).toHaveLength(2);
  });

  it('se la lettura dei prodotti cade, la pagina non fallisce: la griglia si riempie dal browser', async () => {
    lettura.rompi = true;
    const { precaricaNegozio } = await import('@/lib/queries/precarico');
    const stato = await precaricaNegozio(PANE);
    expect(stato.queries.find((q) => q.queryHash === hashKey(chiaveDelPrimoDisegno))).toBeUndefined();
  });
});
