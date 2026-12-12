'use client';

import { memo, useEffect, useState } from 'react';
import { classiCuore } from '@/lib/design/cuore-preferito';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Flame, Heart, Plus, Truck } from 'lucide-react';
import { addToCart } from '@/lib/cart';
import { eDiSdg } from '@/lib/products/sdgSeller';
import { dettagliDelServizio } from '@/lib/products/servizio';
import { toast } from 'sonner';
import { formatPrice } from '@/lib/format';
import { prezzoPerUnitaDiMisura } from '@/lib/products/quantita-netta';
import { scontoMostrato } from '@/lib/sconto-mostrato';
import { sizedImage } from '@/lib/image-url';
import { LOW_STOCK_THRESHOLD, NEW_PRODUCT_DAYS } from '@/lib/constants';
import { promessaSpedizione } from '@/lib/promesse-pubbliche';
import { Badge } from './ui/Badge';
import { useFavorites } from './hooks/useFavorites';
import { eAcceso, siPuoPremere, statoInterruttore } from '@/lib/stato-interruttore';
import { useProfile } from './hooks/useProfile';
import { useShoppingMode, useCanPurchase } from './hooks/useShoppingMode';
import caricatoreFotoRemote from '@/lib/image-loader';
import { FOTO_MANCANTE } from '@/lib/foto-mancante';
import FotoConRipiego from '@/components/ui/FotoConRipiego';

interface ProductCardProps {
  id: string;
  name: string;
  description?: string;
  price: number;
  images?: string[];
  rating?: number;
  reviewCount?: number;
  stock?: number;
  createdAt?: string;
  storeName?: string;
  sellerId?: string;
  /** Sconto promo attivo in percentuale (0-100): mostra prezzo barrato + badge. */
  discountPercent?: number;
  /** Prezzo pieno barrato impostato dal venditore (compare_at_price). */
  compareAtPrice?: number | null;
  /** Il prodotto ha varianti (taglie/colori): l'aggiunta rapida porta alla scheda. */
  hasVariants?: boolean;
  /** true per le prime immagini above-the-fold (LCP): eager + fetchPriority alta. */
  priority?: boolean;
  /**
   * 27/11/2026 — L'annuncio è un servizio (migrazione 999g): niente «+» del carrello, al suo
   * posto l'etichetta «Servizio» con durata e «dove si fa». Si prenota dalla scheda.
   */
  servizio?: { durata_minuti?: number | null; dove_servizio?: string | null } | null;
  /**
   * R02-006 — Per gli alimenti la griglia scrive, accanto al prezzo, il prezzo al chilo o al litro
   * come la scheda del prodotto (stesso aiutante, stessa regola): servono l'unità di vendita, gli
   * attributi (`peso` = la quantità netta) e lo slug della categoria. Senza, nessuna riga.
   */
  unit?: string | null;
  attributes?: Record<string, unknown> | null;
  categorySlug?: string | null;
}

/**
 * Card prodotto "compatta": la FOTO è l'elemento dominante (~3/5 della card),
 * sotto un corpo essenziale (negozio · titolo · prezzo). Niente stelle vuote,
 * niente bottone a tutta larghezza: un "+" discreto aggiunge al carrello.
 * Pensata sia per la griglia verticale (catalogo) sia per le rail orizzontali (home).
 */
const ProductCard = ({
  id, name, price, images,
  stock, createdAt, storeName, sellerId, discountPercent, compareAtPrice, hasVariants, priority, servizio, unit, attributes, categorySlug,
}: ProductCardProps) => {
  const eUnServizio = !!servizio;
  const dettagliServizio = servizio ? dettagliDelServizio(servizio) : null;
  // R01-011 — Lo scontato è quello di carrello e cassa (`discountedUnitCents`, al centesimo).
  // R16-006 — La percentuale è quella che il prezzo applica davvero (tetto 70).
  // R10-004 — Barrato e bollino seguono la regola unica di `scontoMostrato`: niente «-0%» sotto lo
  // 0,5%, e niente prezzo barrato uguale al prezzo (1,00 € al -0,3% resta 1,00 €; un listino di
  // 100,002 € su un prezzo di 100 €). Il listino del venditore conta solo senza promo attiva.
  const sconto = scontoMostrato({ prezzo: price, scontoPercento: discountPercent, prezzoDiListino: compareAtPrice });
  const showStrike = sconto.barratoCents !== null;
  const bigPrice = sconto.origine === 'promo' ? sconto.prezzoCents / 100 : price;
  const strikePrice = (sconto.barratoCents ?? 0) / 100;
  const badgePct = sconto.percento ?? 0;
  const showBadge = sconto.percento !== null;
  // R02-006 — Stessa regola della scheda del prodotto: solo per gli alimenti, sul prezzo che si paga.
  const eAlimento = categorySlug === 'alimentari' || (!!attributes && ('allergeni' in attributes || 'ingredienti' in attributes));
  const prezzoUnitario = eAlimento && !eUnServizio ? prezzoPerUnitaDiMisura(bigPrice, unit ?? null, attributes?.peso) : null;
  const rawImg = images?.[0] ?? FOTO_MANCANTE;
  const img = sizedImage(rawImg, 'card');
  const router = useRouter();
  const { favorites, lettoDavvero: preferitiLetti, toggle } = useFavorites();
  const { isSeller, isAdmin } = useProfile();
  const shoppingMode = useShoppingMode(isSeller);
  const canPurchase = useCanPurchase(isAdmin, isSeller, shoppingMode);
  // Tre stati, non due: la regola sta in `lib/stato-interruttore.ts` e la usano anche il bottone
  // «Segui» e la scheda prodotto. Sul terzo il cuore non dice di no e il bottone non agisce —
  // `toggle` sceglie fra aggiungere e togliere guardando la lista, e su una lista non letta
  // sceglierebbe a caso.
  const statoCuore = statoInterruttore({ letto: preferitiLetti, dentro: favorites.has(id) });
  const isFav = eAcceso(statoCuore);
  const cuorePremibile = siPuoPremere(statoCuore);
  const [heartBeat, setHeartBeat] = useState(false);

  const handleAdd = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    // 108 — Prima, sui prodotti con varianti, la funzione usciva in silenzio: il
    // clic sul «+» non faceva assolutamente niente, e il cliente lo ripeteva
    // due o tre volte prima di rinunciare. La taglia va scelta: si va lì.
    // 24/11/2026 — Un abbonamento di SDG non va nel carrello: la sua pagina dice come si attiva.
    // 27/11/2026 — Nemmeno un servizio: si prenota scrivendo al negozio, dalla scheda.
    if (hasVariants || eDiSdg(sellerId) || eUnServizio) {
      router.push(`/product/${id}`);
      return;
    }
    if (!canPurchase) {
      toast.error(isAdmin
        ? 'Gli account assistenza non possono acquistare sul marketplace.'
        : 'Apri il marketplace dal pulsante «Vai al marketplace» nella dashboard negozio.');
      return;
    }
    // 109 — Entrava `price`, cioè il prezzo PIENO, anche quando la card
    // mostrava «−30%» e il prezzo scontato. Il cliente vedeva 7 €, nel carrello
    // ne trovava 10, e la fiducia se ne andava lì. Il server sconta davvero:
    // era la vetrina a mentire.
    addToCart({ id, name, price: bigPrice, image: img, sellerId, storeName });
    toast.success(`${name} aggiunto al carrello`, { duration: 2000 });
  };

  const handleFav = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    // Trigger animazione heart-beat ad ogni click (anche unfavorite)
    setHeartBeat(true);
    setTimeout(() => setHeartBeat(false), 600);
    toggle.mutate(id, {
      onError: (err: unknown) => {
        if (err instanceof Error && err.message === 'AUTH_REQUIRED') toast.error('Accedi per salvare nei preferiti');
        else toast.error('Non sono riuscito a salvare il preferito. Riprova fra un momento.');
      },
    });
  };

  // isNew calcolato post-hydration: Date.now() differisce server/client e
  // su prodotti creati vicino al limite NEW_PRODUCT_DAYS causa mismatch.
  const [isNew, setIsNew] = useState(false);
  useEffect(() => {
    if (!createdAt) return;
    const age = (Date.now() - new Date(createdAt).getTime()) / 86400000;
    setIsNew(age < NEW_PRODUCT_DAYS);
  }, [createdAt]);
  const isLowStock = stock !== undefined && stock > 0 && stock <= LOW_STOCK_THRESHOLD;
  // 27/11/2026 — Un servizio non ha scorta: non è mai «esaurito».
  const isOutOfStock = stock === 0 && !eUnServizio;
  // La frase della vetrina nasce dalla cifra che si paga in cassa. Sopra la soglia la spedizione del
  // negozio è gratis davvero, ma la consegna a domicilio si paga lo stesso su ogni ordine: il badge
  // diceva «Sped. gratis» e taceva quei soldi, che comparivano per la prima volta nel carrello.
  // `promessaSpedizione` scrive l'etichetta corta con dentro tutti e due i numeri.
  // 16/11/2026 (R29-005) — Senza il prezzo, che non cambiava la risposta; il distintivo «gratis» si
  // accende solo se la consegna davvero non si paga.
  const spedizione = promessaSpedizione();
  const consegnaSenzaCosto = spedizione.dettaglioConsegna === null;
  // Iniziali del negozio per il mini-logo (modello negozi-first): "Salumeria Verdi" → "SV"
  const initials = (storeName ?? '').trim().split(/\s+/).map((w) => w[0] ?? '').slice(0, 2).join('').toUpperCase();

  return (
    <div
      className="group relative flex h-full flex-col overflow-hidden rounded-2xl border border-surface-200 bg-white transition-all duration-200 hover:-translate-y-1 hover:border-primary-200 hover:shadow-warm-lg"
    >
      {/* Link overlay: copre tutta la card ma sta sotto i pulsanti (z-0). */}
      <Link
        href={`/product/${id}`}
        className="absolute inset-0 z-0 rounded-2xl focus-visible:outline-2 focus-visible:outline-primary-600 focus-visible:outline-offset-2"
        // 138 — «Esaurito», «-30%» e «Nuovo» erano nascosti allo screen reader
        // (aria-hidden sui badge, per non farli ripetere accanto al link). Il
        // risultato è che chi non vede la scheda non sapeva che il prodotto era
        // esaurito: ci cliccava, e lo scopriva dopo. La strada giusta non è
        // zittire l'informazione, è metterla nel nome del link.
        aria-label={[
          name,
          eUnServizio ? 'servizio' : null,
          isOutOfStock ? 'esaurito' : null,
          showBadge ? `scontato del ${badgePct} per cento` : null,
          isNew ? 'novità' : null,
        ].filter(Boolean).join(', ')}
        tabIndex={0}
      />
      {/* Badge in alto a sinistra */}
      <div className="pointer-events-none absolute top-2 left-2 z-10 flex flex-col gap-1" aria-hidden>
        {showBadge && <Badge variant="discount">-{badgePct}%</Badge>}
        {isNew && <Badge variant="new">Nuovo</Badge>}
        {eUnServizio && <Badge variant="local">Servizio</Badge>}
        {isOutOfStock && <Badge variant="soldout">Esaurito</Badge>}
      </div>

      {/* FOTO dominante (~3/5) — object-cover su sfondo bianco: la foto riempie
          il riquadro quadrato (come le demo), niente bande beige sulle foto dei negozi. */}
      <div className="relative aspect-square w-full overflow-hidden bg-white pointer-events-none">
        <FotoConRipiego
          src={img}
          /* 27/8/2026 (R117) — qui c'era `alt={name}`, e il nome del prodotto
             finiva detto tre volte per ogni scheda: nel link che copre la card,
             qui, e nel titolo qui sotto. Venti prodotti in griglia facevano
             sessanta ripetizioni. La foto illustra una cosa già nominata a un
             centimetro di distanza: resta muta. */
          alt=""
          fill
          sizes="(min-width: 1024px) 220px, (min-width: 640px) 33vw, 45vw"
          priority={priority}
          loading={priority ? undefined : 'lazy'}
          loader={caricatoreFotoRemote}
          className="object-cover transition-transform duration-300 group-hover:scale-110"
        />
        <button
          type="button"
          onClick={handleFav}
          disabled={!cuorePremibile}
          aria-label={!cuorePremibile ? 'Non sono riuscito a leggere i tuoi preferiti' : isFav ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti'}
          title={!cuorePremibile ? 'Non sono riuscito a leggere i tuoi preferiti: riprova fra un momento' : undefined}
          className={`pointer-events-auto absolute top-2 right-2 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-white/95 shadow-sm-neutral transition-transform ${cuorePremibile ? 'hover:scale-110 hover:bg-white' : 'cursor-not-allowed opacity-60'}`}
        >
          <Heart
            size={16}
            strokeWidth={2}
            className={`${classiCuore(isFav)} ${heartBeat ? 'animate-heart-beat' : ''}`}
          />
        </button>
      </div>

      {/* Corpo compatto — z-10 per stare sopra il link overlay.
          12/11/2026 (R07-004) — Foto e corpo coprivano il link che apre la scheda:
          toccando la card in home e nella ricerca non si apriva niente. Ora sono
          trasparenti al tocco (pointer-events-none) e solo cuore e «+» lo prendono. */}
      <div className="relative z-10 flex flex-1 flex-col gap-1 p-2.5" style={{ pointerEvents: 'none' }}>
        {storeName && (
          <div className="flex items-center gap-1.5">
            {/*
              6/9/2026 — LE INIZIALI DEL NEGOZIO ERANO A OTTO PIXEL.
              Due maiuscole dentro un cerchio da 16 punti: era il carattere più
              piccolo di tutto il sito, poco più della metà del testo che si legge
              normalmente, e a quella misura non si leggeva una sigla — si vedeva
              una macchia. Ora il cerchio è 20 punti e le lettere 10 (`text-2xs`),
              che è il gradino più piccolo dichiarato dal sistema dei caratteri:
              la sigla si legge, e il pallino resta il segno del negozio accanto
              al nome per esteso, che sta già qui a destra.

              6/9/2026, secondo giro — LA MISURA ERA SISTEMATA, IL COLORE NO.
              Il gradiente partiva da `primary-500` (#D55F3F): bianco sopra quel
              colore stacca 3,79 volte, e per un testo di 10 pixel ne servono 4,5.
              Sulla meta' chiara del cerchio le due maiuscole restavano quindi
              sotto soglia — cioe' esattamente la macchia che il lavoro di stamattina
              diceva di aver tolto. Adesso il gradiente parte da `primary-600`
              (#C0492C, il colore del marchio): bianco sopra stacca 4,96 volte, e il
              caso peggiore del cerchio — l'angolo in alto a sinistra, dove il
              gradiente comincia — passa. L'altro capo, `primary-700`, stava gia'
              a 6,67. L'alternativa era dichiararlo decorativo e nasconderlo al
              lettore di schermo, ma il pallino il negozio lo dice davvero: si
              tiene, e si legge.
            */}
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-primary-600 to-primary-700 text-2xs font-bold text-white">
              {initials}
            </span>
            {/* R02-012 (onda 9) — Era una misura a mano da 11px, fuori dalla scala (app/globals.css): 11 sta a un
                pixel da 10 e da 12, e si sale al 12 (`text-xs`), come il prezzo barrato qui sotto, per
                non rimpicciolire un testo che si legge già a fatica. */}
            <span className="truncate text-xs font-semibold text-ink-500">{storeName}</span>
          </div>
        )}
        <h3 className="line-clamp-2 min-h-[2.6em] text-sm font-semibold leading-snug text-ink-900 transition-colors group-hover:text-primary-700">
          {name}
        </h3>

        <div className="mt-auto pt-1">
          {eUnServizio ? (
            dettagliServizio && <p className="mb-1 truncate text-xs text-ink-600">{dettagliServizio}</p>
          ) : (consegnaSenzaCosto || (isLowStock && !isOutOfStock)) && (
            <div className="mb-1 flex flex-wrap items-center gap-1">
              {isLowStock && !isOutOfStock && (
                <Badge variant="lowstocksoft" icon={Flame}>
                  {stock === 1 ? 'Ultimo pezzo' : `Ultimi ${stock}`}
                </Badge>
              )}
              {consegnaSenzaCosto && (
                <Badge variant="free" icon={Truck}>
                  {spedizione.breve}
                </Badge>
              )}
            </div>
          )}
          <div className="flex items-center gap-1.5">
            {/* La coppia dei prezzi sta in un riquadro che può stringersi (`min-w-0`) e che manda a
                capo il prezzo barrato (`flex-wrap`) invece di rubare spazio al pulsante. Prima, su
                un telefono da 360 punti, un prodotto scontato a tre cifre chiedeva più larghezza di
                quella che c'è dentro la card: la riga sbordava, e la card taglia quello che sborda
                (`overflow-hidden`, sul riquadro esterno). Il pezzo tagliato era l'ultimo della
                fila, cioè il «+»: il prodotto scontato — quello che si vuole far comprare di più —
                era l'unico che dal telefono non si poteva aggiungere al carrello.
                `overflow-hidden` qui è la rete per le cifre assurde: la cifra si accorcia da sé
                invece di finire sopra il pulsante. */}
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 overflow-hidden">
              {showStrike ? (
                <>
                  {/* 5/11/2026 — Il prezzo era text-base (16px) contro un titolo di 13px: tre
                      pixel di differenza. Cresce a text-lg, così pesa più del titolo. */}
                  <span className="text-lg font-extrabold text-secondary-600">{formatPrice(bigPrice)}</span>
                  <s className="text-xs text-ink-500">
                    <span className="sr-only">Prezzo pieno </span>{formatPrice(strikePrice)}
                  </s>
                </>
              ) : (
                <span className="text-lg font-extrabold text-ink-900">{formatPrice(price)}</span>
              )}
              {prezzoUnitario && (
                <span className="text-xs text-ink-600" data-testid="prezzo-unitario">
                  ({formatPrice(prezzoUnitario.valore)}/{prezzoUnitario.unita === 'kg' ? 'kg' : 'L'})
                </span>
              )}
            </div>
            {/* Il «+» è un contorno, non un quadrato pieno: il colore pieno resta al prezzo, che è
                quello che si vuole leggere per primo. L'area di tocco non cambia (h-11 w-11). */}
            {!eUnServizio && (
            <button
              type="button"
              onClick={handleAdd}
              disabled={isOutOfStock}
              aria-label={hasVariants ? `Scegli le opzioni di ${name}` : `Aggiungi ${name} al carrello`}
              className="pointer-events-auto ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border-2 border-primary-600 bg-transparent text-primary-700 shadow-sm-neutral transition-all hover:bg-primary-50 active:scale-95 disabled:cursor-not-allowed disabled:border-cream-200 disabled:bg-cream-200 disabled:text-ink-400 disabled:active:scale-100"
            >
              <Plus size={18} strokeWidth={2.6} aria-hidden />
            </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default memo(ProductCard);
