'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Search, Filter, RotateCcw, Star, X } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { Card } from '@/components/ui/Card';
import ProductGrid, { type SortOption } from './ProductGrid';

type Props = {
  sellerId: string;
  /** Riporta il numero di prodotti visibili (post-filtro) al chiamante. */
  /** R11-012 — `null` = «non so» (vedi ProductGrid). */
  onCount?: (count: number | null) => void;
};

type StoreCategory = { id: string; name: string; slug?: string };

/**
 * Ricerca + filtri (set completo) ristretti ai prodotti di un singolo negozio.
 * Usato nella vetrina del negozio. Riusa <ProductGrid> per il rendering e i
 * filtri lato query (search, categoryId, prezzo, rating, ordinamento).
 */
export default function StoreProductExplorer({ sellerId, onCount }: Props) {
  // 27/8/2026 (R104) — le etichette «Ordina per», «Categoria», «Prezzo» e
  // «Rating minimo» si vedevano ma non erano collegate a nessun campo: per un
  // lettore di schermo quei due menu erano senza nome. Gli id nascono qui.
  const idBase = useId();
  const idOrdina = `${idBase}-ordina`;
  const idCategoria = `${idBase}-categoria`;
  const idRicerca = `${idBase}-ricerca`;

  const [search, setSearch] = useState('');
  // 5/11/2026 — La griglia riceve il termine dopo una breve pausa, come la barra di ricerca:
  // prima partiva una lettura (e una «ricerca» nelle statistiche) a ogni lettera.
  const [termine, setTermine] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setTermine(search.trim()), 250);
    return () => clearTimeout(id);
  }, [search]);
  const [sort, setSort] = useState<SortOption>('relevance');
  const [categoryId, setCategoryId] = useState('');
  const [minPrice, setMinPrice] = useState(0);
  const [maxPrice, setMaxPrice] = useState(500);
  const [minRating, setMinRating] = useState(0);
  const [showFilters, setShowFilters] = useState(false);

  // Categorie effettivamente presenti nei prodotti di questo negozio.
  const { data: categories = [] } = useQuery({
    queryKey: ['store-categories', sellerId],
    queryFn: async (): Promise<StoreCategory[]> => {
      const { data } = await supabase
        .from('products')
        .select('category_id, categories(name, slug)')
        .eq('seller_id', sellerId)
        .eq('status', 'available')
        .not('category_id', 'is', null);
      type Row = { category_id: string | null; categories: { name: string | null; slug: string | null } | null };
      const map = new Map<string, { name: string; slug?: string }>();
      for (const r of (data ?? []) as unknown as Row[]) {
        if (r.category_id && r.categories?.name) map.set(r.category_id, { name: r.categories.name, slug: r.categories.slug ?? undefined });
      }
      return Array.from(map, ([id, v]) => ({ id, name: v.name, slug: v.slug })).sort((a, b) => a.name.localeCompare(b.name));
    },
  });

  // I link verso la vetrina (es. il pulsante «categoria» dei banner) scrivono `?categoria=<slug>`.
  // Il filtro segue l'indirizzo: slug del negozio = quella categoria; slug assente, sconosciuto o
  // parametro tolto = «Tutte». Si applica una volta per valore dell'indirizzo, quindi la scelta fatta
  // a mano vale finché l'indirizzo non cambia di nuovo. Se Next non rimonta e il valore è identico a
  // quello già applicato, il filtro non cambia (lo stesso slug riclicato non si riapplica da solo).
  const categoriaDaUrl = useSearchParams()?.get('categoria') ?? '';
  const giaApplicata = useRef('');
  useEffect(() => {
    if (giaApplicata.current === categoriaDaUrl) return;
    const trovata = categoriaDaUrl ? categories.find((c) => c.slug === categoriaDaUrl) : undefined;
    // Categorie ancora in arrivo: si aspetta, senza segnare l'indirizzo come applicato.
    if (categoriaDaUrl && !trovata && categories.length === 0) return;
    giaApplicata.current = categoriaDaUrl;
    setCategoryId(trovata ? trovata.id : '');
  }, [categoriaDaUrl, categories]);

  const reset = () => {
    setSort('relevance');
    setCategoryId('');
    setMinPrice(0);
    setMaxPrice(500);
    setMinRating(0);
  };

  const activeFilters = [
    categoryId,
    minPrice > 0,
    maxPrice < 500,
    minRating > 0,
    sort !== 'relevance',
  ].filter(Boolean).length;

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" aria-hidden />
          <input
            id={idRicerca}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cerca nei prodotti del negozio…"
            aria-label="Cerca nei prodotti del negozio"
            className="w-full bg-white border border-cream-300 rounded-full pl-10 pr-10 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-700"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Pulisci ricerca"
              className="absolute right-3 top-1/2 -translate-y-1/2 inline-flex text-ink-400 transition-colors hover:text-ink-700"
            >
              <X size={16} aria-hidden />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowFilters((v) => !v)}
          className="inline-flex items-center gap-1.5 bg-white border border-cream-300 hover:border-primary-300 rounded-full px-4 py-2.5 text-sm font-semibold shrink-0"
          aria-expanded={showFilters}
          aria-label={activeFilters > 0 ? `Filtri, ${activeFilters} attivi` : 'Filtri'}
        >
          <Filter size={16} strokeWidth={2.2} aria-hidden />
          <span className="hidden sm:inline">Filtri</span>
          {activeFilters > 0 && (
            <span className="bg-primary-600 text-white text-2xs font-bold rounded-full px-1.5 py-0.5 leading-none">
              {activeFilters}
            </span>
          )}
        </button>
      </div>

      {showFilters && (
        <Card variant="bordered" radius="2xl" padding="md" className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Ordinamento */}
          <div>
            <label htmlFor={idOrdina} className="block text-xs font-semibold text-ink-700 mb-1.5 uppercase tracking-label">Ordina per</label>
            <select
              id={idOrdina}
              value={sort}
              onChange={(e) => setSort(e.target.value as SortOption)}
              className="w-full bg-cream-50 border border-cream-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-700"
            >
              <option value="relevance">Rilevanza</option>
              <option value="newest">Più recenti</option>
              <option value="price_asc">Prezzo crescente</option>
              <option value="price_desc">Prezzo decrescente</option>
              <option value="rating">Più recensiti</option>
            </select>
          </div>

          {/* Categoria (solo quelle del negozio) */}
          {categories.length > 0 && (
            <div>
              <label htmlFor={idCategoria} className="block text-xs font-semibold text-ink-700 mb-1.5 uppercase tracking-label">Categoria</label>
              <select
                id={idCategoria}
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full bg-cream-50 border border-cream-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-700"
              >
                <option value="">Tutte le categorie</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          )}

          {/* Range prezzo */}
          <div>
            <div className="flex justify-between text-sm mb-2">
              <span className="text-xs font-semibold text-ink-700 uppercase tracking-label">Prezzo</span>
              <span className="font-bold text-primary-700 text-xs">{minPrice} € – {maxPrice}{maxPrice >= 500 ? '+' : ''} €</span>
            </div>
            <input
              type="range"
              min={0}
              max={500}
              step={5}
              value={minPrice}
              onChange={(e) => setMinPrice(Math.min(Number(e.target.value), maxPrice - 5))}
              className="w-full accent-primary-600"
              aria-label="Prezzo minimo"
            />
            <input
              type="range"
              min={5}
              max={500}
              step={5}
              value={maxPrice}
              onChange={(e) => setMaxPrice(Math.max(Number(e.target.value), minPrice + 5))}
              className="w-full accent-primary-600"
              aria-label="Prezzo massimo"
            />
          </div>

          {/* Voto minimo */}
          <div>
            <span id={`${idBase}-voto`} className="block text-xs font-semibold text-ink-700 mb-2 uppercase tracking-label flex items-center gap-1">
              <Star size={11} strokeWidth={2.2} aria-hidden />
              Voto minimo
            </span>
            <div className="flex gap-1.5" role="group" aria-labelledby={`${idBase}-voto`}>
              {[0, 3, 4, 4.5].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setMinRating(r)}
                  aria-pressed={minRating === r}
                  className={`flex-1 text-xs font-semibold py-1.5 rounded-lg border transition-colors ${
                    minRating === r
                      ? 'bg-primary-600 text-white border-primary-600'
                      : 'bg-white text-ink-700 border-cream-300 hover:border-primary-300'
                  }`}
                >
                  {r === 0 ? 'Tutti' : `${r}+`}
                </button>
              ))}
            </div>
          </div>

          {activeFilters > 0 && (
            <div className="sm:col-span-2">
              <button onClick={reset} className="text-xs text-ink-500 hover:text-primary-700 inline-flex items-center gap-1">
                <RotateCcw size={12} />
                Azzera filtri
              </button>
            </div>
          )}
        </Card>
      )}

      <ProductGrid
        sellerId={sellerId}
        search={termine || undefined}
        categoryId={categoryId || undefined}
        minPrice={minPrice > 0 ? minPrice : undefined}
        maxPrice={maxPrice < 500 ? maxPrice : undefined}
        minRating={minRating > 0 ? minRating : undefined}
        sort={sort}
        maxColumns={4}
        onCount={onCount}
        // Solo la home del negozio la monta dentro le schede, che le chiedono il numero per «Prodotti · N»
        // (`onCount`, SectionRenderer): lì è l'ultima sezione, sotto la piega, niente foto «urgenti».
        // Una pagina del negozio la monta senza schede e senza `onCount`, e lì può stare in cima: le
        // prime foto restano prioritarie.
        prioritaPrimeFoto={!onCount}
        // Stato vuoto su misura: distingue "nessun risultato per la ricerca" dal
        // generico, e offre un'azione per azzerare ricerca + filtri.
        emptyTitle={termine ? `Nessun risultato per «${termine}»` : undefined}
        emptyDescription={
          termine
            ? 'Prova con un altro termine o azzera la ricerca per vedere tutto il catalogo.'
            : undefined
        }
        onReset={
          search || activeFilters > 0
            ? () => {
                setSearch('');
                setTermine('');
                reset();
              }
            : undefined
        }
      />
    </div>
  );
}
