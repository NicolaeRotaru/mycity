import type { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { tabellaNonAncoraCreata } from '@/lib/digitalizzazione/tabella-mancante';

/**
 * IL SITO DEL PULSANTE CONTA COME SITO DEL NEGOZIO — settimo, ottavo e nono collaudo, 10/12/2026.
 *
 * Il pulsante «Genera il mio sito» (migrazione 999zt) mette online un sito del negozio. Il sesto giro lo contava solo
 * sulla pagina «Sito web» del negozio gratis. Le altre schermate continuavano a dire «non hai ancora un sito»:
 * - il link pubblico del preventivo;
 * - la stessa pagina per chi è abbonato;
 * - «La tua attività su 12 voci» in dashboard;
 * - il primo numero dell'Analisi.
 * Adesso tutte leggono la stessa risposta, calcolata qui.
 *
 * DECISIONE DI NICOLA, 10/12/2026 alle 22:10: il sito del pulsante conta come «il negozio ha un sito» dappertutto,
 * preventivo e offerta compresi (la fascia consigliata resta calcolata com'era). Prima c'era un
 * interruttore per spegnerlo (lib/agenzia/sito-del-pulsante-interruttore.ts, ottavo collaudo): non serve più, e con
 * lui sono spariti i rami che esistevano solo a interruttore spento.
 *
 * Nono collaudo (G-1): l'unica prova del sito del pulsante è la riga del negozio nel database. Un indirizzo
 * `/sito/…` scritto in «I tuoi canali» non basta: può essere il sito di un altro negozio, o di un ordine.
 *
 * Fuori da qui esce solo il sì o il no: mai l'indirizzo del sito né lo stato della corsa (il link pubblico è
 * aperto a chiunque abbia il codice).
 */

type Admin = ReturnType<typeof getAdminSupabase>;

/**
 * Ottavo collaudo (A2) — «SITO ONLINE» HA UNA DEFINIZIONE SOLA: la prima pagina c'è, col suo percorso.
 *
 * Prima ce n'erano due. Il preventivo contava un sito con la riga piena anche senza pagine. Il riquadro e /sito
 * volevano almeno una pagina. Un sito senza pagine diventava «ce l'hai già» per il preventivo e «nessun sito» per il
 * riquadro, e /sito rispondeva «non c'è».
 *
 * La stessa regola, scritta per il database, è `sito->pagine->0->>percorso IS NOT NULL` (vedi `haIlSitoDelPulsante`).
 * Le due forme dicono la stessa cosa in tutti i casi, provati su Postgres: senza sito, senza `pagine`, `pagine` che
 * è un testo o un oggetto, elenco vuoto, `[null]`, prima pagina senza percorso, prima pagina col percorso. Il «come
 * c'è» conta: Postgres tratta un valore semplice come un elenco di un elemento, quindi «la prima pagina c'è» da sola
 * non bastava. Ogni sito salvato ha la prima pagina col percorso «/» (`sitoDallaRisposta` lo controlla).
 */
export function haLePagine(sito: unknown): boolean {
  const pagine = sito && typeof sito === 'object' ? (sito as { pagine?: unknown }).pagine : undefined;
  if (!Array.isArray(pagine)) return false;
  const prima = pagine[0] as { percorso?: unknown } | null | undefined;
  return !!prima && typeof prima === 'object' && prima.percorso !== undefined && prima.percorso !== null;
}

/**
 * Il negozio ha online un sito fatto col pulsante? Conta solo se il sito ha le pagine (`haLePagine`): la prima corsa
 * ancora in preparazione no; una corsa nuova con il sito di prima ancora online sì. Si legge solo il codice del
 * negozio, non il sito (che pesa fino a 200 KB): il filtro sulla prima pagina lo fa il database.
 *
 * La tabella che non c'è ancora vale «no»: senza la migrazione nessun sito del pulsante esiste.
 * Decimo collaudo (B m-3): una lettura caduta per un altro motivo vale `null`, «non lo so». Prima valeva «no», e le
 * schermate si contraddicevano: la pagina «Sito web» (che legge il riquadro da sé) diceva «ce l'hai già», le altre
 * tre «non hai un sito». Chi la usa (il preventivo) non risponde, come quando non legge i prodotti.
 */
export async function haIlSitoDelPulsante(admin: Admin, sellerId: string): Promise<boolean | null> {
  const r = await admin.from('siti_dal_pulsante').select('seller_id').eq('seller_id', sellerId).not('sito->pagine->0->>percorso', 'is', null).maybeSingle();
  if (r.error && tabellaNonAncoraCreata(r.error)) return false;
  if (r.error) {
    logger.warn('[sito-del-pulsante] non so se il negozio ha il sito del pulsante', { sellerId, message: r.error.message, code: (r.error as { code?: string }).code ?? null });
    return null;
  }
  return !!r.data;
}

/**
 * Gli indirizzi nostri scritti come «sito» (la vetrina, un sito fatto da noi): la domanda sola sta in
 * lib/agenzia/indirizzi-nostri.ts. Qui si ripete per chi la cercava in questo file.
 */
export { cheIndirizzoNostro, eUnIndirizzoNostro, eUnIndirizzoDeiNostriSiti, eUnaPaginaDelMarketplace, sitoScrittoSuo, senzaIlNostroSito } from './indirizzi-nostri';
