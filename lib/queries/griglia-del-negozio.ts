import type { SupabaseClient } from '@supabase/supabase-js';
import { queryKeys } from '@/lib/queries/keys';
import { leggiProdottiDellaGriglia, type OrdineGriglia, type PaginaGriglia } from '@/lib/queries/griglia-prodotti';
import { finestraDellaPagina, pagineSuccessiva } from '@/lib/paginazione';

/**
 * 11/12/2026 — I PRODOTTI DELLA PAGINA NEGOZIO USCIVANO DAL SERVER A ZERO.
 *
 * La griglia del negozio (`ProductGrid` dentro `StoreProductExplorer`) legge i prodotti nel
 * browser. Il server precaricava vetrina, «Venduto da» e stelle, ma non i prodotti: l'HTML della
 * pagina di un negozio, letto senza far girare il JavaScript (come lo legge un motore di ricerca
 * al primo passaggio), aveva 0 prodotti. Adesso la prima pagina della griglia si precarica.
 *
 * Perché chiave e lettura stanno QUI e non in due posti: se il precarico scrive la domanda con
 * una chiave anche solo diversa di un campo, il browser non la trova, rilegge, e l'HTML resta
 * vuoto senza che nessuno se ne accorga. `ProductGrid` costruisce la sua chiave con
 * `chiaveDellaGriglia`, il precarico con `primaDomandaGrigliaNegozio`, che la usa a sua volta.
 */

/** Quante righe chiede la griglia per pagina quando nessuno dice altro. */
export const DIMENSIONE_PAGINA_GRIGLIA = 96;

/** I campi che fanno la chiave della griglia. `undefined` resta `undefined`: non entra nell'impronta. */
export type FiltriChiaveGriglia = {
  categoryId?: string;
  categoryIds?: string[];
  sellerId?: string;
  search?: string;
  limit: number;
  maxPrice?: number;
  minPrice?: number;
  onlyOpenStores?: boolean;
  onlyPromo?: boolean;
  onlyInStock?: boolean;
  minRating?: number;
  soloRecensiti?: boolean;
  sort: OrdineGriglia;
  creatiDal?: string;
};

/** La chiave della lettura dei prodotti della griglia: una sola definizione, per browser e server. */
export function chiaveDellaGriglia(f: FiltriChiaveGriglia) {
  return queryKeys.products.grid({
    categoryId: f.categoryId,
    categoryIds: f.categoryIds,
    sellerId: f.sellerId,
    search: f.search,
    limit: f.limit,
    maxPrice: f.maxPrice,
    minPrice: f.minPrice,
    onlyOpenStores: f.onlyOpenStores,
    onlyPromo: f.onlyPromo,
    onlyInStock: f.onlyInStock,
    minRating: f.minRating,
    soloRecensiti: f.soloRecensiti,
    sort: f.sort,
    creatiDal: f.creatiDal,
  });
}

/**
 * La domanda che la griglia di un negozio fa al primo disegno: quel negozio, ordinata per
 * pertinenza, nessun filtro, prima pagina da 96. È la stessa che `ProductGrid` crea con
 * `sellerId` e i valori iniziali di `StoreProductExplorer`.
 */
export function primaDomandaGrigliaNegozio(supa: SupabaseClient, sellerId: string) {
  const righe = DIMENSIONE_PAGINA_GRIGLIA;
  return {
    queryKey: chiaveDellaGriglia({ sellerId, limit: righe, sort: 'relevance' }),
    initialPageParam: 0,
    queryFn: ({ pageParam }: { pageParam: number }): Promise<PaginaGriglia> =>
      leggiProdottiDellaGriglia(supa, {
        sellerId,
        sort: 'relevance',
        tetto: righe,
        finestra: finestraDellaPagina(pageParam, righe),
      }),
    getNextPageParam: (ultima: PaginaGriglia, tutte: PaginaGriglia[]) =>
      pagineSuccessiva(typeof ultima.righeLette === 'number' ? ultima.righeLette : ultima.length, tutte.length, righe),
  };
}
