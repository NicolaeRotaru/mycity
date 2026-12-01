import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { COMMISSIONE_PERCENTO } from '@/app/seller/earnings/commissione';
import { ABBONAMENTI, type Abbonamento } from './preventivo';

/**
 * SOLO MYCITY, GRATIS — 1/12/2026.
 *
 * Nicola, 1/12 verso le 17:05: «My City è gratuita, sono i servizi che offriamo a avere dei costi»; «noi adesso
 * andremo ad inserire tutte le attività dentro My City, essendo gratuita è più facile inserirle»; «bisogna
 * aggiungere nella pagina del venditore anche questa funzionalità in cui si può inserire solamente il negozio dentro
 * My City senza dover offrire i servizi». Alla domanda se il titolare di un negozio così entra e vende: «Sì, entra
 * e vende» (1/12, verso le 17:40).
 *
 * COME FUNZIONA, senza migrazioni nuove:
 *  · l'agente sceglie «Solo MyCity» al posto di un abbonamento (app/api/agente/aggiungi): il negozio nasce come gli
 *    altri, col suo link, ma nessun abbonamento si sblocca e nessun servizio va a SDG;
 *  · il segno è `profiles.visibile_senza_abbonamento` (migrazione 709): la regola della vetrina
 *    `negozio_in_vetrina` mostra un negozio approvato da Nicola se ha quel segno O un abbonamento attivo. Prima lo
 *    avevano solo i negozi online prima della modalità demo; ora anche quelli entrati gratis;
 *  · il titolare apre il link, trova «Solo MyCity» già segnato, conferma ed entra nella sua pagina (la conferma
 *    passa da app/api/preventivo/[codice]/accetta): niente visita di SDG, niente ordine di servizio, niente cassa;
 *  · Nicola approva il negozio come sempre; da lì si vede sul marketplace e vende col 10% (`pricing.commissione`).
 *
 * Il listino resta com'è: chi vuole i servizi sceglie Base, Business o Premium, anche dallo stesso link.
 */

export const SOLO_MYCITY = 'gratis' as const;
export type SoloMyCity = typeof SOLO_MYCITY;
/** Come si entra su MyCity: uno dei tre abbonamenti, o solo il negozio, gratis. */
export type SceltaIngresso = Abbonamento | SoloMyCity;
export const SCELTE_INGRESSO = [...ABBONAMENTI, SOLO_MYCITY] as const;

export const NOME_SOLO_MYCITY = 'Solo MyCity';
/** La percentuale si legge da un posto solo (app/seller/earnings/commissione.ts): mai scritta a mano. */
export const PERCENTO_SUL_VENDUTO = `${COMMISSIONE_PERCENTO}%`;
export const SPIEGAZIONE_SOLO_MYCITY = `gratis, senza servizi: vende col ${PERCENTO_SUL_VENDUTO}`;

export const eSoloMyCity = (v: unknown): v is SoloMyCity => v === SOLO_MYCITY;

/**
 * L'agente ha scelto «Solo MyCity»: il negozio si vedrà anche senza abbonamento (dopo l'approvazione di Nicola),
 * e il link del preventivo si apre su «Solo MyCity» e non su una fascia scelta prima. Vero se tutte e due le
 * scritture sono riuscite. Non lancia mai.
 */
export async function segnaSoloMyCity(admin: SupabaseClient, idAttivita: string): Promise<boolean> {
  try {
    const profilo = await admin.from('profiles').update({ visibile_senza_abbonamento: true }).eq('id', idAttivita);
    if (profilo.error) logger.error('[solo-mycity] segno sul profilo non scritto: il negozio resterebbe in demo', { idAttivita, message: profilo.error.message });
    const preventivo = await admin.from('preventivi_con_codice').update({ fascia_scelta: null }).eq('seller_id', idAttivita).eq('stato', 'aperto');
    if (preventivo.error) logger.warn('[solo-mycity] fascia di prima non tolta dal preventivo', { idAttivita, message: preventivo.error.message });
    return !profilo.error && !preventivo.error;
  } catch (e) {
    logger.error('[solo-mycity] scrittura non riuscita', { idAttivita, errore: String(e) });
    return false;
  }
}

/** Il negozio entra gratis? Una lettura caduta (o la colonna della 709 che non c'è) vale «no»: si torna agli abbonamenti. */
export async function entraGratis(admin: SupabaseClient, idAttivita: string): Promise<boolean> {
  try {
    const { data, error } = await admin.from('profiles').select('visibile_senza_abbonamento').eq('id', idAttivita).maybeSingle();
    if (error) return false;
    return (data as { visibile_senza_abbonamento?: unknown } | null)?.visibile_senza_abbonamento === true;
  } catch {
    return false;
  }
}
