'use client';

import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase/client';
import { queryKeys } from '@/lib/queries/keys';
import { normalizeBranding, type Branding } from '@/lib/site-branding';
import { chiediVetrinaDelSito, leggiMarchio } from '@/lib/queries/vetrina-del-sito';

/**
 * Branding globale (barra annunci, wordmark, footer) letto da site_settings.branding
 * (SELECT pubblica). Cache condivisa: Navbar, PromoTicker e Footer usano la stessa
 * queryKey → una sola fetch. Fallback ai default (testi attuali) finché la riga non
 * esiste / non è caricata.
 *
 * 28/11/2026 (onda 3, R16-003) — La lettura passa dalla rotta in cache /api/catalogo/vetrina, uguale
 * per tutti e insieme a «ci sono promozioni?» (una richiesta sola per pagina): prima ogni visitatore la
 * chiedeva al database. Se la rotta non risponde si legge dal database come prima.
 */
export function useBranding(): Branding {
  const { data } = useQuery({
    queryKey: queryKeys.branding.public,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<Branding> => {
      const vetrina = await chiediVetrinaDelSito();
      if (vetrina) return vetrina.branding;
      return leggiMarchio(supabase);
    },
  });
  return data ?? normalizeBranding(null);
}
