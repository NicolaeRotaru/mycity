'use client';

import { conLeMadri } from '@/lib/queries/categorie-dei-negozi';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, Store as IconaNegozio } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import StorePreviewCard, { type ProductPreview, type StoreCardData } from '@/components/StorePreviewCard';
import CollectionHeader from '@/components/CollectionHeader';
import { apertoAdesso, romeNow } from '@/lib/store-hours';
import { useOraDiPiacenza } from '@/components/ui/DeliveryCutoff';
import { LoadingState } from '@/components/ui/LoadingState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Card } from '@/components/ui/Card';
import { queryKeys } from '@/lib/queries/keys';
import { leggiInBlocchi, leggiTutteLeRighe } from '@/lib/supabase/blocchi';
import { conRipiegoSchema, senzaColonne, stessaFormaDi, COLONNE_124_VISTA } from '@/lib/db/migrazione-124';
import { togliNegoziDiProva } from '@/lib/negozi-di-prova';

type Store = StoreCardData & {
  store_phone: string | null;
  store_lat: number | null;
  store_lng: number | null;
};

type ProductLite = ProductPreview & { seller_id: string; category_id: string | null };

type Category = { id: string; slug: string; name: string; parent_id: string | null; icon: string | null };

type SortMode = 'rating' | 'name' | 'most-products';

/**
 * Quanti negozi al massimo si portano a casa in una volta: un tetto scritto,
 * invece di quello a sorpresa.
 *
 * 6/9/2026 — qui non c'era nessun limite, e PostgREST ne ha uno suo: mille
 * righe, sempre, anche quando nessuno lo chiede. Superate quelle, dei negozi
 * sparirebbero dall'elenco senza che niente lo dica — e la pagina che mostra i
 * negozi diventerebbe piu' lenta ogni volta che se ne firma uno nuovo. Duecento
 * e' una scelta dichiarata, come su «Vicino a te». Oltre quel numero serve la
 * paginazione vera (`.range()`), che non e' un lavoro da questo lotto.
 */
const TETTO_NEGOZI = 200;

const fetchStoresData = async () => {
  // 22/8/2026 — vedi near/page: senza ripiego, su un database indietro di una
  // migrazione l'elenco dei negozi esce vuoto invece che senza due bandierine.
  // 6/9/2026 — `store_media` (la galleria fotografica) resta: qui si vede
  // davvero, la mostra `StoreMediaCarousel` dentro `StorePreviewCard`. Su
  // «Vicino a te» era stata tolta perche' li' non compariva da nessuna parte.
  const SELECT_STORES =
    'id, store_name, store_phone, store_address, store_lat, store_lng, store_logo, store_hours, store_media, is_approved, stripe_charges_enabled, stripe_payouts_enabled';
  const conBandierine = () =>
    supabase.from('seller_public_profiles').select(SELECT_STORES).order('store_name').limit(TETTO_NEGOZI);
  const { data: storesRaw, error } = await conRipiegoSchema(
    'stores/page:seller_public_profiles',
    conBandierine,
    () =>
      stessaFormaDi<Awaited<ReturnType<typeof conBandierine>>>(
        supabase
          .from('seller_public_profiles')
          .select(senzaColonne(SELECT_STORES, COLONNE_124_VISTA))
          .order('store_name')
          .limit(TETTO_NEGOZI),
      ),
  );
  if (error) throw error;

  // 11/12/2026 — I negozi di prova non compaiono nell'elenco dei negozi (regola in lib/negozi-di-prova.ts).
  const stores = togliNegoziDiProva((storesRaw ?? []) as Store[]);
  const storeIds = stores.map((s) => s.id);
  if (storeIds.length === 0) {
    return { stores: [], productsByStore: {}, reviewsByStore: {}, countByStore: {}, categoriesByStore: {}, categories: [], categorieMancanti: false };
  }

  /**
   * 22/8/2026 — IL RIPIEGO GIRAVA SEMPRE, ANCHE QUANDO NON SERVIVA.
   *
   * Qui si scaricavano fino a seicento prodotti interi — nome, prezzo,
   * immagini — e poi, poche righe più sotto, si chiamava `store_cards`, che
   * dà la stessa cosa fatta meglio. Quando la seconda rispondeva, la prima
   * veniva buttata via: il download c'era stato lo stesso, su ogni visita di
   * ogni persona.
   *
   * Adesso si chiede prima quella buona. Il ripiego resta scritto — serve il
   * giorno in cui la migrazione 122 non è applicata su un ambiente — ma gira
   * solo quando serve davvero.
   */
  const [schedeRes, reviewsRes, categoriesRes, categoriePerNegozioRes] = await Promise.all([
    supabase.rpc('store_cards', { p_per_store: 4, p_limit: 500 }),
    supabase.rpc('store_review_stats', { p_store_ids: storeIds }),
    // 5/11/2026 — Tutte le categorie, non solo le madri: servono le figlie per sapere di chi
    // sono madri (filtro qui sotto). Le opzioni del filtro restano le sole principali.
    // R02-009 (onda 9) — A finestre di mille (`leggiTutteLeRighe`), ordinate anche per id: il
    // servizio dati ne restituisce al massimo mille per domanda, e una madre dopo la millesima per
    // nome spariva dal filtro (e dalle madri dei negozi) senza nessun errore.
    leggiTutteLeRighe<Category>((da, a) =>
      supabase
        .from('categories')
        .select('id, slug, name, parent_id, icon')
        .order('name')
        .order('id')
        .range(da, a),
    ),
    // Le categorie di ogni negozio le dice il database. Prima si deducevano
    // dal mucchio di prodotti scaricati, e siccome quel mucchio era capato a
    // seicento IN TUTTO, i negozi che non pubblicavano da un po' sparivano dal
    // filtro pur avendo il catalogo pieno.
    // R16-011 — Anche queste a finestre di mille, ordinate per negozio: una riga per negozio coi
    // prodotti, e sopra i mille negozi le righe dopo la millesima si perdevano senza errore.
    leggiTutteLeRighe<{ seller_id: string; categorie: string[] | null }>((da, a) =>
      supabase.rpc('categorie_per_negozio').order('seller_id').range(da, a),
    ),
  ]);

  const schede = (schedeRes.data ?? []) as Array<{
    seller_id: string;
    prodotti: ProductLite[];
    totale: number;
  }>;

  // Il ripiego: solo se la funzione non ha risposto.
  const productsRes =
    schede.length > 0
      ? { data: [] as ProductLite[], error: null }
      : await leggiInBlocchi<ProductLite>(storeIds, (blocco) =>
          supabase
            .from('products')
            .select('id, name, price, images, seller_id, category_id')
            .in('seller_id', blocco)
            .eq('status', 'available')
            .order('created_at', { ascending: false })
            .limit(600) as unknown as PromiseLike<{ data: ProductLite[] | null; error: { message?: string } | null }>,
        );

  // #89 — Il conteggio vero, negozio per negozio.
  //
  // Prima si scaricavano al massimo 600 prodotti IN TUTTO, ordinati dal piu'
  // recente, e da quel mucchio si contava quanti ne aveva ciascun negozio.
  // Effetto: i negozi che non avevano pubblicato di recente comparivano in
  // vetrina con «0 prodotti» pur avendone il catalogo pieno. Il negoziante
  // apre la sua pagina, si vede a zero, e pensa che il sito sia rotto — o che
  // sia stato messo da parte.
  //
  // `store_cards` (migrazione 122) prende i primi quattro prodotti DI OGNI
  // negozio piu' il conteggio vero. Se non e' ancora applicata, si continua col
  // giro di prima: meno preciso, ma niente si rompe.
  const contiVeri = new Map<string, number>();
  const prodottiPerNegozio = new Map<string, ProductLite[]>();
  for (const riga of schede) {
    contiVeri.set(riga.seller_id, riga.totale);
    prodottiPerNegozio.set(riga.seller_id, riga.prodotti ?? []);
  }

  const products = (productsRes.data ?? []) as ProductLite[];
  const reviewRows = (reviewsRes.data ?? []) as { store_id: string; avg: number | string; count: number }[];
  const tutteLeCategorie = (categoriesRes.data ?? []) as Category[];
  const categories = tutteLeCategorie.filter((c) => c.parent_id === null);
  const madreDi = new Map(tutteLeCategorie.map((c) => [c.id, c.parent_id] as const));

  const productsByStore: Record<string, ProductLite[]> = {};
  const countByStore: Record<string, number> = {};
  const categoriesByStore: Record<string, Set<string>> = {};
  // Le categorie arrivano dal database, complete: non più dedotte da un
  // campione di prodotti che tagliava fuori chi non pubblicava da un po'.
  for (const riga of (categoriePerNegozioRes.data ?? []) as Array<{
    seller_id: string;
    categorie: string[] | null;
  }>) {
    if (riga.categorie?.length) categoriesByStore[riga.seller_id] = new Set(riga.categorie);
  }
  for (const p of products) {
    (productsByStore[p.seller_id] ??= []).push(p);
    countByStore[p.seller_id] = (countByStore[p.seller_id] ?? 0) + 1;
    if (p.category_id) {
      (categoriesByStore[p.seller_id] ??= new Set()).add(p.category_id);
    }
  }
  // Dove la funzione ha risposto, il suo conteggio vince: e' quello vero.
  for (const [sellerId, totale] of contiVeri) {
    countByStore[sellerId] = totale;
    const prodotti = prodottiPerNegozio.get(sellerId);
    if (prodotti && prodotti.length > 0 && (productsByStore[sellerId]?.length ?? 0) === 0) {
      productsByStore[sellerId] = prodotti;
      for (const p of prodotti) {
        if (p.category_id) (categoriesByStore[sellerId] ??= new Set()).add(p.category_id);
      }
    }
  }

  // Un negozio coi prodotti solo in «Panificio» compare anche col filtro «Alimentari».
  for (const id of Object.keys(categoriesByStore)) {
    categoriesByStore[id] = conLeMadri(categoriesByStore[id], madreDi);
  }

  const reviewsByStore: Record<string, { avg: number; count: number }> = {};
  for (const r of reviewRows) {
    reviewsByStore[r.store_id] = { avg: Number(r.avg), count: Number(r.count) };
  }

  // R12-013 — Se la lettura delle categorie cade, i filtri per settore spariscono: la pagina lo dice.
  const categorieMancanti = Boolean(categoriesRes.error || categoriePerNegozioRes.error);

  return { stores, productsByStore, reviewsByStore, countByStore, categoriesByStore, categories, categorieMancanti };
};

export default function StoresPage() {
  const [search, setSearch] = useState('');
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [sort, setSort] = useState<SortMode>('rating');
  const [categoryId, setCategoryId] = useState<string>('');

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: queryKeys.stores.page,
    queryFn: fetchStoresData,
    staleTime: 30_000,
    gcTime: 10 * 60_000,
  });

  // useMemo per stabilizzare reference: fallback `?? []` / `?? {}` produce
  // un nuovo oggetto ad ogni render senza memo, che fa schizzare le deps
  // dei useMemo dipendenti (lint warning react-hooks/exhaustive-deps).
  const stores = useMemo(() => data?.stores ?? [], [data?.stores]);
  const productsByStore = useMemo(() => data?.productsByStore ?? {}, [data?.productsByStore]);
  const reviewsByStore = useMemo(() => data?.reviewsByStore ?? {}, [data?.reviewsByStore]);
  const countByStore = useMemo(() => data?.countByStore ?? {}, [data?.countByStore]);
  const categoriesByStore = useMemo(() => data?.categoriesByStore ?? {}, [data?.categoriesByStore]);
  const categories = data?.categories ?? [];
  const categorieMancanti = data?.categorieMancanti ?? false;

  // L'ora di Piacenza, che batte al minuto come quella delle schede: con «Aperti ora» acceso l'elenco
  // si rifà quando un negozio chiude (prima restava com'era alla prima resa, con la scheda che
  // diceva «Chiuso ora»). Il battito serve solo a rifare la pagina: vedi `filtered` qui sotto.
  useOraDiPiacenza();

  const ordinati = useMemo(() => {
    let result = stores.filter((s) => {
      if (search && !s.store_name?.toLowerCase().includes(search.toLowerCase())) return false;
      if (categoryId) {
        const cats = categoriesByStore[s.id];
        if (!cats || !cats.has(categoryId)) return false;
      }
      return true;
    });

    if (sort === 'name') {
      result = [...result].sort((a, b) => (a.store_name ?? '').localeCompare(b.store_name ?? ''));
    } else if (sort === 'rating') {
      result = [...result].sort((a, b) => {
        const ra = reviewsByStore[a.id]?.avg ?? 0;
        const rb = reviewsByStore[b.id]?.avg ?? 0;
        if (rb !== ra) return rb - ra;
        return (countByStore[b.id] ?? 0) - (countByStore[a.id] ?? 0);
      });
    } else if (sort === 'most-products') {
      result = [...result].sort((a, b) => (countByStore[b.id] ?? 0) - (countByStore[a.id] ?? 0));
    }
    return result;
  }, [stores, search, sort, categoryId, reviewsByStore, countByStore, categoriesByStore]);

  // R23-010 correzione (14/11/2026) — «Aperti ora» si chiede a ogni resa con l'ora vera, la stessa che
  // legge StorePreviewCard per scrivere «Aperto ora» o «Chiuso ora». Prima il filtro usava l'ora
  // dell'ultimo battito, vecchia fino a 60 secondi: una resa nuova subito dopo la chiusura (una lettera
  // nella ricerca, un ordinamento) teneva in lista il negozio mentre la sua scheda diceva «Chiuso ora».
  // Fuori dal useMemo apposta: una memoria non sa che l'ora è cambiata. Sono poche righe, e il battito
  // al minuto rifà la pagina anche quando nessuno tocca niente.
  // La stessa risposta va anche alla scheda (`apertoOra`): la scheda ha un battito suo, sfasato da quello
  // della pagina, e da sola poteva scrivere «Chiuso ora» per un negozio che il filtro teneva ancora in lista.
  // Un'ora sola per la resa: filtro e scheda leggono lo stesso istante, anche se il minuto scatta in mezzo.
  // R08-002 — Anche i giorni che il negozio ha scritto «chiuso» (`apertoAdesso`): l'8/12 il forno chiuso
  // per la festa non resta fra gli «Aperti ora».
  const oraDellaResa = romeNow();
  const apertiAdesso = new Set(ordinati.filter((s) => apertoAdesso(s.store_hours, oraDellaResa)).map((s) => s.id));
  const filtered = onlyOpen ? ordinati.filter((s) => apertiAdesso.has(s.id)) : ordinati;

  // C'E' UN FILTRO ACCESO? La riga di conteggio dice due cose diverse nei due casi.
  const filtriAccesi = search !== '' || onlyOpen || categoryId !== '';

  // 6/9/2026 — QUI SOTTO IL TITOLO C'ERA SEMPRE IL TOTALE, ANCHE COI FILTRI ACCESI.
  //
  // La riga stampava `stores.length`, cioe' tutti i negozi letti; la griglia invece
  // mostra `filtered`, cioe' quelli rimasti dopo ricerca, settore e «aperti ora».
  // Con un filtro acceso la pagina dichiarava «12 negozi» e a schermo ne restavano tre.
  // Adesso il numero grande e' quello che si vede davvero, e il totale resta scritto
  // accanto: cosi' si capisce anche quanto sta togliendo il filtro.
  const rigaDelConteggio = filtriAccesi
    ? `${filtered.length} ${filtered.length === 1 ? 'negozio' : 'negozi'} su ${stores.length >= TETTO_NEGOZI ? `almeno ${TETTO_NEGOZI}` : stores.length}`
    // 5/11/2026 — Si leggono al massimo TETTO_NEGOZI negozi: arrivati lì il numero non è il
    // totale, e scriverlo come tale sarebbe una bugia che scatta da sola.
    : stores.length >= TETTO_NEGOZI
      ? `Almeno ${TETTO_NEGOZI} negozi locali pronti a consegnarti a casa`
      : `${stores.length} ${stores.length === 1 ? 'negozio locale pronto' : 'negozi locali pronti'} a consegnarti a casa`;

  // IL TITOLO DELLA PAGINA STA SOPRA I TRE STATI, NON DENTRO UNO SOLO.
  //
  // 3/9/2026: finche' questa pagina arrivava al browser senza JavaScript nessuno se n'era
  // accorto, ma mentre i negozi caricano — e se la lettura fallisce — la pagina non aveva
  // NESSUN titolo di primo livello. Per chi naviga con lo screen reader vuol dire arrivare
  // su una pagina che non dice come si chiama; per Google, una pagina senza titolo.
  //
  // 6/9/2026: l'intestazione era scritta a mano, ed era l'unica vetrina senza briciolo di
  // pane — nessuna scala per tornare alla home, mentre «Novita'», «Piu' venduti», «Vicino a
  // te» e le categorie ce l'hanno tutte. Adesso usa lo stesso componente delle altre.
  const titoloDellaPagina = (
    <>
      <CollectionHeader
        icon={IconaNegozio}
        eyebrow="Tutti i negozi"
        title="Negozi di Piacenza"
        blurb="Le botteghe della città, con consegna a casa tua."
        breadcrumb={[{ label: 'Home', href: '/' }, { label: 'Negozi' }]}
      />
      {!isLoading && !isError && <p className="mb-6 text-ink-500">{rigaDelConteggio}</p>}
    </>
  );

  if (isLoading) {
    return (
      <div className="container mx-auto max-w-7xl px-4 py-8 sm:px-6 break-words">
        {titoloDellaPagina}
        <LoadingState />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="container mx-auto max-w-7xl px-4 py-8 sm:px-6 break-words">
        {titoloDellaPagina}
        <ErrorState
          title="Impossibile caricare i negozi"
          onRetry={() => refetch()}
        />
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-7xl px-4 py-8 sm:px-6 break-words">
      {titoloDellaPagina}

      {/* Filtri */}
      <Card radius="xl" padding="sm" className="mb-6 shadow-warm-sm space-y-2">
        <div className="flex gap-2 flex-wrap items-center">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cerca per nome negozio…"
            aria-label="Cerca un negozio per nome"
            className="flex-1 min-w-[160px] border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-700"
          />
          {/* 6/9/2026 — da acceso questo filtro era bianco su olive-500 (#7C8B5A): 3,69 contro
              il 4,5 che serve a un testo (WCAG 2.1 — 1.4.3, livello AA). Con olive-600
              (#5A7C42, il verde «success» del brand) si sale a 4,78. Il pallino accanto resta
              olive-500: e' un elemento grafico, e li' la soglia e' 3. */}
          {/* R12-002 — A 280 px col testo al 200% «Aperti ora» (che non andava a capo) e il menu
              «Più assortiti» erano più larghi della riga e la pagina scorreva di lato: ora il testo del
              bottone va a capo e il menu non supera mai la riga. */}
          <button
            onClick={() => setOnlyOpen((v) => !v)}
            aria-pressed={onlyOpen}
            className={`inline-flex items-center gap-1.5 max-w-full px-3 py-2 rounded-lg text-sm font-semibold transition-all ${
              onlyOpen ? 'bg-olive-600 text-white' : 'bg-cream-100 text-ink-700 hover:bg-cream-200'
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${onlyOpen ? 'bg-white' : 'bg-olive-500'}`} aria-hidden />
            Aperti ora
          </button>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortMode)}
            aria-label="Ordina i negozi"
            className="max-w-full border rounded-lg px-3 py-2 text-sm bg-white font-semibold"
          >
            <option value="rating">Più amati</option>
            <option value="most-products">Più assortiti</option>
            <option value="name">A-Z</option>
          </select>
        </div>
        {categorieMancanti && (
          <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
            Non siamo riusciti a leggere i settori dei negozi: i filtri per settore possono mancare.
          </p>
        )}
        {categories.length > 0 && (
          <div className="flex gap-1.5 flex-wrap">
            <button
              onClick={() => setCategoryId('')}
              aria-pressed={categoryId === ''}
              className={`px-2.5 py-1 rounded-full text-xs font-semibold transition-colors ${
                categoryId === '' ? 'bg-primary-700 text-white' : 'bg-cream-100 text-ink-700 hover:bg-cream-200'
              }`}
            >
              Tutti i settori
            </button>
            {categories.map((c) => (
              <button
                key={c.id}
                onClick={() => setCategoryId(c.id === categoryId ? '' : c.id)}
                aria-pressed={c.id === categoryId}
                className={`px-2.5 py-1 rounded-full text-xs font-semibold transition-colors ${
                  c.id === categoryId ? 'bg-primary-700 text-white' : 'bg-cream-100 text-ink-700 hover:bg-cream-200'
                }`}
              >
                {c.icon} {c.name}
              </button>
            ))}
          </div>
        )}
      </Card>

      {filtered.length === 0 ? (
        <div className="text-center py-16 text-ink-500 bg-white border rounded-xl">
          <Search size={48} strokeWidth={1.5} className="mx-auto mb-3 text-ink-300" aria-hidden />
          <p className="font-semibold">Nessun negozio trovato con questi filtri.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filtered.map((s) => (
            <StorePreviewCard
              key={s.id}
              store={s}
              posto="scheda-in-elenco"
              products={productsByStore[s.id] ?? []}
              reviews={reviewsByStore[s.id]}
              apertoOra={apertiAdesso.has(s.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
