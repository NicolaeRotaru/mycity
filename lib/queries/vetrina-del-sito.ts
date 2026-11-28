import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeBranding, type Branding } from '@/lib/site-branding';
import { ciSonoPromoAttive } from '@/lib/queries/promo-attive';
import { logger } from '@/lib/logger';

/**
 * IL MARCHIO DEL SITO E «CI SONO PROMOZIONI?», LETTI UNA VOLTA PER TUTTI.
 *
 * 28/11/2026 (onda 3, R16-003) — A ogni pagina aperta da zero il browser di ogni visitatore chiedeva
 * direttamente a Supabase due cose identiche per tutti: il marchio (site_settings.branding, per la
 * barra annunci, il logo e il piede) e se c'è almeno una promozione attiva (per la striscia in cima).
 * Le letture crescevano col numero di visite, non con gli ordini: cento curiosi nello stesso minuto
 * erano duecento letture per le stesse due risposte. È l'incoerenza che lib/queries/cache-pubblica.ts
 * dice di voler evitare, già risolta per le categorie (/api/catalogo/categorie).
 *
 * Adesso passano da una rotta pubblica, `/api/catalogo/vetrina`, con le intestazioni del catalogo
 * (sessanta secondi, più il ripiego): la rete davanti al sito la riusa per tutti. Nel browser marchio
 * e striscia fanno UNA richiesta sola per pagina (`chiediVetrinaDelSito`), e se la rotta non risponde
 * si legge come prima, dal database: una cache è un'ottimizzazione, il giorno che si rompe il sito
 * deve tornare lento, non rotto.
 *
 * Niente di personale qui dentro: nessun cookie, nessuna sessione. È la condizione per la cache
 * condivisa, e va riletta ogni volta che si aggiunge un campo a questa risposta.
 */

export const PERCORSO_VETRINA_DEL_SITO = '/api/catalogo/vetrina';

export type VetrinaDelSito = { branding: Branding; ciSonoPromo: boolean };

/** Il marchio letto dal database. Un errore sale: nel browser resta il marchio di serie, la rotta non mette in cache niente. */
export async function leggiMarchio(supa: SupabaseClient): Promise<Branding> {
  const { data, error } = await supa.from('site_settings').select('branding').eq('id', 1).maybeSingle();
  if (error) throw error;
  return normalizeBranding((data as { branding?: unknown } | null)?.branding);
}

/** Sul server (la rotta): tutte e due le letture, e nessuna risposta se una cade. */
export async function leggiVetrinaDelSito(supa: SupabaseClient, adesso = new Date()): Promise<VetrinaDelSito> {
  const [branding, ciSonoPromo] = await Promise.all([
    leggiMarchio(supa),
    ciSonoPromoAttive(supa, adesso, { severa: true }),
  ]);
  return { branding, ciSonoPromo };
}

/** Quello che arriva dalla rete si ricontrolla: un marchio storto torna quello di serie. */
function vetrinaRicevuta(corpo: unknown): VetrinaDelSito | null {
  if (!corpo || typeof corpo !== 'object') return null;
  const c = corpo as { branding?: unknown; ciSonoPromo?: unknown };
  if (typeof c.ciSonoPromo !== 'boolean' || !c.branding) return null;
  return { branding: normalizeBranding(c.branding), ciSonoPromo: c.ciSonoPromo };
}

let richiestaInCorso: Promise<VetrinaDelSito | null> | null = null;

/**
 * Nel browser: la vetrina dalla rotta in cache, una richiesta sola anche se la chiedono marchio e
 * striscia insieme. `null` se la rotta non risponde: chi chiama legge dal database come prima.
 */
export function chiediVetrinaDelSito(): Promise<VetrinaDelSito | null> {
  if (richiestaInCorso) return richiestaInCorso;
  const richiesta = (async () => {
    try {
      const risposta = await fetch(PERCORSO_VETRINA_DEL_SITO);
      if (risposta.ok) {
        const vetrina = vetrinaRicevuta(await risposta.json());
        if (vetrina) return vetrina;
      }
      logger.warn('[vetrina] la rotta in cache non ha dato la vetrina: leggo dal database', { stato: risposta.status });
    } catch (e) {
      logger.warn('[vetrina] la rotta in cache non risponde: leggo dal database', e);
    }
    return null;
  })();
  richiestaInCorso = richiesta;
  // Finita la richiesta, la prossima lettura (fra cinque minuti, o dopo un salvataggio) riparte da capo.
  void richiesta.finally(() => {
    if (richiestaInCorso === richiesta) richiestaInCorso = null;
  });
  return richiesta;
}
