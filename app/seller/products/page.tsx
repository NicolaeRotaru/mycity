'use client';

import { useServizi } from '@/components/hooks/useServizi';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { Copy, EyeOff, Sparkles, Download, Plus, Pencil, SlidersHorizontal, X, Check, Package } from 'lucide-react';
import { useInfiniteQuery, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase/client';
import { toast } from 'sonner';
import { formatPrice } from '@/lib/format';
import { sizedImage } from '@/lib/image-url';
import caricatoreFotoRemote from '@/lib/image-loader';
import { FOTO_MANCANTE } from '@/lib/foto-mancante';
import { confirmDialog } from '@/components/ConfirmDialog';
import { LoadingState } from '@/components/ui/LoadingState';
import { ErrorState } from '@/components/ui/ErrorState';
import { vistaDaQuery } from '@/lib/vista-query';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import EmptyState from '@/components/EmptyState';
import SellerPageTitle from '@/components/seller/SellerPageTitle';
import { friendlyError } from '@/lib/errors';
import { queryKeys } from '@/lib/queries/keys';
import { AI_NEGOZI_ACCESA, CARICAMENTO_DA_FILE_ACCESO } from '@/lib/funzioni-al-lancio';
import { nascondiProdottoTracciato, salvaProdottoDalBrowser } from '@/lib/products/salva-dal-browser';
import { leggiPrezzo } from '@/app/seller/products/import/csv';
import { finestraDellaPagina, pagineSuccessiva, unisciPagine, RIGHE_PER_PAGINA } from '@/lib/paginazione';

type SellerProductRow = {
  id: string;
  name: string;
  price: number | string;
  status: 'available' | 'sold' | string;
  images: string[] | null;
  stock: number | null;
  /** Con le taglie la scorta è la somma delle varianti: in blocco non si cambia. */
  has_variants?: boolean | null;
  categories: { name: string | null } | null;
};

/** Tab di filtro sugli stati realmente usati dal catalogo. */
/**
 * Il motivo che la porta di scrittura da' quando la scorta in banca dati non e'
 * piu' quella vista (`ScortaCambiata` di lib/products/salvataggio-tracciato, e la
 * stessa frase per le varianti): arriva qui come testo, dalla rotta.
 */
const SCORTA_CAMBIATA = /cambiata mentre modificavi/;

const TABS: { key: string; label: string; match: (s: string) => boolean }[] = [
  { key: 'all',       label: 'Tutti',      match: () => true },
  { key: 'available', label: 'In vendita', match: (s) => s === 'available' },
  { key: 'sold',      label: 'Esauriti',   match: (s) => s === 'sold' },
  { key: 'draft',     label: 'Bozze',      match: (s) => s === 'draft' },
];

/**
 * 361 — La ricerca in cima al pannello porta qui con ?q=…: la pagina la legge e
 * filtra per nome. In un pezzo a parte dentro <Suspense>, come vuole Next per
 * useSearchParams in una pagina del browser.
 */
function LeggiLaRicerca({ onRicerca }: { onRicerca: (q: string) => void }) {
  const parametri = useSearchParams();
  const q = parametri?.get('q')?.trim() ?? '';
  useEffect(() => { onRicerca(q); }, [q, onRicerca]);
  return null;
}

/** Un testo per `ilike`: % e _ valgono come lettere, non come jolly. */
function perIlike(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export default function SellerProductsPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState('all');
  const [ricerca, setRicerca] = useState('');

  /**
   * 27/8/2026 (R070) — QUESTO ELENCO SI FERMAVA AI PRIMI MILLE ARTICOLI.
   *
   * Non c'era nessun limite, e PostgREST ne manda al massimo mille quando
   * nessuno chiede niente: un alimentari o una ferramenta vedeva i primi mille
   * e non lo sapeva. Adesso si legge una finestra per volta, e chi vuole gli
   * altri li chiede — senza riscaricare quelli che ha già.
   *
   * Il secondo criterio d'ordine (l'identificativo) non è un vezzo: con il solo
   * `created_at` una riga inserita mentre si sfoglia fa saltare o ripetere
   * prodotti fra una pagina e l'altra.
   */
  const queryProducts = useInfiniteQuery({
    queryKey: [...queryKeys.seller.products, 'elenco', ricerca],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Non autenticato');
      const [da, a] = finestraDellaPagina(pageParam as number);
      let domanda = supabase
        .from('products')
        .select('id, name, price, status, images, stock, has_variants, categories(name)', { count: 'exact' })
        .eq('seller_id', user.id);
      if (ricerca) domanda = domanda.ilike('name', perIlike(ricerca));
      const { data, error, count } = await domanda
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(da, a);
      if (error) throw error;
      return { righe: (data ?? []) as unknown as SellerProductRow[], totale: count ?? null };
    },
    getNextPageParam: (ultima, tutte) => pagineSuccessiva(ultima.righe.length, tutte.length),
  });
  const products = unisciPagine((queryProducts.data?.pages ?? []).map((pagina) => pagina.righe));
  // 27/11/2026 — Quali sono servizi (migrazione 999g): al posto della scorta si legge «Servizio».
  const servizi = useServizi(products.map((p) => p.id));
  // Quanti ne ha davvero a catalogo: lo dice il database, non quanti ne ho letti.
  const totaleProdotti = queryProducts.data?.pages[0]?.totale ?? products.length;

  // "Venduti" reale: la somma dei pezzi consegnati, per prodotto. La fa il
  // database (`venduti_per_prodotto`, migrazione 141) sui soli prodotti che sono
  // a schermo, e torna una riga per prodotto invece di decine di migliaia.
  const idsInPagina = products.map((p) => p.id);
  const queryVenduti = useQuery({
    queryKey: [...queryKeys.seller.products, 'venduti', idsInPagina.length],
    enabled: idsInPagina.length > 0,
    queryFn: async (): Promise<Record<string, number>> => {
      // 27/8/2026 (R070) — La somma si faceva nel browser, scaricando OGNI riga
      // d'ordine consegnata del negozio, da sempre e senza limite. Oltre le
      // mille righe la colonna «Venduti» cominciava a mostrare numeri più bassi
      // del vero: il negoziante credeva di vendere meno di quanto vendeva e
      // decideva su un numero falso. Adesso somma il database, sui soli prodotti
      // che sono a schermo.
      const { data, error } = await supabase.rpc('venduti_per_prodotto', { p_products: idsInPagina });
      if (error) throw error;
      const map: Record<string, number> = {};
      for (const r of (data ?? []) as { product_id: string; venduti: number | string }[]) {
        map[r.product_id] = Number(r.venduti);
      }
      return map;
    },
  });
  // Il ripiego resta, ma NON decide più da solo cosa si vede. Se questa lettura fallisce, ogni
  // prodotto mostrerebbe «—», che a occhio si legge «mai venduto»: la stessa bugia della pagina
  // Guadagni, su una colonna invece che su una torre di numeri. Quindi si tiene anche il fatto che
  // il conto non lo sappiamo, e la colonna lo dice.
  const soldByProduct = queryVenduti.data ?? {};
  const vendutiIgnoti = queryVenduti.isError;

  /**
   * 27/8/2026 (R029) — QUI SI NASCONDE, NON SI CANCELLA.
   *
   * Prima questo pulsante cancellava davvero la riga del catalogo. Con il
   * prodotto se ne andavano anche le recensioni (agganciate con ON DELETE
   * CASCADE: chi prendeva una stella cancellava e ripubblicava pulito) e il
   * nome di quello che il cliente aveva comprato spariva dal suo storico.
   * Adesso il prodotto va in bozza: fuori dalla vetrina, dentro la storia.
   */
  const nascondi = useMutation({
    mutationFn: async (id: string) => {
      // Dalla porta che scrive il registro (PATCH /api/seller/products/:id).
      await nascondiProdottoTracciato(id, 'venditore-elenco');
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.seller.products });
      toast.success('Prodotto nascosto: lo trovi fra le bozze');
    },
    onError: (err: unknown) => toast.error(friendlyError(err)),
  });

  /**
   * 8/9/2026 — ANCHE DA QUI SI PASSA DALLA PORTA CHE REGISTRA.
   *
   * Segnare un prodotto esaurito e' una modifica come le altre: prima scriveva
   * diritto sul catalogo e non ne restava traccia. Stessa porta del modulo del
   * prodotto, stesso registro.
   */
  const toggleStatus = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const newStatus = status === 'available' ? 'sold' : 'available';
      await salvaProdottoDalBrowser({
        prodottoId: id,
        payload: { status: newStatus },
        origine: 'venditore-elenco',
      });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.seller.products }),
    onError: (err: unknown) => toast.error(friendlyError(err)),
  });

  // Modifica in blocco: prezzo + stock direttamente nella lista, salvati in un colpo.
  const bulkSave = useMutation({
    mutationFn: async (edits: Record<string, { price?: string; stock?: string; stockVisto?: number }>) => {
      const ids = Object.keys(edits);
      // Prima di scrivere qualunque cosa: un prezzo illeggibile («2,50 €» si
      // legge, «abc» no) o non maggiore di zero ferma tutto, con il nome del
      // prodotto. Prima «0» metteva in vendita a zero euro, e «1.234,50» veniva
      // saltato ma contato fra gli «aggiornati».
      const prezziSbagliati = ids.filter((id) => {
        const grezzo = edits[id].price;
        if (grezzo == null || grezzo === '') return false;
        const n = leggiPrezzo(grezzo);
        return !Number.isFinite(n) || n <= 0;
      });
      if (prezziSbagliati.length > 0) {
        const nomi = prezziSbagliati.map((id) => products.find((x) => x.id === id)?.name ?? id);
        throw new Error(`Prezzo non valido per ${nomi.map((n) => `«${n}»`).join(', ')}: scrivi un numero maggiore di zero, per esempio 4,50.`);
      }
      /**
       * 12/11/2026 (R03-019) — UN PREZZO CHE CROLLA SI CONFERMA.
       * Sotto il 30% di quello di prima quasi sempre è un errore di battitura (un punto o uno
       * zero di troppo): si chiede prima di scrivere, col nome del prodotto e le due cifre.
       */
      const crolli = ids.flatMap((id) => {
        const grezzo = edits[id].price;
        const prima = Number(products.find((x) => x.id === id)?.price ?? 0);
        if (grezzo == null || grezzo === '' || !(prima > 0)) return [];
        const adesso = leggiPrezzo(grezzo);
        return adesso < prima * 0.3 ? [`«${products.find((x) => x.id === id)?.name ?? id}» da ${formatPrice(prima)} a ${formatPrice(adesso)}`] : [];
      });
      if (crolli.length > 0) {
        const ok = await confirmDialog({
          title: 'Prezzo molto più basso: confermi?',
          message: `${crolli.join('; ')}. Se volevi scrivere un prezzo sopra i mille euro, scrivilo senza punti (per esempio 1500).`,
          confirmLabel: 'Sì, salva questi prezzi',
          danger: true,
        });
        if (!ok) throw new Error('Nessun prezzo salvato: controlla le cifre e salva di nuovo.');
      }
      let salvati = 0;
      for (const id of ids) {
        const e = edits[id];
        const patch: Record<string, number> = {};
        if (e.price != null && e.price !== '') {
          const n = leggiPrezzo(e.price);
          if (Number.isFinite(n) && n > 0) patch.price = n;
        }
        if (e.stock != null && e.stock !== '') {
          const n = Number(e.stock);
          if (Number.isFinite(n)) patch.stock = n;
          // 31/10/2026 — la scorta che aveva davanti quando l'ha cambiata: se nel
          // frattempo e' arrivato un ordine la porta non scrive e lo dice
          // (la chiave e' `SCORTA_VISTA` di lib/products/salvataggio-tracciato).
          if (Number.isFinite(n) && typeof e.stockVisto === 'number') patch.stock_visto = e.stockVisto;
        }
        if (Object.keys(patch).length === 0) continue;
        // 8/9/2026 — QUI SI CAMBIA UN PREZZO: DEVE RESTARE SCRITTO.
        //
        // Era la seconda porta senza registro, e la piu' pericolosa delle due:
        // prezzo e scorta di venti prodotti cambiati in un colpo, e nessun modo
        // di sapere dopo cosa c'era prima. La banda del 30% qui non c'entra —
        // il numero lo batte il negoziante — ma la traccia si', per lo stesso
        // motivo per cui serve sul modulo del prodotto.
        try {
          await salvaProdottoDalBrowser({
            prodottoId: id,
            payload: patch,
            origine: 'venditore-elenco-blocco',
          });
          salvati += 1;
        } catch (err) {
          // 31/10/2026 — DOPO UN CONFLITTO LA LISTA NON RESTA SUI NUMERI VECCHI.
          // Quelli gia' salvati escono dalle modifiche (non si rimandano), e la
          // scorta che nel frattempo e' cambiata si toglie: il campo torna al
          // numero vero della banca dati (onError rilegge la lista) e il
          // negoziante lo riscrive guardando quello.
          const giaSalvati = ids.slice(0, ids.indexOf(id));
          const scortaMossa = 'stock_visto' in patch && err instanceof Error && SCORTA_CAMBIATA.test(err.message);
          setEdits((attuali) => {
            const resto = { ...attuali };
            for (const s of giaSalvati) delete resto[s];
            if (scortaMossa && resto[id]) {
              const senzaScorta = { ...resto[id] };
              delete senzaScorta.stock;
              delete senzaScorta.stockVisto;
              if (senzaScorta.price != null && senzaScorta.price !== '') resto[id] = senzaScorta;
              else delete resto[id];
            }
            return resto;
          });
          throw err;
        }
      }
      return salvati;
    },
    onSuccess: (n) => {
      qc.invalidateQueries({ queryKey: queryKeys.seller.products });
      toast.success(`${n} ${n === 1 ? 'prodotto aggiornato' : 'prodotti aggiornati'}`);
      setBulk(false);
      setEdits({});
    },
    onError: (err: unknown) => {
      qc.invalidateQueries({ queryKey: queryKeys.seller.products });
      toast.error(friendlyError(err));
    },
  });

  const askDelete = async (p: SellerProductRow) => {
    const ok = await confirmDialog({
      title: 'Nascondere il prodotto?',
      message: `"${p.name}" sparisce dalla vetrina e va fra le bozze. Resta negli ordini già fatti, con le sue recensioni: puoi rimetterlo in vendita quando vuoi.`,
      confirmLabel: 'Sì, nascondi',
      danger: true,
      icon: EyeOff,
    });
    if (ok) nascondi.mutate(p.id);
  };

  // Stato "modifica in blocco".
  const [bulk, setBulk] = useState(false);
  const [edits, setEdits] = useState<Record<string, { price?: string; stock?: string; stockVisto?: number }>>({});
  const editCount = Object.keys(edits).filter((id) => {
    const e = edits[id];
    return (e.price != null && e.price !== '') || (e.stock != null && e.stock !== '');
  }).length;
  const setField = (id: string, k: 'price' | 'stock', v: string, vista?: number | null) =>
    setEdits((e) => ({
      ...e,
      [id]: {
        ...(e[id] ?? {}),
        [k]: v,
        // Il numero a video al primo tasto, non quello di dopo un ricaricamento.
        ...(k === 'stock' && e[id]?.stockVisto === undefined && typeof vista === 'number' ? { stockVisto: vista } : {}),
      },
    }));
  const valOf = (p: SellerProductRow, k: 'price' | 'stock'): string => {
    const e = edits[p.id];
    if (e && e[k] != null) return e[k] as string;
    return k === 'price' ? String(p.price).replace('.', ',') : String(p.stock ?? 0);
  };
  const cancelBulk = () => { setBulk(false); setEdits({}); };

  const list = useMemo(() => {
    const matcher = TABS.find((t) => t.key === tab) ?? TABS[0];
    return products.filter((p) => matcher.match(p.status));
  }, [products, tab]);

  const vistaqueryProducts = vistaDaQuery(queryProducts, { quanti: products.length });
  if (vistaqueryProducts.mostraScheletro) return <LoadingState />;
  if (vistaqueryProducts.mostraErrore) {
    return (
      <ErrorState
        title="Non sono riuscito a leggere il tuo catalogo"
        description="La lettura non è riuscita, quindi non so cosa hai in catalogo. Non vuol dire che sia vuoto: riprova fra un momento."
        onRetry={() => queryProducts.refetch()}
      />
    );
  }

  return (
    <div className={bulk ? 'pb-24' : undefined}>
      <Suspense fallback={null}><LeggiLaRicerca onRicerca={setRicerca} /></Suspense>
      {ricerca && (
        <p className="mb-3 text-sm text-ink-600">
          Prodotti che contengono «{ricerca}» ·{' '}
          <Link href="/seller/products" className="font-semibold text-primary-700 underline">mostra tutti</Link>
        </p>
      )}
      <SellerPageTitle
        eyebrow="Catalogo"
        title="Prodotti"
        sub={`${totaleProdotti} ${totaleProdotti === 1 ? 'prodotto' : 'prodotti'} a catalogo`}
        action={
          <>
            {bulk ? (
              <Button variant="ghost" size="sm" icon={X} onClick={cancelBulk}>Annulla</Button>
            ) : (
              <Button variant="secondary" size="sm" icon={SlidersHorizontal} onClick={() => setBulk(true)}>
                Modifica in blocco
              </Button>
            )}
            {AI_NEGOZI_ACCESA && (
            <Button href="/seller/products/ai-batch" variant="secondary" size="sm">
              <Sparkles size={14} aria-hidden /> AI sul catalogo
            </Button>
            )}
            {CARICAMENTO_DA_FILE_ACCESO && (
            <Button href="/seller/products/import" variant="secondary" size="sm">
              <Download size={14} aria-hidden /> Importa CSV
            </Button>
            )}
            <Button href="/seller/products/new" size="sm" icon={Plus}>Nuovo prodotto</Button>
          </>
        }
      />

      {bulk && (
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-primary-200 bg-primary-50 px-4 py-2.5 text-sm text-primary-800">
          <SlidersHorizontal size={15} className="shrink-0 text-primary-700" aria-hidden />
          Modifica prezzo e scorte direttamente nella lista, poi salva tutto in una volta.
        </div>
      )}

      {/* Tab di stato */}
      <div className="mb-4 flex flex-wrap gap-1.5">
        {TABS.map((t) => {
          const on = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              aria-pressed={on}
              className={`rounded-full px-3.5 py-2 text-sm font-semibold transition-colors ${
                on
                  ? 'bg-primary-700 text-white'
                  : 'bg-white text-ink-600 ring-1 ring-inset ring-cream-300 hover:bg-cream-50'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {products.length === 0 ? (
        <Card variant="bordered" padding="none">
          <EmptyState
            icon={Package}
            title="Nessun prodotto a catalogo"
            description="Pubblica il tuo primo prodotto: bastano una foto e un prezzo."
            ctaLabel="Nuovo prodotto"
            ctaHref="/seller/products/new"
            secondaryLabel={CARICAMENTO_DA_FILE_ACCESO ? 'Importa CSV' : undefined}
            secondaryHref={CARICAMENTO_DA_FILE_ACCESO ? '/seller/products/import' : undefined}
          />
        </Card>
      ) : list.length === 0 ? (
        <Card variant="bordered" padding="none">
          <EmptyState icon={Package} title="Nessun prodotto in questa vista" description="Cambia filtro per vedere gli altri prodotti." variant="compact" />
        </Card>
      ) : (
        <Card variant="bordered" padding="none">
          {/* DESKTOP: tabella con azioni-icona */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-cream-300 bg-cream-50">
                  {(['Prodotto', 'Prezzo', 'Stock', 'Venduti da sempre', 'Stato', ''] as const).map((h, i) => (
                    <th
                      key={h || i}
                      className={`px-4 py-3 text-xs font-bold uppercase tracking-label text-ink-500 ${
                        i > 0 && i < 5 ? 'text-right' : 'text-left'
                      }`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.id} className="border-b border-cream-200 last:border-0 hover:bg-cream-50">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-md bg-cream-100">
                          <Image
                            src={sizedImage(p.images?.[0] ?? FOTO_MANCANTE, 'thumb')}
                            alt={p.name}
                            fill
                            sizes="44px"
                            loader={caricatoreFotoRemote}
                            className="object-cover"
                          />
                        </div>
                        <div className="min-w-0">
                          <Link href={`/product/${p.id}`} className="block truncate font-semibold text-ink-900 hover:text-primary-700">
                            {p.name}
                          </Link>
                          <p className="truncate text-xs text-ink-400">{p.categories?.name ?? '—'}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {bulk ? (
                        <input
                          value={valOf(p, 'price')}
                          onChange={(e) => setField(p.id, 'price', e.target.value)}
                          inputMode="decimal"
                          aria-label={`Prezzo di ${p.name}`}
                          className="w-20 rounded-md border border-cream-300 px-2 py-1.5 text-right text-sm font-semibold text-ink-900 outline-none focus-visible:border-primary-400 focus-visible:ring-2 focus-visible:ring-primary-700"
                        />
                      ) : (
                        <span className="font-bold text-ink-900">{formatPrice(Number(p.price))}</span>
                      )}
                    </td>
                    <td className={`px-4 py-3 text-right font-semibold ${
                      servizi.has(p.id) ? 'text-ink-700' : (p.stock ?? 0) === 0 ? 'text-secondary-600' : (p.stock ?? 0) <= 3 ? 'text-accent-700' : 'text-ink-700'
                    }`}>
                      {servizi.has(p.id) ? (
                        'Servizio'
                      ) : bulk && p.has_variants ? (
                        <Link href={`/seller/products/${p.id}/edit`} className="text-xs font-semibold text-primary-700 underline">Taglie: dalla scheda</Link>
                      ) : bulk ? (
                        <input
                          value={valOf(p, 'stock')}
                          onChange={(e) => setField(p.id, 'stock', e.target.value.replace(/[^0-9]/g, ''), p.stock)}
                          inputMode="numeric"
                          aria-label={`Stock di ${p.name}`}
                          className="w-20 rounded-md border border-cream-300 px-2 py-1.5 text-right text-sm font-semibold text-ink-900 outline-none focus-visible:border-primary-400 focus-visible:ring-2 focus-visible:ring-primary-700"
                        />
                      ) : (
                        p.stock ?? 0
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-ink-700">
                      {soldByProduct[p.id] ? (
                        soldByProduct[p.id]
                      ) : vendutiIgnoti ? (
                        <span className="font-normal text-ink-400" title="Non sono riuscito a leggere i venduti">?</span>
                      ) : (
                        <span className="font-normal text-ink-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right"><StatusBadge status={p.status} /></td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Link
                          href={`/seller/products/${p.id}/edit`}
                          aria-label={`Modifica ${p.name}`}
                          title="Modifica"
                          className="inline-flex items-center justify-center rounded-md p-1.5 text-ink-500 hover:bg-cream-100 hover:text-primary-700"
                        >
                          <Pencil size={16} aria-hidden />
                        </Link>
                        <Link
                          href={`/seller/products/new?from=${p.id}`}
                          aria-label={`Duplica ${p.name}`}
                          title="Duplica"
                          className="inline-flex items-center justify-center rounded-md p-1.5 text-ink-500 hover:bg-cream-100 hover:text-ink-800"
                        >
                          <Copy size={16} aria-hidden />
                        </Link>
                        <button
                          type="button"
                          onClick={() => toggleStatus.mutate({ id: p.id, status: p.status })}
                          className="rounded-md px-2 py-1.5 text-xs font-semibold text-ink-600 hover:bg-cream-100 hover:text-ink-900"
                        >
                          {p.status === 'available' ? 'Disattiva' : 'Attiva'}
                        </button>
                        <button
                          type="button"
                          onClick={() => askDelete(p)}
                          aria-label={`Nascondi ${p.name}`}
                          title="Nascondi"
                          className="inline-flex items-center justify-center rounded-md p-1.5 text-secondary-600 hover:bg-secondary-50"
                        >
                          <EyeOff size={16} aria-hidden />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* MOBILE: lista a card — azioni sempre visibili, niente scroll orizzontale */}
          <div className="divide-y divide-cream-200 md:hidden">
            {list.map((p) => (
              <div key={p.id} className="p-3.5">
                <div className="flex gap-3">
                  <Link href={`/product/${p.id}`} className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-cream-100">
                    <Image
                      src={sizedImage(p.images?.[0] ?? FOTO_MANCANTE, 'thumb')}
                      alt={p.name}
                      fill
                      sizes="64px"
                      loader={caricatoreFotoRemote}
                      className="object-cover"
                    />
                  </Link>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <Link href={`/product/${p.id}`} className="line-clamp-2 font-semibold text-ink-900 hover:text-primary-700">
                        {p.name}
                      </Link>
                      <StatusBadge status={p.status} />
                    </div>
                    <p className="mt-0.5 text-xs text-ink-400">{p.categories?.name ?? '—'}</p>
                    {bulk ? (
                      <div className="mt-2 flex flex-wrap items-center gap-3">
                        <label className="flex items-center gap-1.5 text-xs text-ink-500">
                          €
                          <input
                            value={valOf(p, 'price')}
                            onChange={(e) => setField(p.id, 'price', e.target.value)}
                            inputMode="decimal"
                            aria-label={`Prezzo di ${p.name}`}
                            className="w-20 rounded-md border border-cream-300 px-2 py-1 text-right text-sm font-semibold text-ink-900 outline-none focus-visible:border-primary-400 focus-visible:ring-2 focus-visible:ring-primary-700"
                          />
                        </label>
                        {servizi.has(p.id) ? (
                          <span className="text-xs font-semibold text-ink-600">Servizio</span>
                        ) : p.has_variants ? (
                          <Link href={`/seller/products/${p.id}/edit`} className="text-xs font-semibold text-primary-700 underline">Scorta delle taglie: dalla scheda</Link>
                        ) : (
                        <label className="flex items-center gap-1.5 text-xs text-ink-500">
                          Stock
                          <input
                            value={valOf(p, 'stock')}
                            onChange={(e) => setField(p.id, 'stock', e.target.value.replace(/[^0-9]/g, ''), p.stock)}
                            inputMode="numeric"
                            aria-label={`Stock di ${p.name}`}
                            className="w-16 rounded-md border border-cream-300 px-2 py-1 text-right text-sm font-semibold text-ink-900 outline-none focus-visible:border-primary-400 focus-visible:ring-2 focus-visible:ring-primary-700"
                          />
                        </label>
                        )}
                      </div>
                    ) : (
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <span className="font-bold text-ink-900">{formatPrice(Number(p.price))}</span>
                        <span className="text-xs text-ink-500">· {servizi.has(p.id) ? 'Servizio' : `${p.stock ?? 0} pz`}</span>
                        {vendutiIgnoti ? (
                          <span className="text-xs text-ink-400">· venduti non letti</span>
                        ) : soldByProduct[p.id] ? (
                          <span className="text-xs text-ink-500">· {soldByProduct[p.id]} venduti da sempre</span>
                        ) : null}
                      </div>
                    )}
                  </div>
                </div>
                {!bulk && (
                  <div className="mt-3 flex items-center gap-2 border-t border-cream-100 pt-3">
                    <Link
                      href={`/seller/products/${p.id}/edit`}
                      className="flex-1 rounded-lg bg-primary-50 py-2 text-center text-sm font-semibold text-primary-700"
                    >
                      Modifica
                    </Link>
                    <button
                      type="button"
                      onClick={() => toggleStatus.mutate({ id: p.id, status: p.status })}
                      className="flex-1 rounded-lg bg-cream-100 py-2 text-center text-sm font-semibold text-ink-700"
                    >
                      {p.status === 'available' ? 'Disattiva' : 'Attiva'}
                    </button>
                    <Link
                      href={`/seller/products/new?from=${p.id}`}
                      aria-label="Duplica"
                      className="rounded-lg bg-cream-100 px-3 py-2 text-ink-700"
                    >
                      <Copy size={16} aria-hidden />
                    </Link>
                    <button
                      type="button"
                      onClick={() => askDelete(p)}
                      aria-label="Nascondi"
                      className="rounded-lg bg-secondary-50 px-3 py-2 text-secondary-600"
                    >
                      <EyeOff size={16} aria-hidden />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/*
            6/9/2026 — DUE PAROLE «VENDUTI», TRE SIGNIFICATI, A UN CLIC DI
            DISTANZA.

            Il cruscotto ha imparato a dire la sua finestra («Ultimi 30
            giorni»); questa colonna no, e nel frattempo conta un'altra cosa
            ancora. Le differenze sono tre insieme: la finestra (trenta giorni
            contro sempre), l'unita' (li' quante volte un prodotto e' stato
            ordinato, qui quanti pezzi sono stati consegnati) e lo stato (li'
            pagato e non annullato, qui consegnato). Il negoziante che somma
            questa colonna ottiene un numero piu' grande di quello scritto in
            cima al cruscotto, e nessuna delle due schermate gli dice perche'.

            Il numero non si tocca: farlo coincidere vorrebbe dire cambiare
            `venduti_per_prodotto` (migrazione 141), ed e' una migrazione — cioe'
            una firma, non un ritocco. Quello che si puo' fare senza toccare i
            conti e' smettere di chiamare «venduti» due grandezze diverse senza
            dirlo.
          */}
          <p className="border-t border-cream-200 px-4 py-3 text-xs leading-relaxed text-ink-500">
            «Venduti» sono i pezzi che hai già consegnato, da quando hai aperto il negozio.
            Nel cruscotto il riquadro «Articoli venduti» conta un&apos;altra cosa: quante volte un
            tuo prodotto è stato ordinato negli ultimi 30 giorni. Per questo i due numeri non
            coincidono.
          </p>
        </Card>
      )}

      {/* Ogni pressione chiede la sua finestra: non riscarica quello che c'e' gia'. */}
      {queryProducts.hasNextPage && (
        <div className="pt-3 text-center">
          <button
            type="button"
            onClick={() => queryProducts.fetchNextPage()}
            disabled={queryProducts.isFetchingNextPage}
            className="rounded-lg border border-cream-300 bg-white px-4 py-2 text-sm font-semibold text-ink-700 hover:border-primary-300 hover:text-primary-700 disabled:opacity-50"
          >
            {queryProducts.isFetchingNextPage
              ? 'Carico…'
              : `Carica altri ${RIGHE_PER_PAGINA} prodotti`}
          </button>
          <p className="mt-1 text-xs text-ink-400">
            Ne vedi {products.length} di {totaleProdotti}
          </p>
        </div>
      )}

      {/*
        Barra azioni "modifica in blocco".

        3/9/2026 — IL PULSANTE «COPILOT» STAVA SOPRA «SALVA MODIFICHE».

        Il pulsante tondo del Copilot vive nel guscio del venditore
        (components/seller/SellerShell.tsx), incollato a 24 pixel dal fondo e
        24 dal bordo destro, su un livello piu' alto di questa barra: sul
        telefono copriva un quarto di «Salva modifiche», sul computer piu'
        della meta'. Il tocco apriva il Copilot — che e' un collegamento a
        un'altra pagina — e le modifiche in blocco non salvate sparivano: dodici
        prezzi aggiornati il lunedi' mattina, buttati, senza capire perche'.

        Qui la barra tiene le mani fuori dall'angolo che il guscio si e' preso:
        a destra resta libera la fascia dove il Copilot galleggia (la sua misura
        piu' il respiro). Non e' la cura definitiva — quella e' il guscio che
        alza il pulsante quando una pagina mostra una barra in fondo, come fanno
        gia' le corsie di lib/ui/barra-in-fondo.ts — ma toglie il tocco rubato
        senza toccare la scala dei livelli. La prova
        (tests/unit/il-pulsante-del-copilot-non-copre-salva-modifiche.test.ts)
        rimisura le due scatole dai due sorgenti: se il Copilot cresce o si
        sposta, diventa rossa. 9/12/2026: nell'angolo adesso c'e' «Scrivi
        all'AD», piu' largo del Copilot, e sul computer la fascia passa da 176
        a 256 pixel.
      */}
      {bulk && (
        /*
          6/9/2026 — La barra si incollava al bordo dello schermo senza tenere
          conto della striscia che iPhone si riserva in fondo per il gesto di
          uscita: gli ultimi 34 pixel di «Annulla» e «Salva modifiche» finivano
          sotto quella striscia e il tocco non arrivava al pulsante. Ora sotto
          c'e' sempre lo spazio del sistema, in piu' al padding normale.
        */
        <div className="fixed inset-x-0 bottom-0 z-sticky flex items-center justify-between gap-3 border-t border-cream-300 bg-surface-0 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] pl-5 pr-24 shadow-warm-xl sm:pr-64">
          {/*
            Il contatore si accorcia coi puntini invece di andare a capo: cosi'
            la barra resta alta uguale (la pagina le riserva 96 pixel sotto il
            contenuto) e i due pulsanti restano interi. Su uno schermo molto
            stretto si legge meno testo, ma non si perde un tocco.
          */}
          <span className="min-w-0 truncate text-sm text-ink-600">
            {editCount > 0 ? (
              <><strong className="text-ink-900">{editCount}</strong> {editCount === 1 ? 'prodotto modificato' : 'prodotti modificati'}</>
            ) : (
              'Nessuna modifica'
            )}
          </span>
          <div className="flex shrink-0 gap-2">
            <Button variant="ghost" size="sm" onClick={cancelBulk}>Annulla</Button>
            <Button
              size="sm"
              icon={Check}
              loading={bulkSave.isPending}
              disabled={editCount === 0}
              onClick={() => bulkSave.mutate(edits)}
            >
              Salva modifiche
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

const STATUS_META: Record<string, { label: string; cls: string }> = {
  available: { label: 'In vendita', cls: 'bg-olive-100 text-olive-700' },
  sold:      { label: 'Esaurito',   cls: 'bg-secondary-50 text-secondary-600' },
  draft:     { label: 'Bozza',      cls: 'bg-cream-200 text-ink-500' },
};

function StatusBadge({ status }: { status: string }) {
  const m = STATUS_META[status] ?? { label: 'In approvazione', cls: 'bg-accent-100 text-accent-700' };
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${m.cls}`}>
      {m.label}
    </span>
  );
}
