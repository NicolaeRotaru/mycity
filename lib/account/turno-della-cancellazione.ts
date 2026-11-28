import type { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';

type Admin = ReturnType<typeof getAdminSupabase>;

/**
 * 28/11/2026 — CHI ANNULLAVA MENTRE GIRAVA LA NOTTE VENIVA CANCELLATO LO STESSO.
 *
 * Il giro notturno legge una volta la lista degli account da cancellare e poi li lavora uno alla
 * volta. Prima di ognuno rileggeva la richiesta, ma fra quella rilettura e la fine di
 * `cancellaAccount` (anonimizzazione, file, Stripe, `deleteUser`) passano dei secondi, e
 * l'annullo della persona («Annulla» nelle impostazioni) azzerava la richiesta senza guardare
 * niente: rispondeva «Richiesta annullata.» e un istante dopo l'account spariva. Irreversibile,
 * contro una volontà detta in tempo.
 *
 * Adesso le due cose si escludono, e a deciderlo è il database, non l'ordine in cui arrivano:
 *
 *  · il giro PRENDE IL TURNO dell'account prima dei passi irreversibili, con una scrittura sola e
 *    condizionata (`deletion_processing_at` = adesso, solo se sul profilo c'è ancora la richiesta
 *    letta nella lista e nessun altro giro ha un turno vivo). Se non torna la riga, l'account si salta;
 *  · l'annullo azzera la richiesta come prima, ma il guardiano del database
 *    (`la_cancellazione_in_corso_non_si_annulla`, migrazione onda3_R17_1) lo respinge finché il
 *    turno è vivo: la rotta risponde 409 con la frase giusta, mai «annullata» per un account che
 *    sta sparendo;
 *  · se la cancellazione non va a termine (un guasto, i contanti da versare) il giro LASCIA il
 *    turno, e la persona può annullare di nuovo. Un turno che nessuno lascia (la funzione fermata
 *    dalla piattaforma) scade da solo dopo `TURNO_VALIDO_MS`: un giro dura al massimo 300 secondi.
 *
 * Finché la migrazione non è applicata la colonna non c'è: il giro torna alla rilettura di prima
 * (`turno: 'senza_colonna'`) e l'annullo, senza guardiano, funziona come prima.
 */
export const TURNO_VALIDO_MS = 15 * 60_000;

/** Lo SQLSTATE del guardiano dell'annullo (object_in_use): la cancellazione ha il turno. */
export const CODICE_CANCELLAZIONE_IN_CORSO = '55006';

export type TurnoDellaCancellazione =
  /** Il turno è di questo giro: si può cancellare. `presa` serve per lasciarlo. */
  | { turno: 'preso'; presa: string }
  /** La persona ha annullato (o ha annullato e chiesto di nuovo): l'account si salta. */
  | { turno: 'annullata' }
  /** Un altro giro ha già il turno di questo account: lo lavora lui. */
  | { turno: 'altrove' }
  /** La colonna non c'è (migrazione da applicare): si fa come prima. */
  | { turno: 'senza_colonna' }
  /**
   * Il profilo non c'è più (l'ha già chiuso un'altra cancellazione): nessuno lo può annullare, si va
   * avanti come prima e `cancellaAccount` lo riconosce come già chiuso.
   */
  | { turno: 'senza_profilo' }
  /** Il database non ha risposto: senza turno non si tocca niente, ed è un guasto. */
  | { turno: 'guasto'; errore: string };

type ErroreDb = { code?: string; message?: string } | null | undefined;

/** La colonna del turno non c'è ancora: PostgREST (PGRST204) o Postgres (42703) col suo nome. */
export function colonnaDelTurnoMancante(e: ErroreDb): boolean {
  if (!e) return false;
  if (e.code === 'PGRST204' || e.code === '42703') return true;
  return /deletion_processing_at/.test(e.message ?? '') && /column|colonna|schema/i.test(e.message ?? '');
}

/** Il guardiano ha respinto l'annullo: la cancellazione di questo account è in corso adesso. */
export function eCancellazioneInCorso(e: ErroreDb): boolean {
  if (!e) return false;
  return e.code === CODICE_CANCELLAZIONE_IN_CORSO || /cancellazione in corso/i.test(e.message ?? '');
}

/**
 * Prende il turno della cancellazione di un account, in una scrittura sola. Non lancia mai.
 *
 * `chiestaIl` è la richiesta che il giro ha letto nella lista (`process_expired_deletions`, che decide
 * anche i 7 giorni): il turno si prende solo se sul profilo c'è ancora QUELLA richiesta. Una richiesta
 * annullata, o annullata e rifatta un attimo dopo, non è più quella: l'account si salta.
 */
export async function prendiIlTurno(
  admin: Admin,
  userId: string,
  chiestaIl: string | null,
  adesso: number = Date.now(),
): Promise<TurnoDellaCancellazione> {
  const presa = new Date(adesso).toISOString();
  const scaduto = new Date(adesso - TURNO_VALIDO_MS).toISOString();
  try {
    const scrittura = admin
      .from('profiles')
      .update({ deletion_processing_at: presa } as never)
      .eq('id', userId);
    const conLaRichiesta = chiestaIl
      ? scrittura.eq('deletion_requested_at', chiestaIl)
      : scrittura.not('deletion_requested_at', 'is', null);
    const { data, error } = await conLaRichiesta
      .or(`deletion_processing_at.is.null,deletion_processing_at.lt.${scaduto}`)
      .select('id');
    if (error) {
      if (colonnaDelTurnoMancante(error)) return { turno: 'senza_colonna' };
      logger.error('[cancellazione] turno non preso: il database non ha risposto', { userId, err: error.message });
      return { turno: 'guasto', errore: error.message };
    }
    if (Array.isArray(data) && data.length > 0) return { turno: 'preso', presa };
  } catch (e) {
    const errore = e instanceof Error ? e.message : 'errore';
    logger.error('[cancellazione] turno non preso', { userId, err: errore });
    return { turno: 'guasto', errore };
  }

  // Nessuna riga: o la richiesta letta non c'è più (annullata, o rifatta), o il turno ce l'ha un altro giro.
  try {
    const { data, error } = await admin
      .from('profiles')
      .select('deletion_requested_at')
      .eq('id', userId)
      .maybeSingle();
    // Non si sa perché il turno non è venuto: l'account si salta, la notte dopo si riprova.
    if (error) return { turno: 'altrove' };
    if (!data) return { turno: 'senza_profilo' };
    const richiesta = (data as { deletion_requested_at?: string | null }).deletion_requested_at ?? null;
    if (!richiesta) return { turno: 'annullata' };
    if (chiestaIl && Date.parse(richiesta) !== Date.parse(chiestaIl)) return { turno: 'annullata' };
    return { turno: 'altrove' };
  } catch {
    return { turno: 'altrove' };
  }
}

/**
 * Lascia il turno preso con `presa`: la cancellazione non è andata a termine e l'account resta.
 * Solo se il turno è ancora quello di questo giro. Non lancia: un turno non lasciato scade da solo.
 */
export async function lasciaIlTurno(admin: Admin, userId: string, presa: string): Promise<void> {
  try {
    const { error } = await admin
      .from('profiles')
      .update({ deletion_processing_at: null } as never)
      .eq('id', userId)
      .eq('deletion_processing_at', presa);
    if (error) logger.warn('[cancellazione] turno non lasciato: scade da solo', { userId, err: error.message });
  } catch (e) {
    logger.warn('[cancellazione] turno non lasciato: scade da solo', { userId, err: e instanceof Error ? e.message : 'errore' });
  }
}
