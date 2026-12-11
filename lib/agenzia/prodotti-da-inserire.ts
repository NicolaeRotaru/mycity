import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { logger } from '@/lib/logger';
import { colonnaNonTrovata } from '@/lib/db/migrazione-148';

/**
 * I PRODOTTI DA INSERIRE NELLA VETRINA — 3/12/2026.
 *
 * Nicola, 3/12: quando un cliente prende l'appuntamento per entrare «Solo MyCity», gli serve «una voce dentro il
 * menu che apre una pagina che mi permette di inserire i prodotti dei clienti dentro la loro vetrina», e prima ancora
 * «un modo per recuperare i dati per capire quanti prodotti e la fascia oraria con i giorni in cui posso andare dal
 * cliente».
 *
 * COME FUNZIONA:
 *  · nel link del preventivo, chi sceglie «Solo MyCity» risponde a tre domande da un tocco: quanti prodotti, più o
 *    meno; in che giorni si può passare; in che momento della giornata. Vanno sul preventivo (migrazione 999zn);
 *  · Admin → «Prodotti da inserire» elenca i negozi entrati così, con l'appuntamento, le risposte e quanti prodotti
 *    sono già in vetrina; da lì si apre il modulo del prodotto col negozio già scelto. Se il titolare ha risposto al
 *    telefono, Nicola corregge le risposte dalla stessa pagina.
 * Senza la 999zn nel database il titolare entra lo stesso: le risposte arrivano a Nicola nell'avviso.
 * Giorni e momenti sono una scelta dell'AD, da confermare con Nicola: si cambiano in queste costanti.
 */

export const QUANTI_PRODOTTI = ['fino-20', '21-50', '51-100', 'oltre-100'] as const;
export type QuantiProdotti = (typeof QUANTI_PRODOTTI)[number];
export const NOMI_QUANTI: Record<QuantiProdotti, string> = {
  'fino-20': 'Fino a 20',
  '21-50': 'Da 21 a 50',
  '51-100': 'Da 51 a 100',
  'oltre-100': 'Più di 100',
};

/** La domenica no, come per l'appuntamento (lib/agenzia/visita-sdg.ts). */
export const GIORNI_SETTIMANA = ['lun', 'mar', 'mer', 'gio', 'ven', 'sab'] as const;
export type GiornoSettimana = (typeof GIORNI_SETTIMANA)[number];
export const NOMI_GIORNI: Record<GiornoSettimana, string> = { lun: 'Lunedì', mar: 'Martedì', mer: 'Mercoledì', gio: 'Giovedì', ven: 'Venerdì', sab: 'Sabato' };

export const MOMENTI = ['mattina', 'pomeriggio', 'sera'] as const;
export type Momento = (typeof MOMENTI)[number];
export const NOMI_MOMENTI: Record<Momento, string> = { mattina: 'Mattina, 9–12', pomeriggio: 'Pomeriggio, 14–17', sera: 'Sera, 17–20' };

/** Le tre risposte, come arrivano dal link o da Admin. Doppioni tolti; l'ordine è quello della settimana. */
export const Disponibilita = z
  .object({
    prodotti: z.enum(QUANTI_PRODOTTI, { message: 'Dicci più o meno quanti prodotti vuoi mettere online.' }),
    giorni: z.array(z.enum(GIORNI_SETTIMANA, { message: 'Un giorno non è fra quelli previsti.' })).min(1, 'Scegli almeno un giorno in cui possiamo passare.').max(12),
    momenti: z.array(z.enum(MOMENTI, { message: 'Un momento della giornata non è fra quelli previsti.' })).min(1, 'Scegli almeno un momento della giornata.').max(6),
  })
  .transform((d) => ({
    prodotti: d.prodotti,
    giorni: GIORNI_SETTIMANA.filter((g) => d.giorni.includes(g)),
    momenti: MOMENTI.filter((m) => d.momenti.includes(m)),
  }));
export type Disponibilita = z.output<typeof Disponibilita>;

/** «Fino a 20 prodotti · lunedì, mercoledì · mattina, 9–12»: per l'avviso a Nicola e per la pagina. */
export function scriviDisponibilita(d: Disponibilita): string {
  const giorni = d.giorni.map((g) => NOMI_GIORNI[g].toLowerCase()).join(', ');
  const momenti = d.momenti.map((m) => NOMI_MOMENTI[m].toLowerCase()).join(' o ');
  return `${NOMI_QUANTI[d.prodotti]} prodotti · ${giorni} · ${momenti}`;
}

/** Le colonne della 999zn, lette dal database: una riga con valori fuori elenco vale «non risposto». */
export function leggiDisponibilita(riga: { prodotti_stimati?: unknown; giorni_disponibili?: unknown; momenti_disponibili?: unknown } | null | undefined): Disponibilita | null {
  if (!riga) return null;
  const esito = Disponibilita.safeParse({ prodotti: riga.prodotti_stimati, giorni: riga.giorni_disponibili, momenti: riga.momenti_disponibili });
  return esito.success ? esito.data : null;
}

/** Perché il salvataggio delle risposte è riuscito o no. */
export type EsitoSalvataggio = 'ok' | 'migrazione' | 'nessun-preventivo' | 'guasto';

/**
 * Salva le risposte sul preventivo del negozio. Vero se scritte; non lancia mai.
 * Chi vuole il perché di un fallimento passa `perche`: riceve 'migrazione' solo se le colonne della 999zn mancano,
 * 'nessun-preventivo' se il negozio non ha un preventivo da aggiornare (zero righe), 'guasto' per ogni altro errore
 * (database o eccezione). Migrazione e guasto vanno nel logger come errori (arrivano a Sentry); «nessun preventivo»
 * come avviso.
 */
export async function salvaDisponibilita(
  admin: SupabaseClient,
  sellerId: string,
  d: Disponibilita,
  perche?: (esito: EsitoSalvataggio) => void,
): Promise<boolean> {
  const esito = await scrivi(admin, sellerId, d);
  perche?.(esito);
  return esito === 'ok';
}

async function scrivi(admin: SupabaseClient, sellerId: string, d: Disponibilita): Promise<EsitoSalvataggio> {
  try {
    const { data, error } = await admin
      .from('preventivi_con_codice')
      .update({ prodotti_stimati: d.prodotti, giorni_disponibili: d.giorni, momenti_disponibili: d.momenti })
      .eq('seller_id', sellerId)
      .select('seller_id');
    if (error) {
      if (colonnaNonTrovata(error, ['prodotti_stimati', 'giorni_disponibili', 'momenti_disponibili'])) {
        logger.error('[prodotti-da-inserire] risposte non salvate: manca la migrazione 999zn', { sellerId, message: error.message });
        return 'migrazione';
      }
      logger.error('[prodotti-da-inserire] risposte non salvate: guasto del database', { sellerId, message: error.message });
      return 'guasto';
    }
    if ((data ?? []).length === 0) {
      logger.warn('[prodotti-da-inserire] risposte non salvate: il negozio non ha un preventivo', { sellerId });
      return 'nessun-preventivo';
    }
    return 'ok';
  } catch (e) {
    logger.error('[prodotti-da-inserire] scrittura non riuscita', { sellerId, errore: String(e) });
    return 'guasto';
  }
}
