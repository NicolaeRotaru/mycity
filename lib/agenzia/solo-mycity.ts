import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { colonnaNonTrovata, type ErroreDatabase } from '@/lib/db/migrazione-148';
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
 *  · il segno è `profiles.visibile_senza_abbonamento` (migrazione 709). Prima lo avevano solo i negozi online prima
 *    della modalità demo; dall'1/12 anche quelli entrati gratis. La regola della vetrina `negozio_in_vetrina` oggi
 *    (migrazione 999zm) mostra un negozio approvato da Nicola, non archiviato (999zi) e non segnato «solo i servizi»
 *    (`su_mycity` falso), se è su MyCity per scelta (`su_mycity` vero), o ha quel segno, o ha un abbonamento ai
 *    servizi in corso (attivo o con un pagamento in ritardo);
 *  · il titolare apre il link, trova «Solo MyCity» già segnato, conferma ed entra nella sua pagina (la conferma
 *    passa da app/api/preventivo/[codice]/accetta): niente visita di SDG, niente ordine di servizio, niente cassa;
 *  · Nicola approva il negozio come sempre; da lì si vede sul marketplace e vende col 10% (`pricing.commissione`).
 *
 * Il listino resta com'è: chi vuole i servizi sceglie Base, Business o Premium, anche dallo stesso link.
 *
 * 2/12/2026 — MyCity e servizi non si escludono: su MyCity sì o no è una scelta a sé (`segnaSuMyCity` qui sotto,
 * lib/agenzia/scelte-del-venditore.ts). «Solo MyCity» resta il nome di chi sta su MyCity senza abbonamento.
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
 * 2/12/2026 — Nicola: «si può selezionare MyCity o i servizi, ma uno non esclude l'altro» (lib/agenzia/scelte-del-venditore.ts).
 * Su MyCity sì o no è una scelta a sé, scritta sul profilo in `su_mycity` (migrazione 999zm): vero = sul marketplace,
 * falso = solo i servizi (non si vede nemmeno con un abbonamento), vuoto = nessuno l'ha detto.
 *
 * `visibile_senza_abbonamento` (709) NON vuol dire «sì»: apre anche la scheda del cliente e la pagella, che sono a
 * pagamento (lib/agenzia/scheda-dopo-abbonamento.ts). Il collaudo del 2/12 l'ha visto: scritto per ogni «sì» con
 * abbonamento, le apriva prima del pagamento e le lasciava aperte dopo un «Ferma». Quindi si scrive come l'1/12:
 *  · sì, senza abbonamento («Solo MyCity») → `su_mycity` vero e `visibile_senza_abbonamento` vero;
 *  · sì, con un abbonamento → solo `su_mycity` vero: scheda e pagella le apre il pagamento;
 *  · no → `su_mycity` falso e `visibile_senza_abbonamento` falso.
 * Il segno lo scrive l'agente quando preme «Sì, aggiungi», o il titolare dal link se il venditore l'aveva lasciato
 * vuoto. Vero se è scritto. Non lancia mai.
 *
 * Senza la 999zm nel database: il «sì» senza abbonamento si scrive come l'1/12; il «sì» con l'abbonamento non ha niente
 * da scrivere (il negozio si vede finché l'abbonamento è in corso, come prima); il «no» non si può scrivere (falso). Le
 * rotte il «no» lo rifiutano prima, con `colonnaSuMyCityPresente`.
 */
export async function segnaSuMyCity(
  admin: SupabaseClient,
  idAttivita: string,
  suMyCity: boolean,
  { conAbbonamento }: { conAbbonamento: boolean },
): Promise<boolean> {
  const visibile = suMyCity ? (conAbbonamento ? {} : { visibile_senza_abbonamento: true }) : { visibile_senza_abbonamento: false };
  try {
    const intero = await admin.from('profiles').update({ su_mycity: suMyCity, ...visibile }).eq('id', idAttivita);
    if (!intero.error) return true;
    if (!colonnaSuMyCityMancante(intero.error)) {
      logger.error('[solo-mycity] scelta su MyCity non scritta sul profilo', { idAttivita, suMyCity, message: intero.error.message });
      return false;
    }
    if (!suMyCity) {
      logger.warn('[solo-mycity] «non su MyCity» non scritto: manca la migrazione 999zm', { idAttivita });
      return false;
    }
    if (conAbbonamento) return true;
    const solo = await admin.from('profiles').update(visibile).eq('id', idAttivita);
    if (solo.error) logger.error('[solo-mycity] scelta su MyCity non scritta sul profilo', { idAttivita, suMyCity, message: solo.error.message });
    return !solo.error;
  } catch (e) {
    logger.error('[solo-mycity] scrittura non riuscita', { idAttivita, errore: String(e) });
    return false;
  }
}

/**
 * La colonna della 999zm non c'è ancora (PostgREST o Postgres). È il controllo comune (lib/db/migrazione-148.ts), non
 * una copia: un PGRST204 conta solo se nomina `su_mycity`. Uno su un'altra colonna (`visibile_senza_abbonamento`) è un
 * altro guasto, e il registro deve dire quello, non «manca la 999zm».
 */
function colonnaSuMyCityMancante(e: ErroreDatabase): boolean {
  return colonnaNonTrovata(e, ['su_mycity']);
}

/**
 * C'è la colonna `su_mycity` (999zm)? Senza, «No, solo i servizi» non si può scrivere, e chi chiama lo rifiuta prima
 * di iscrivere o confermare: meglio un no detto subito che un «no» che sul link diventa «sì» (collaudo del 2/12).
 * Una lettura caduta per un altro motivo non blocca: vale «sì», e se poi la scrittura non riesce, l'avviso lo dice.
 */
export async function colonnaSuMyCityPresente(admin: SupabaseClient): Promise<boolean> {
  try {
    const r = await admin.from('profiles').select('su_mycity').limit(1);
    return !(r?.error && colonnaSuMyCityMancante(r.error));
  } catch {
    return true;
  }
}

/** Cosa dice il profilo su MyCity, e se si è potuto leggere. */
export type SceltaMyCityLetta = {
  /** `true` sul marketplace, `false` solo i servizi, `null` nessuno l'ha detto (modulo 12, preventivi di prima del 2/12). */
  suMyCity: boolean | null;
  /** Falso se la lettura è caduta: chi controlla non deve fidarsi del `null`. */
  letta: boolean;
  /** Falso se manca la colonna della 999zm: il «no» non si può scrivere. */
  colonna: boolean;
};

/**
 * Legge `su_mycity`; se è vuoto, `visibile_senza_abbonamento` vero vale «sì» (entrato gratis dall'1/12, o online da
 * prima della modalità demo). Senza la 999zm legge solo quello.
 */
export async function leggiSceltaMyCity(admin: SupabaseClient, idAttivita: string): Promise<SceltaMyCityLetta> {
  try {
    const intero = await admin.from('profiles').select('visibile_senza_abbonamento, su_mycity').eq('id', idAttivita).maybeSingle();
    let riga = intero.data as { visibile_senza_abbonamento?: unknown; su_mycity?: unknown } | null;
    let colonna = true;
    if (intero.error) {
      if (!colonnaSuMyCityMancante(intero.error)) return { suMyCity: null, letta: false, colonna: true };
      colonna = false;
      const solo = await admin.from('profiles').select('visibile_senza_abbonamento').eq('id', idAttivita).maybeSingle();
      if (solo.error) return { suMyCity: null, letta: false, colonna };
      riga = solo.data as { visibile_senza_abbonamento?: unknown } | null;
    }
    if (riga?.su_mycity === true || riga?.su_mycity === false) return { suMyCity: riga.su_mycity, letta: true, colonna };
    return { suMyCity: riga?.visibile_senza_abbonamento === true ? true : null, letta: true, colonna };
  } catch {
    return { suMyCity: null, letta: false, colonna: true };
  }
}
