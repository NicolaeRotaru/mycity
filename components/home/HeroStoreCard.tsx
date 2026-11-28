'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MapPin, Star, Home as HomeIcon, Truck, Store as StoreIcon } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { statoDellaVista } from '@/lib/stato-vista';
import { sizedImage } from '@/lib/image-url';
import { formatPrice } from '@/lib/format';
import { discountedUnitCents, fetchActiveDiscounts } from '@/lib/promotions';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';
import { isVerifiedStore } from '@/lib/store-trust';
import { chiaveDiOggi, isOpenNow, streetFromAddress, type StoreHours } from '@/lib/store-hours';
import { primoDelMesePiacenza } from '@/lib/tempo-piacenza';
import caricatoreFotoRemote from '@/lib/image-loader';
import { consegnaDellaVetrina, vetrinaChiedeLaVeloce } from '@/lib/promessa-consegna';
import { VOCE_CONSEGNA } from '@/lib/promesse-pubbliche';
import { scrittaApertura } from './orari-di-oggi';
import { useOraDiPiacenza, useVeloceDelNegozio } from '@/components/ui/DeliveryCutoff';

type StoreMediaItem = { type: 'image' | 'video'; url: string };
type Store = {
  id: string; store_name: string | null; store_address: string | null; store_logo: string | null;
  store_hours?: unknown; store_media?: unknown;
  is_approved?: boolean | null;
  stripe_charges_enabled?: boolean | null;
  stripe_payouts_enabled?: boolean | null;
};
type Prod = { id: string; name: string; price: number | string; images: string[] | null; sconto?: number };
type Reviews = { avg: number; count: number };

/**
 * Lo schermo dove il riquadro si vede: da 768 pixel in su (la `md` di Tailwind, come
 * `hidden md:flex` qui sotto). Senza `matchMedia` (server, prove) si risponde sì: lì
 * non si va in rete comunque, e il comportamento resta quello di prima.
 */
export function schermoDelRiquadro(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(min-width: 768px)').matches;
}

/** Il segno che sul telefono la lettura non è partita (R08-017). */
const SALTATA_SUL_TELEFONO = 'saltata-sul-telefono' as const;

/** Si ascolta il cambio di larghezza (rotazione, finestra ridimensionata). */
function ascoltaLoSchermo(avvisa: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const mq = window.matchMedia('(min-width: 768px)');
  mq.addEventListener?.('change', avvisa);
  return () => mq.removeEventListener?.('change', avvisa);
}

/** Prima immagine di `store_media` (cover) — null se assente/non parseabile. */
function coverFromMedia(media: unknown): string | null {
  if (!Array.isArray(media)) return null;
  const first = (media as StoreMediaItem[]).find((m) => m && m.type === 'image' && typeof m.url === 'string' && m.url.length > 0);
  return first?.url ?? null;
}

/**
 * Card "anteprima negozio" nell'hero della home.
 *
 * Mostra un negozio REALE: il "negozio del mese" (pick admin) se impostato,
 * altrimenti un negozio approvato in evidenza, con i suoi prodotti veri.
 * Mentre i dati caricano — o se non esiste alcun negozio — mostra il
 * placeholder statico, così l'hero non resta mai vuoto.
 */
export default function HeroStoreCard() {
  // R08-017 — Lo schermo fa parte della chiave: girando il telefono in orizzontale (≥768 px) il
  // riquadro diventa visibile e la lettura riparte, invece di restare sul «niente» del telefono.
  const schermoGrande = useSyncExternalStore(ascoltaLoSchermo, schermoDelRiquadro, () => true);
  const { data: risposta, isLoading, isError } = useQuery({
    queryKey: ['home', 'hero-store', schermoGrande ? 'md' : 'telefono'],
    // Il salto del telefono non è un dato: non si tiene per fresco.
    staleTime: (q) => (q.state.data === SALTATA_SUL_TELEFONO ? 0 : 10 * 60 * 1000),
    queryFn: async (): Promise<{ store: Store; products: Prod[]; reviews: Reviews | null } | null | typeof SALTATA_SUL_TELEFONO> => {
      // #83 — UNA CHIAMATA SOLA, NON TRE IN FILA.
      //
      // Prima si facevano fino a tre giri uno dietro l'altro prima di sapere
      // quale foto caricare: negozio del mese → eventuale ripiego sulla
      // vetrina → dettaglio del negozio; e solo l'ultimo passo (prodotti e
      // recensioni) era in parallelo. Tre attese di rete infilate nella prima
      // cosa che si vede aprendo il sito.
      //
      // Ora è una funzione sola nel database (`vetrina_home`, migrazione 124),
      // che torna negozio, prodotti e recensioni insieme.
      //
      // 12/11/2026 (R08-017) — Sotto i 768 pixel questo riquadro non si vede (`hidden md:flex`),
      // ma veniva montato e chiedeva lo stesso il negozio al database e, dietro, la veloce alla
      // cassa: banda e una domanda a una rotta col freno a 30 al minuto, per niente, mentre la
      // home del telefono carica ancora i prodotti. Il disegno resta lo stesso (niente salti
      // all'idratazione): è la lettura che sul telefono non parte. Senza negozio non si chiede
      // nemmeno la veloce (useVeloceDelNegozio vuole un id).
      if (!schermoDelRiquadro()) return SALTATA_SUL_TELEFONO;
      // #211 — Il mese è quello di Piacenza, non di Greenwich.
      const { data: risposta, error } = await supabase.rpc('vetrina_home', {
        p_mese: primoDelMesePiacenza(),
      });
      // L'errore veniva ingoiato con un `return null`, quindi `isError` non scattava mai e il
      // riquadro cadeva sul segnaposto: cioè su un negozio inventato, mostrato come se fosse vero.
      // Adesso l'errore esce, e chi disegna può distinguere «non lo so ancora» da «è rotto».
      if (error) throw error;
      const v = risposta as { store: Store; products: Prod[] | null; reviews: Reviews | null } | null;
      if (!v?.store) return null;
      // R02-010 — I prodotti in vetrina stampavano il prezzo pieno anche con una promozione attiva.
      // Lo sconto si legge dalla stessa fonte della griglia e della cassa (fetchActiveDiscounts), come
      // fanno «Completa con» e «Spesso comprati insieme»; se non si legge si resta sul prezzo pieno.
      const prodotti = v.products ?? [];
      const sconti = await fetchActiveDiscounts(supabase, prodotti.map((p) => p.id)).catch(() => new Map<string, number>());
      return { store: v.store, products: prodotti.map((p) => ({ ...p, sconto: sconti.get(p.id) ?? 0 })), reviews: v.reviews };
    },
  });

  // La lettura saltata sul telefono vale «non so ancora»: si disegna lo scheletro (invisibile lì).
  const saltata = risposta === SALTATA_SUL_TELEFONO;
  type Vetrina = { store: Store; products: Prod[]; reviews: Reviews | null };
  const data: Vetrina | null | undefined = saltata ? undefined : (risposta as Vetrina | null | undefined);

  // L'ora del browser e la risposta della veloce: servono a «Consegna oggi» più sotto. Gli hook
  // stanno prima delle uscite anticipate, quindi leggono il negozio quando c'è.
  const adesso = useOraDiPiacenza(schermoGrande);
  const veloce = useVeloceDelNegozio(data?.store?.id, vetrinaChiedeLaVeloce(data?.store?.store_hours, adesso));

  // Tre esiti, non due. Il segnaposto di prima era un negozio inventato e credibile — «Salumeria
  // del Borgo», «Via Calzolai», sei prodotti con prezzi scritti a mano, «Aperto ora», «Consegna
  // oggi entro le 18:00» — mostrato sia mentre caricava sia quando negozio non ce n'era. Un numero
  // senza fonte messo davanti a chi arriva sul sito per la prima volta.
  const vista = statoDellaVista({
    letto: !isLoading && !saltata,
    caricando: isLoading || saltata,
    errore: isError || undefined,
    quanti: data?.store ? 1 : 0,
  });
  if (vista.mostraScheletro) return <HeroStoreScheletro />;
  if (vista.mostraErrore || vista.mostraVuoto) return <HeroStoreSenzaNegozio />;
  if (!data?.store) return <HeroStoreSenzaNegozio />;

  const { store, products, reviews } = data;

  // Stato apertura: dagli orari del negozio (store_hours). Se mancano o non si leggono la pill
  // mostra «Chiuso». 5/11/2026 — Il badge «Consegna oggi» NON dipende più dall'«aperto adesso»
  // (vedi sotto, consegnaDellaVetrina): può accendersi anche a negozio chiuso, e allora la pill
  // dice quando riapre. Il giorno di oggi è quello di Piacenza (chiaveDiOggi).
  const todayKey = chiaveDiOggi();
  const hours = (store.store_hours ?? null) as StoreHours | null;
  const todayIntervals = hours && typeof hours === 'object' ? hours[todayKey] : undefined;
  const openNow = Array.isArray(todayIntervals) && isOpenNow(todayIntervals);
  // 30/10/2026 — «Consegna oggi» era «aperto adesso»: alle 9 il forno aperto fino alle 13 lo diceva
  // anche senza fattorino, quando le fasce del pomeriggio cadono a forno chiuso. Ora è la regola della
  // vetrina e della cassa (`consegnaDellaVetrina`): una fascia di oggi ancora possibile, o il sì
  // della cassa alla veloce.
  const deliveryToday = consegnaDellaVetrina({ orari: store.store_hours, adesso, veloce }) === 'oggi';

  const cover = coverFromMedia(store.store_media);
  const zone = streetFromAddress(store.store_address);

  return (
    <div className="hidden md:flex justify-center">
      <div className="relative w-full max-w-sm">
        <Link
          href={`/store/${store.id}`}
          className="block bg-white border border-cream-300 rounded-2xl shadow-warm-lg overflow-hidden transition-shadow hover:shadow-warm"
        >
          {/* Cover full-width (foto reale del negozio o gradiente on-brand) con
              pill "Aperto ora / Chiuso" sovrapposta in alto a sinistra. */}
          <div className="relative h-44 w-full overflow-hidden">
            {cover ? (
              // Il `sizes` diceva «100vw sotto i 768px», ma sotto i 768 questa scheda non
              // c'è: il contenitore è `hidden md:flex`. Su un telefono faceva scegliere al
              // browser una foto a tutta larghezza per una cosa che non compare. La misura
              // vera è una sola: 384 punti, la larghezza della scheda (max-w-sm).
              // 5/11/2026 — È la foto più grande sopra la piega (su schermo largo): non pigra.
              <Image src={sizedImage(cover, 'hero')} alt="" fill sizes="384px" priority loader={caricatoreFotoRemote} className="object-cover" />
            ) : (
              <div aria-hidden className="absolute inset-0 bg-gradient-to-br from-primary-500 via-primary-600 to-secondary-600">
                <span className="absolute inset-0 flex items-center justify-center text-white/40">
                  <StoreIcon size={56} strokeWidth={1.4} aria-hidden />
                </span>
              </div>
            )}
            <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold bg-ink-900/75 text-white backdrop-blur-sm">
              <span className={`w-1.5 h-1.5 rounded-full ${openNow ? 'bg-olive-400 animate-pulse-soft' : 'bg-ink-300'}`} />
              {scrittaApertura(openNow, Array.isArray(todayIntervals) ? todayIntervals : undefined)}
            </span>
          </div>

          <div className="p-5 space-y-3">
            {/* Nome negozio in SERIF + badge verificato */}
            <div className="flex items-center gap-1.5 min-w-0">
              <h3 className="font-serif font-bold text-lg text-ink-900 truncate">{store.store_name ?? 'Negozio'}</h3>
              {isVerifiedStore(store) && <VerifiedBadge size="sm" />}
            </div>

            {/* Riga meta: rating · recensioni · zona (tutto data-driven) */}
            {(reviews || zone) && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-500">
                {reviews && (
                  <span className="inline-flex items-center gap-1 font-semibold text-ink-800">
                    <Star size={13} className="fill-accent-500 text-accent-500" aria-hidden />
                    {reviews.avg.toFixed(1).replace('.', ',')}
                    <span className="font-normal text-ink-400">· {reviews.count} recensioni</span>
                  </span>
                )}
                {reviews && zone && <span aria-hidden className="text-ink-300">·</span>}
                {zone && (
                  <span className="inline-flex items-center gap-1 truncate">
                    <MapPin size={12} strokeWidth={2} aria-hidden /> <span className="truncate">{zone}</span>
                  </span>
                )}
              </div>
            )}

            {/* Badge "Negozio locale" (sempre) + "Consegna oggi" (solo se la cassa
                può consegnare oggi: consegnaDellaVetrina). */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-primary-50 text-primary-700 px-2 py-0.5 rounded-full ring-1 ring-primary-200">
                <HomeIcon size={11} strokeWidth={2.4} aria-hidden /> Negozio locale
              </span>
              {deliveryToday && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-olive-50 text-olive-700 px-2 py-0.5 rounded-full ring-1 ring-olive-200">
                  <Truck size={11} strokeWidth={2.4} aria-hidden /> Consegna oggi
                </span>
              )}
            </div>

            {products.length > 0 && (
              <div className="relative -mx-5 px-5">
                <div className="flex gap-2 overflow-x-auto scrollbar-hide snap-x snap-mandatory pb-1">
                  {products.map((p) => {
                    const img = Array.isArray(p.images) && p.images[0] ? p.images[0] : null;
                    const scontato = (p.sconto ?? 0) > 0;
                    return (
                      <div key={p.id} className="bg-cream-100 rounded-lg p-2 shrink-0 w-24 snap-start">
                        <div className="aspect-square rounded mb-1.5 overflow-hidden bg-gradient-to-br from-accent-100 to-primary-100 relative">
                          {img && <Image src={sizedImage(img, 'thumb')} alt="" fill sizes="96px" loader={caricatoreFotoRemote} className="object-cover" />}
                        </div>
                        <p className="text-2xs text-ink-600 truncate">{p.name}</p>
                        {scontato ? (
                          <p className="flex flex-wrap items-baseline gap-x-1 text-xs font-semibold text-secondary-600">
                            {formatPrice(discountedUnitCents(p.price, p.sconto ?? 0) / 100)}
                            <s className="text-2xs font-normal text-ink-500">
                              <span className="sr-only">Prezzo pieno </span>{formatPrice(Number(p.price))}
                            </s>
                          </p>
                        ) : (
                          <p className="text-xs font-semibold text-ink-900">{formatPrice(Number(p.price))}</p>
                        )}
                      </div>
                    );
                  })}
                  <div aria-hidden className="shrink-0 w-2" />
                </div>
                <div aria-hidden className="pointer-events-none absolute left-0 top-0 bottom-1 w-6 bg-gradient-to-r from-white to-transparent" />
                <div aria-hidden className="pointer-events-none absolute right-0 top-0 bottom-1 w-6 bg-gradient-to-l from-white to-transparent" />
              </div>
            )}

            {/* Riga secondaria: consegna stimata.
                «oggi, entro 18:00» era scritto a mano, e restava «oggi» anche alle 22 e anche col
                negozio chiuso. Adesso si mostra solo se il negozio è aperto adesso: una stima su un negozio chiuso è una
                promessa che nessuno può mantenere. */}
            {openNow && (
              <div className="flex items-center justify-between text-xs pt-2 border-t border-cream-200">
                {/* 29/10/2026 — Era «oggi, in 30 minuti o un'ora» a ogni negozio aperto, senza sapere se
                    c'era un fattorino: la consegna arriva nella fascia che il cliente sceglie in cassa.
                    28/11/2026 (R05-009) — Il nome è quello della voce da 3 € in carrello, cassa e Stripe:
                    «Consegna a casa» qui era un terzo nome per lo stesso servizio. */}
                <span className="text-ink-500">{VOCE_CONSEGNA}</span>
                <span className="font-semibold text-ink-900">all&apos;ora che scegli</span>
              </div>
            )}
          </div>
        </Link>
        <div className="absolute -top-4 -right-4 bg-accent-500 text-ink-900 px-3 py-1.5 rounded-full font-bold text-xs shadow-warm-lg ring-2 ring-white">
          100% locale
        </div>
      </div>
    </div>
  );
}

/**
 * LO SCHELETRO — la stessa forma e la stessa altezza, senza un dato inventato.
 *
 * Qui prima c'era `HeroStorePlaceholder`: un negozio finto e credibile, con nome, via, sei prodotti
 * e prezzi scritti a mano, il pallino verde «Aperto ora» e «Consegna oggi, entro 18:00». Serviva a
 * non lasciare il riquadro vuoto mentre i dati arrivavano, e il costo era che il primo schermo del
 * sito mostrava numeri che non vengono da nessuna parte. Uno scheletro fa lo stesso mestiere —
 * tenere lo spazio — senza affermare niente.
 */
function HeroStoreScheletro() {
  return (
    <div className="hidden md:flex justify-center" aria-busy="true">
      <div className="relative w-full max-w-sm">
        <div className="bg-white border border-cream-300 rounded-2xl shadow-warm-lg overflow-hidden">
          <div className="h-44 w-full skeleton" />
          <div className="p-5 space-y-3">
            <div className="h-6 w-2/3 skeleton rounded" />
            <div className="h-3 w-1/3 skeleton rounded" />
            <div className="flex gap-2">
              <div className="h-5 w-24 skeleton rounded-full" />
              <div className="h-5 w-24 skeleton rounded-full" />
            </div>
            <div className="flex gap-2 overflow-hidden">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="shrink-0 w-24 space-y-1.5">
                  <div className="aspect-square skeleton rounded" />
                  <div className="h-2 w-full skeleton rounded" />
                  <div className="h-2.5 w-2/3 skeleton rounded" />
                </div>
              ))}
            </div>
            <div className="h-3 w-full skeleton rounded mt-2" />
          </div>
        </div>
      </div>
      <span className="sr-only">Carico il negozio del mese…</span>
    </div>
  );
}

/** Nessun negozio del mese, o lettura fallita: si dice, invece di inventarne uno. */
function HeroStoreSenzaNegozio() {
  return (
    <div className="hidden md:flex justify-center">
      <div className="relative w-full max-w-sm">
        <div className="bg-white border border-cream-300 rounded-2xl shadow-warm-lg overflow-hidden">
          <div className="relative h-44 w-full overflow-hidden bg-gradient-to-br from-primary-500 via-primary-600 to-secondary-600">
            <span className="absolute inset-0 flex items-center justify-center text-white/40">
              <StoreIcon size={56} strokeWidth={1.4} aria-hidden />
            </span>
          </div>
          <div className="p-5 space-y-3">
            <h3 className="font-serif font-bold text-lg text-ink-900">I negozi di Piacenza</h3>
            <p className="text-sm text-ink-600">
              Il negozio del mese arriva a giorni. Intanto puoi girare fra tutte le botteghe della città.
            </p>
            <a
              href="/stores"
              className="inline-flex items-center justify-center w-full bg-primary-700 hover:bg-primary-800 text-white py-2.5 rounded-lg font-bold text-sm transition-colors"
            >
              Vedi i negozi
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

