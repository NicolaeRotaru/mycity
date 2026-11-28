import { creaClientAnonimo } from '@/lib/supabase/anonimo';
import { leggiVetrinaDelSito } from '@/lib/queries/vetrina-del-sito';
import { rispostaCatalogoNonRiuscita, rispostaCatalogoPubblico } from '@/lib/queries/cache-pubblica';
import { logger } from '@/lib/logger';

/**
 * IL MARCHIO DEL SITO E «CI SONO PROMOZIONI?», UGUALI PER TUTTI, LETTI UNA VOLTA PER TUTTI.
 *
 * 28/11/2026 (onda 3, R16-003) — Vedi lib/queries/vetrina-del-sito.ts: barra annunci, logo, piede e
 * striscia delle promozioni li chiedeva ogni browser a ogni pagina, direttamente al database. Qui la
 * lettura passa dal server e la risposta esce con le intestazioni del catalogo (sessanta secondi più
 * il ripiego, lib/queries/cache-pubblica.ts): la rete davanti al sito la riusa per tutti.
 *
 * Niente di personale: nessun cookie, nessuna sessione, client anonimo. Se una delle due letture
 * cade si risponde «non riuscita», senza cache: chi chiama legge dal database come prima.
 */
export async function GET(): Promise<Response> {
  try {
    return rispostaCatalogoPubblico(await leggiVetrinaDelSito(creaClientAnonimo()));
  } catch (e) {
    logger.warn('[api/catalogo/vetrina] lettura non riuscita', e);
    return rispostaCatalogoNonRiuscita();
  }
}
