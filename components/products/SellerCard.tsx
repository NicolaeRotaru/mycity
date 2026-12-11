'use client';

import Link from 'next/link';
import Image from 'next/image';
import caricatoreFotoRemote from '@/lib/image-loader';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, BadgeCheck, Bell, Star, Store } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase/client';
import { logoNegozio } from '@/lib/image-url';
import { queryKeys } from '@/lib/queries/keys';
import { useFollowStore } from '@/components/hooks/useFollowStore';
import { eAcceso, siPuoPremere, statoInterruttore } from '@/lib/stato-interruttore';
import { isVerifiedStore } from '@/lib/store-trust';
import { conRipiegoSchema, senzaColonne, stessaFormaDi, COLONNE_124_VISTA } from '@/lib/db/migrazione-124';
import { colonnaNonTrovata } from '@/lib/db/migrazione-148';

const SELECT_SELLER_CARD =
  'store_logo, created_at, is_approved, stripe_charges_enabled, stripe_payouts_enabled';

/**
 * Scheda venditore della PDP: avatar, nome, badge verificato, valutazione,
 * "membro dal", conteggio follower e statistica "consegne in tempo", con link al
 * negozio e toggle "Segui".
 *
 * DATI REALI:
 * - valutazione/conteggio → tabella `store_reviews` (stessa fonte della vetrina).
 * - "membro dal" → `profiles.created_at`.
 * - logo → `profiles.store_logo`.
 * - follow / follower count → hook `useFollowStore` (`follows` + RPC
 *   `store_follower_count`).
 * - "% in tempo" → derivata dagli ordini del negozio: ordini DELIVERED consegnati
 *   entro 48h dalla creazione / totale DELIVERED. Renderizzata SOLO con un campione
 *   minimo (≥5 ordini consegnati e timestamp `delivered_at` disponibili); altrimenti
 *   omessa — niente numero inventato.
 * Ogni pezzo è renderizzato SOLO se il dato esiste (graceful).
 */

// 5/11/2026 — QUI C'ERA LA PERCENTUALE «IN TEMPO», E NON ERA UN DATO DEL NEGOZIO.
// Contava puntuale ogni consegna entro 48 ore dalla creazione (la promessa vera è la fascia
// scelta in cassa), e la leggeva dal browser attraverso le regole sugli ordini: il cliente
// vedeva solo i suoi ordini, il visitatore nessuno. Tolta finché non la calcola il database.

type SellerStats = {
  store_logo: string | null;
  created_at: string | null;
  verified: boolean;
  rating: number | null;
  reviewCount: number;
};

/** Le valutazioni del negozio, senza quelle nascoste dallo staff; il ripiego scatta solo se manca la colonna. */
async function leggiRecensioniVisibili(sellerId: string) {
  const res = await supabase.from('store_reviews').select('rating').eq('store_id', sellerId).is('nascosta_il', null);
  if (res.error && colonnaNonTrovata(res.error, ['nascosta_il'])) {
    return supabase.from('store_reviews').select('rating').eq('store_id', sellerId);
  }
  return res;
}

export function SellerCard({
  sellerId,
  storeName,
}: {
  sellerId: string;
  storeName: string;
}) {
  const { data } = useQuery({
    queryKey: queryKeys.stores.sellerCard(sellerId),
    queryFn: async (): Promise<SellerStats> => {
      const profiloConBandierine = () =>
        supabase
          .from('seller_public_profiles')
          .select(SELECT_SELLER_CARD)
          .eq('id', sellerId)
          .maybeSingle();
      const [profileRes, reviewsRes] = await Promise.all([
        // 22/8/2026 — ripiego sulle due colonne della migrazione 124: senza,
        // la scheda del venditore sotto il prodotto resta muta del tutto.
        conRipiegoSchema(
          'SellerCard:seller_public_profiles',
          profiloConBandierine,
          () =>
            stessaFormaDi<Awaited<ReturnType<typeof profiloConBandierine>>>(
              supabase
                .from('seller_public_profiles')
                .select(senzaColonne(SELECT_SELLER_CARD, COLONNE_124_VISTA))
                .eq('id', sellerId)
                .maybeSingle(),
            ),
        ),
        // 11/12/2026 — La regola di lettura della 999zo lascia all'amministratore anche le recensioni
        // nascoste dallo staff: la media del venditore le conterebbe. La scheda è pubblica, quindi le
        // toglie lei (nascosta_il vuoto). Senza la colonna (migrazione non applicata, 42703) si legge come prima.
        leggiRecensioniVisibili(sellerId),
      ]);
      const reviews = (reviewsRes.data ?? []) as { rating: number }[];
      const reviewCount = reviews.length;
      const rating = reviewCount > 0
        ? reviews.reduce((s, r) => s + Number(r.rating), 0) / reviewCount
        : null;

      return {
        store_logo: profileRes.data?.store_logo ?? null,
        created_at: profileRes.data?.created_at ?? null,
        verified: isVerifiedStore(profileRes.data),
        rating,
        reviewCount,
      };
    },
    staleTime: 60_000,
  });

  const { isFollowing, followerCount, statoLetto, contoLetto, toggle } = useFollowStore(sellerId);
  // Stessa regola del cuore dei preferiti: tre stati, e su «non lo so» il bottone non agisce.
  const statoSegui = statoInterruttore({ letto: statoLetto, dentro: isFollowing });
  const seguiPremibile = siPuoPremere(statoSegui);
  const seguiAcceso = eAcceso(statoSegui);

  const memberSince = data?.created_at ? new Date(data.created_at).getFullYear() : null;

  const handleFollow = () => {
    toggle.mutate(undefined, {
      onError: (err: unknown) => {
        if (err instanceof Error && err.message === 'AUTH_REQUIRED') {
          toast.error('Accedi per seguire il negozio');
        }
      },
    });
  };

  return (
    <div className="flex items-center gap-3 rounded-lg border border-cream-300 bg-white px-3 py-3">
      <Link
        href={`/store/${sellerId}`}
        aria-label={`Vai al negozio ${storeName}`}
        className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-cream-100"
      >
        {data?.store_logo ? (
          <Image
            src={logoNegozio(data.store_logo, 48)}
            alt={storeName}
            width={48}
            height={48}
            loader={caricatoreFotoRemote}
            className="h-full w-full object-contain"
          />
        ) : (
          <Store size={20} className="text-ink-400" aria-hidden />
        )}
      </Link>

      <div className="min-w-0 flex-1">
        <Link href={`/store/${sellerId}`} className="flex items-center gap-1.5 hover:underline">
          <span className="truncate font-semibold text-ink-900">{storeName}</span>
          {data?.verified && <BadgeCheck size={16} className="shrink-0 text-primary-600" aria-hidden />}
        </Link>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-ink-500">
          {data?.rating != null && (
            <span className="inline-flex items-center gap-1">
              <Star size={12} className="fill-accent-400 text-accent-500" aria-hidden />
              <strong className="text-ink-700">{data.rating.toFixed(1)}</strong>
              <span>({data.reviewCount})</span>
            </span>
          )}
          {contoLetto && followerCount > 0 && <span>· {followerCount} follower</span>}
          {/* 5/11/2026 — «dal 2026» accanto al nome si leggeva come l'anno di fondazione (la vetrina
              usa «dal 1987» per quello): qui è l'anno di iscrizione, e lo si dice. */}
          {memberSince && <span>· su MyCity dal {memberSince}</span>}
        </div>
      </div>

      <div className="flex shrink-0 flex-col items-stretch gap-1.5">
        {/* Toggle "Segui" — accanto al link "Vai al negozio" (che resta). */}
        {/* Tre stati, non due. Se la lettura fallisce non si dice «non lo segui» a chi lo segue: il
            bottone si spegne e lo dichiara. Premerlo su uno stato non letto tenterebbe un
            inserimento doppio, che il database rifiuta — un bottone che non fa niente. */}
        <button
          type="button"
          onClick={handleFollow}
          disabled={!seguiPremibile}
          aria-pressed={seguiPremibile ? seguiAcceso : undefined}
          aria-label={!seguiPremibile ? `Non sono riuscito a sapere se segui ${storeName}` : isFollowing ? `Smetti di seguire ${storeName}` : `Segui ${storeName}`}
          title={!seguiPremibile ? 'Non sono riuscito a leggere questo dato: riprova fra un momento' : undefined}
          className={`inline-flex items-center justify-center gap-1 rounded-full px-3 py-1.5 text-sm font-bold transition-colors ${
            !seguiPremibile
              ? 'cursor-not-allowed border border-cream-200 bg-white text-ink-400'
              : seguiAcceso
                ? 'border border-primary-600 bg-primary-50 text-primary-700 hover:bg-primary-100'
                : 'border border-cream-300 bg-white text-ink-700 hover:border-primary-300 hover:bg-primary-50'
          }`}
        >
          <Bell size={14} strokeWidth={2.4} fill={seguiAcceso ? 'currentColor' : 'none'} aria-hidden />
          {/* 5/11/2026 — Le tre posizioni restano; cambiano le parole: finché lo stato non è letto
              il bottone dice «Segui», spento (il perché sta nel title), mai «Non lo so». La pagina
              arriva dal server proprio in questo stato, quindi era la prima cosa che si leggeva. */}
          {seguiAcceso && seguiPremibile ? 'Segui già' : 'Segui'}
        </button>

        <Link
          href={`/store/${sellerId}`}
          className="inline-flex items-center justify-center gap-1 rounded-full border border-cream-300 bg-white px-3 py-1.5 text-sm font-bold text-primary-700 transition-colors hover:border-primary-300 hover:bg-primary-50"
        >
          Vai al negozio <ArrowRight size={14} strokeWidth={2.4} aria-hidden />
        </Link>
      </div>
    </div>
  );
}
