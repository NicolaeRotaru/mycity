'use client';

import Link from 'next/link';
import { MapPin, Star, ChevronRight, Package } from 'lucide-react';
import StoreAvatar from './StoreAvatar';
import StoreMediaCarousel, { type StoreMediaItem } from './StoreMediaCarousel';
import { VerifiedBadge } from './ui/VerifiedBadge';
import { isVerifiedStore } from '@/lib/store-trust';
import { sizedImage } from '@/lib/image-url';
import { apertoAdesso, chiusoIlGiorno, type StoreHours } from '@/lib/store-hours';
import { consegnaDellaVetrina, vetrinaChiedeLaVeloce } from '@/lib/promessa-consegna';
import { useOraDiPiacenza, useVeloceDelNegozio } from './ui/DeliveryCutoff';
import type { PostoDellaFoto } from '@/lib/media/foto-del-negozio';

export type StoreCardData = {
  id: string;
  store_name: string;
  store_address: string | null;
  store_logo: string | null;
  store_hours: StoreHours | null;
  store_media?: StoreMediaItem[] | null;
  is_approved?: boolean | null;
  stripe_charges_enabled?: boolean | null;
  stripe_payouts_enabled?: boolean | null;
};

export type ProductPreview = {
  id: string;
  name: string;
  price: number;
  images: string[] | null;
};

interface Props {
  store: StoreCardData;
  products?: ProductPreview[];
  reviews?: { avg: number; count: number };
  /** distanza in km, opzionale: badge in alto a destra sopra il cover */
  distanceKm?: number | null;
  /** se true rende il cover un filo più basso */
  compact?: boolean;
  /**
   * In quale griglia sta questa scheda: due colonne da telefono in vetrina,
   * una sola nell'elenco negozi. Decide quanto grande viene chiesta la
   * copertina, e non ha un valore di fabbrica perché la griglia la conosce
   * solo la pagina che la disegna.
   */
  posto: PostoDellaFoto;
  /**
   * R23-010 correzione (14/11/2026) — «Aperto ora» già deciso dalla pagina che filtra l'elenco (/stores
   * con «Aperti ora»). La scheda ha un orologio suo, che parte quando arrivano i dati e batte sfasato da
   * quello della pagina: se la chiusura cadeva fra i due battiti, la scheda scriveva «Chiuso ora» e il
   * filtro la teneva in lista fino al battito dopo (quasi un minuto). Con questo valore la scheda dice
   * la stessa cosa del filtro, nella stessa resa. Senza (le vetrine della home) fa il conto da sola.
   */
  apertoOra?: boolean;
}

/**
 * Card negozio "Vetrina pulita" (modello A) — un'unica identità coerente:
 * cover reale, logo, nome (sans), un solo stato ("Aperto · consegna oggi" se la cassa può),
 * rating con stella, 3 anteprime ordinate, un solo CTA. Usata nelle rail
 * orizzontali (home). Per le pagine-lista lunghe c'è invece StoreListRow.
 *
 * R12-014 — Le misure del testo stanno sulla scala (app/globals.css): erano 11, 13 e 15 pixel
 * scritti a mano, che la scala non ha. Ognuna sta a un pixel da due passi, e si sale al passo
 * sopra (11 → text-xs, 13 → text-sm, 15 → text-base), come la scheda prodotto, per non
 * rimpicciolire un testo piccolo; in rem, crescono anche col testo ingrandito.
 *
 * 29/11/2026 — LA VETRINA SI APRE TOCCANDOLA OVUNQUE. Nicola, dal telefono su «Tutti i negozi»: «fai
 * altrettanto con le vetrine del negozio» (come le schede degli ordini di SDG: semplici, distribuite bene).
 * Da telefono le schede sono larghe circa 145 punti: il nome si tagliava («Pane Quoti…»), «Vedi negozio»
 * andava su due righe dentro un blocco nero pesante, e toccare la foto dei prodotti o lo stato non apriva
 * niente. Ora: il nome va a capo su due righe al massimo; il link del nome copre tutta la scheda (il suo
 * «after»), così aprire la vetrina vuol dire toccarla dove capita; «Vedi negozio» è una riga sola in fondo,
 * allineata fra le schede della stessa riga. Prova: tests/unit/la-vetrina-del-negozio-si-apre-toccandola-ovunque.test.tsx
 */
const StorePreviewCard = ({ store, products = [], reviews, distanceKm, compact = false, posto, apertoOra }: Props) => {
  const hours = (store.store_hours ?? {}) as StoreHours;
  // R08-002 — «Aperto ora» conta anche i giorni chiusi per data (`apertoAdesso`), come il filtro di /stores.
  const open = apertoOra ?? apertoAdesso(hours);
  // 30/10/2026 — «consegna oggi» seguiva «aperto adesso»: alle 9 il forno aperto fino alle 13 lo
  // diceva anche senza fattorino, quando le fasce del pomeriggio cadono a forno chiuso. Ora lo decide
  // la regola della vetrina e della cassa (`consegnaDellaVetrina`), con l'ora del browser.
  const adesso = useOraDiPiacenza();
  const veloce = useVeloceDelNegozio(store.id, vetrinaChiedeLaVeloce(store.store_hours, adesso));
  const consegna = consegnaDellaVetrina({ orari: store.store_hours, adesso, veloce });
  // 5/11/2026 — La pillola dice solo aperto/chiuso, uguale sul server e nel browser: prima
  // passava da «Aperto ora» ad «Aperto · consegna oggi» dopo il caricamento e si allargava.
  // La consegna sta in una riga sua, con l'altezza già tenuta.
  const stato = open ? 'Aperto ora' : 'Chiuso ora';
  // R08-002 — Nel giorno che il negozio ha scritto «chiuso» la pillola lo dice: «Chiuso oggi».
  const scrittaStato = !open && chiusoIlGiorno(hours) ? 'Chiuso oggi' : stato;
  const media = Array.isArray(store.store_media) ? store.store_media : [];
  const storeHref = `/store/${store.id}`;
  const thumbs = products.slice(0, 3);

  return (
    // 29/11/2026, segnalato da Nicola — scorrendo «Tutti i negozi», i loghi passavano SOPRA la barra in
    // alto. Il logo e la distanza stanno a `z-20`, lo stesso livello della barra (`z-sticky` = 20), e a
    // parità di livello vince chi viene dopo nella pagina. `isolate` chiude i livelli dentro la scheda:
    // il logo resta sopra la copertina, la scheda intera resta sotto la barra. Prova:
    // tests/unit/i-loghi-dei-negozi-non-passano-sopra-la-barra.test.tsx
    <article className="group relative isolate flex h-full flex-col overflow-hidden rounded-2xl border border-cream-200 bg-white shadow-card transition-all ease-armonia hover:-translate-y-0.5 hover:border-primary-200 hover:shadow-warm-lg">
      {/* Cover + logo + (distanza) → link al negozio */}
      <Link href={storeHref} aria-label={`Apri ${store.store_name}`} className="relative block">
        <StoreMediaCarousel
          media={media}
          posto={posto}
          senzaPallini
          heightClass={compact ? 'h-24' : 'h-28'}
          fallbackClass="bg-gradient-to-br from-primary-500 via-primary-600 to-secondary-600"
        />
        {distanceKm !== undefined && distanceKm !== null && (
          <span className="absolute right-2.5 top-2.5 z-20 inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-0.5 text-xs font-bold text-ink-900 shadow-warm">
            <MapPin size={11} strokeWidth={2.4} />
            {distanceKm < 1 ? `${Math.round(distanceKm * 1000)} m` : `${distanceKm.toFixed(1).replace('.', ',')} km`}
          </span>
        )}
        {/* Logo a cavallo del cover, in basso a sinistra */}
        <div className="absolute -bottom-5 left-4 z-20 rounded-full bg-white shadow-warm-lg ring-4 ring-white">
          <StoreAvatar logoUrl={store.store_logo} storeName={store.store_name} size="md" />
        </div>
      </Link>

      <div className="flex flex-1 flex-col px-4 pb-4 pt-7">
        {/* Il velo del link (after, absolute inset-0) copre tutta la scheda: si apre toccandola ovunque. */}
        <Link href={storeHref} className="block rounded after:absolute after:inset-0 after:content-['']">
          {/* R12-009 — Senza max-w-full un nome lungo senza spazi allargava il titolo e la pagina
              sul telefono: il titolo resta nella scheda. 29/11 — il nome va a capo su due righe al
              massimo invece di tagliarsi dopo dieci lettere, e una parola lunghissima si spezza. */}
          <h3 className="flex max-w-full items-start gap-1.5 text-base font-bold leading-snug text-ink-900 transition-colors group-hover:text-primary-700">
            <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{store.store_name}</span>
            {isVerifiedStore(store) && <VerifiedBadge size="sm" />}
          </h3>
        </Link>

        {/* Rating (solo se ci sono recensioni vere) */}
        <div className="mt-1 text-xs">
          {reviews ? (
            <span className="inline-flex max-w-full min-w-0 flex-wrap items-center gap-x-1 font-semibold text-ink-800">
              <Star size={13} className="fill-accent-500 text-accent-500" aria-hidden />
              {reviews.avg.toFixed(1).replace('.', ',')}
              <span className="font-normal text-ink-400">({reviews.count})</span>
            </span>
          ) : (
            <span className="text-ink-400 [overflow-wrap:anywhere]">Nuovo negozio</span>
          )}
        </div>

        {/* Un solo stato chiaro */}
        <span className={`mt-2 inline-flex w-fit max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold [overflow-wrap:anywhere] ${open ? 'bg-olive-100 text-olive-700' : 'bg-ink-100 text-ink-500'}`}>
          <span className={`inline-block h-1.5 w-1.5 rounded-full ${open ? 'animate-pulse-soft bg-olive-600' : 'bg-ink-400'}`} />
          {scrittaStato}
        </span>
        <span className="mt-1 block min-h-[1rem] text-xs font-semibold text-olive-700">
          {consegna ? `consegna ${consegna}` : ''}
        </span>

        {/* 3 anteprime prodotti ordinate */}
        {thumbs.length > 0 && (
          <div className="mt-f2 grid grid-cols-3 gap-1.5">
            {thumbs.map((p) => (
              <div key={p.id} className="aspect-square overflow-hidden rounded-lg bg-cream-100">
                {p.images?.[0] ? (
                  <img
                    src={sizedImage(p.images[0], 'thumb')}
                    alt={p.name}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-cream-400">
                    <Package size={18} strokeWidth={1.6} />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* In fondo e su una riga: con mt-auto le schede della stessa riga lo hanno alla stessa altezza.
            `relative` lo tiene sopra il velo del nome, così il passaggio del mouse si vede. */}
        <Link
          href={storeHref}
          className="relative mt-auto inline-flex items-center gap-0.5 self-start whitespace-nowrap pt-f2 text-sm font-bold text-primary-700 transition-colors hover:text-primary-800"
        >
          Vedi negozio
          <ChevronRight size={15} strokeWidth={2.4} aria-hidden />
        </Link>
      </div>
    </article>
  );
};

export default StorePreviewCard;
