'use client';

import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase/client';
import { queryKeys } from '@/lib/queries/keys';
import { normalizeCustomization, accentHex, socialLinks } from '@/lib/store-customization';
import { normalizeSite, type StoreSite } from '@/lib/store-site';
import type { SectionContext, SectionPromo, SectionReview, StoreContextRow } from './SectionContext';
import { domandaNegozio } from '@/lib/queries/catalogo';
import { fetchNomiPubblici } from '@/lib/queries/seller-public-profiles';
import { conAutoriPubblici } from '@/lib/queries/profili-pubblici';

/**
 * Il sito salvato, letto una volta per sito e non a ogni disegno: se una parte è scartata, `normalizeSite` lo scrive
 * nel registro (e a Sentry), e senza memoria lo riscriveva a ogni disegno, per ogni visitatore. La chiave è l'oggetto
 * che arriva da React Query, che resta lo stesso finché il sito salvato non cambia; un sito nuovo si rilegge (e, se
 * serve, si riscrive l'avviso). Non è `useMemo`: la memoria vale anche fra due pezzi della pagina che leggono lo
 * stesso negozio, e il hook resta chiamabile come una funzione.
 */
const sitiLetti = new WeakMap<object, StoreSite>();
function sitoDelNegozio(salvato: unknown): StoreSite {
  if (!salvato || typeof salvato !== 'object') return normalizeSite(salvato);
  const letto = sitiLetti.get(salvato);
  if (letto) return letto;
  const site = normalizeSite(salvato);
  sitiLetti.set(salvato, site);
  return site;
}

/**
 * Carica tutto ciò che serve a renderizzare una pagina vetrina (home o custom):
 * profilo negozio (incl. store_site), recensioni, promozioni. Costruisce una volta
 * la personalizzazione + il SectionContext condiviso, così home e pagine custom
 * non duplicano le query né la logica.
 */
export function useStorePageData(id: string) {
  // 3/9/2026 — la domanda sul negozio non e' piu' scritta qui dentro: la fa
  // anche il guscio del server, prima che il browser esista, e le due devono
  // essere la STESSA — stessa chiave e stessa forma della risposta. Con due
  // copie divergenti il precarico del server non servirebbe a niente e nessuno
  // se ne accorgerebbe, perche' la pagina funzionerebbe uguale. Vive in
  // `lib/queries/catalogo.ts`, insieme al ripiego della migrazione 124.
  const storeQ = useQuery(domandaNegozio(supabase, id));

  const reviewsQ = useQuery({
    queryKey: queryKeys.reviews.store(id),
    queryFn: async (): Promise<SectionReview[]> => {
      // store_reviews ora include user_id, order_id, photo_urls, helpful_count.
      // NB: store_reviews.user_id ha la FK su auth.users (non profiles), quindi
      // l'embed PostgREST `author:profiles!...` non si risolve. Carichiamo i
      // profili autore in un secondo passaggio (id = user_id, 1:1 con auth.users)
      // e li uniamo client-side → nome reale, fallback "Cliente".
      const { data, error } = await supabase
        .from('store_reviews')
        .select('id, rating, comment, created_at, seller_reply, user_id, order_id, photo_urls, helpful_count')
        .eq('store_id', id)
        .order('created_at', { ascending: false })
        .limit(20);
      // 5/11/2026 — Un guasto non è «nessuna recensione»: l'errore sale.
      if (error) throw error;

      const rows = (data ?? []) as Array<{
        id: string;
        rating: number;
        comment: string | null;
        created_at: string;
        seller_reply: string | null;
        user_id: string | null;
        order_id: string | null;
        photo_urls: unknown;
        helpful_count: number | null;
      }>;

      // Profili autore (nome) per le recensioni con user_id.
      // 31/10/2026 (migrazione 164) — I nomi si leggono dalla vista `nomi_pubblici`, non da
      // `profiles`: dopo la 161 quella lettura dava zero righe, l'errore si ignorava, e ogni
      // recensione era firmata «Cliente». Torna il nome di battesimo; un guasto va nei registri.
      const authorById = await fetchNomiPubblici(supabase, rows.map((r) => r.user_id));
      // Chi non ha un nome vero firma col nome pubblico (handle di chi ha acceso il profilo pubblico,
      // dalla rotta /api/profili-pubblici), come prima della 164; se manca anche quello, «Cliente».
      const senzaNome = rows.flatMap((r) => (r.user_id && !authorById.has(r.user_id) ? [{ owner_id: r.user_id }] : []));
      const handleById = new Map((await conAutoriPubblici(senzaNome)).map((a) => [a.owner_id, a.owner?.public_handle ?? null]));

      return rows.map((r) => ({
        id: r.id,
        rating: r.rating,
        comment: r.comment,
        created_at: r.created_at,
        seller_reply: r.seller_reply,
        user_id: r.user_id,
        order_id: r.order_id,
        // photo_urls è text[] nel DB ma il tipo generato dice `string` → cast sicuro.
        photo_urls: Array.isArray(r.photo_urls) ? (r.photo_urls as string[]) : null,
        helpful_count: typeof r.helpful_count === 'number' ? r.helpful_count : 0,
        author: r.user_id ? (authorById.get(r.user_id) ?? handleById.get(r.user_id) ?? null) : null,
      }));
    },
  });

  // 5/11/2026 — Media e totale veri, dal database: le 20 recensioni lette sopra sono solo l'elenco.
  const riepilogoQ = useQuery({
    queryKey: [...queryKeys.reviews.store(id), 'riepilogo'],
    queryFn: async (): Promise<{ media: number; totale: number } | null> => {
      const { data, error } = await supabase.rpc('store_review_stats', { p_store_ids: [id] });
      if (error) throw error;
      const riga = ((data ?? []) as { store_id: string; avg: number | string; count: number }[]).find((r) => r.store_id === id);
      return riga ? { media: Number(riga.avg), totale: Number(riga.count) } : { media: 0, totale: 0 };
    },
    staleTime: 60_000,
  });

  const promosQ = useQuery({
    queryKey: queryKeys.promotions.byStore(id),
    queryFn: async (): Promise<SectionPromo[]> => {
      const nowIso = new Date().toISOString();
      const { data } = await supabase
        .from('seller_promotions')
        .select('id, title, discount_percent, ends_at')
        .eq('seller_id', id)
        .eq('status', 'active')
        .lte('starts_at', nowIso)
        .gte('ends_at', nowIso)
        .order('discount_percent', { ascending: false });
      return (data ?? []) as SectionPromo[];
    },
  });

  const store = storeQ.data ?? null;
  const approved = Boolean(store?.store_name && store?.is_approved);
  const custom = normalizeCustomization(store?.store_customization);
  const accent = accentHex(custom);
  const socials = socialLinks(custom);
  const reviews = reviewsQ.data ?? [];
  const promos = promosQ.data ?? [];
  const site = sitoDelNegozio(store?.store_site);

  const ctx: SectionContext | null =
    store && approved
      ? {
          storeId: store.id,
          store: store as unknown as StoreContextRow,
          customization: custom,
          accent,
          reviews,
          riepilogoRecensioni: riepilogoQ.isError ? null : riepilogoQ.data ?? null,
          recensioniInErrore: reviewsQ.isError,
          promos,
          theme: site.theme,
          site,
        }
      : null;

  // 110 — `isError` e `refetch` non erano esposti: la pagina non aveva modo di
  // distinguere «questo negozio non esiste» da «non sono riuscita a chiederlo»,
  // e diceva sempre la prima.
  return {
    isLoading: storeQ.isLoading,
    isError: storeQ.isError,
    refetch: storeQ.refetch,
    store, approved, custom, accent, socials, reviews, promos, site, ctx,
  };
}
