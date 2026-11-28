import type { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';

/**
 * 28/11/2026 (onda 3, R14-005) — LA PAUSA DEL CARRELLO DA DIVIDERE, IN UN FILE CHE NON IMPORTA IL SITO.
 *
 * La costante della pausa stava in lib/stripe/webhook/rimborsi-da-fuori.ts e la domanda «il carrello
 * aspetta la divisione?» in lib/stripe/rimborsi-da-dividere.ts. I bonifici (lib/stripe/payout.ts)
 * chiedevano la seconda, che importava la prima, che importa i bonifici (`reverseOrderTransfer`): un
 * giro di import passato per il denaro dei negozi. Reggeva perché la costante era letta nello stesso
 * file che la definisce; spostata dentro il giro, poteva arrivare `undefined` al caricamento, e un
 * filtro dei bonifici con `undefined` non filtra più. Adesso stanno qui, senza import del sito (solo il
 * registro e un tipo): i tre file la prendono da qui, e i vecchi nomi restano riesportati dove erano.
 */

/**
 * Valore di `internal_dispute_status` che ferma il giro dei bonifici: il giro
 * paga solo gli ordini con quel campo vuoto o 'RESOLVED'. Si toglie dal
 * pannello (Ordini → «Rimborsi dal cruscotto da dividere»): chi amministra
 * scrive la parte di ciascun ordine, `registraSullOrdine` la registra con la
 * stessa contabilità di un ordine solo, e quando tutte le parti sono scritte la
 * divisione toglie la pausa a tutto il carrello con una scrittura sola.
 */
export const PAUSA_RIMBORSO_DA_DIVIDERE = 'RIMBORSO_DA_RIPARTIRE';

/**
 * Il pagamento ha un rimborso dal cruscotto che aspetta ancora di essere
 * diviso fra i negozi? Lo dice la pausa su uno qualunque dei suoi ordini.
 */
export function aspettaLaDivisione(ordini: ReadonlyArray<{ internal_dispute_status?: string | null }>): boolean {
  return ordini.some((o) => o.internal_dispute_status === PAUSA_RIMBORSO_DA_DIVIDERE);
}

/** Il minimo che serve per leggere gli ordini: così una prova può passarne uno finto. */
type LettoreDegliOrdini = Pick<ReturnType<typeof getAdminSupabase>, 'from'>;

/**
 * 16/10/2026 (riesame del lotto) — PRIMA SI DIVIDE, POI SI ANNULLA.
 *
 * Su un carrello di più negozi il rimborso fatto dal cruscotto non è scritto su
 * nessun ordine finché qualcuno non lo divide: per l'annullo l'ordine risultava
 * «pagato e mai rimborsato», e si chiedeva a Stripe il lordo intero. Un caso:
 * Pane Quotidiano 27,90 € e un fioraio 30,00 € sullo stesso pagamento, 3 € di
 * focaccia resi dal cruscotto, poi Pane Quotidiano non accetta. Il giro lo
 * annullava chiedendo 27,90 €, Stripe li dava (sul pagamento ne restavano
 * 54,90), e il cliente riceveva 30,90 € per un ordine da 27,90. Poi i 3 € da
 * dividere si potevano mettere solo sul fioraio, che non c'entrava.
 *
 * Quanto rendere all'annullo si sa solo a divisione fatta: fino ad allora chi
 * annulla con la carta su quel pagamento aspetta.
 *
 * Si guarda prima la pausa dell'ordine stesso (letta con l'ordine), poi quella
 * degli altri ordini dello stesso pagamento: un ordine con un altro stato (un
 * reclamo) non riceve la pausa, ma i soldi da dividere possono essere suoi. Se
 * il database non risponde alla seconda domanda, vale la prima: la pausa la
 * mette il webhook su tutti gli ordini pagabili del carrello insieme.
 */
export async function ilCarrelloAspettaLaDivisione(
  admin: LettoreDegliOrdini,
  ordine: { id: string; stripe_payment_intent?: string | null; internal_dispute_status?: string | null },
): Promise<boolean> {
  if (aspettaLaDivisione([ordine])) return true;
  if (!ordine.stripe_payment_intent) return false;
  try {
    const { data, error } = await admin
      .from('orders')
      .select('id, internal_dispute_status')
      .eq('stripe_payment_intent', ordine.stripe_payment_intent)
      .eq('internal_dispute_status', PAUSA_RIMBORSO_DA_DIVIDERE)
      .limit(1);
    if (error) throw new Error(error.message);
    return aspettaLaDivisione((data ?? []) as Array<{ internal_dispute_status?: string | null }>);
  } catch (err) {
    logger.warn('[rimborso da dividere] pausa degli altri ordini del carrello non letta: vale quella dell ordine', {
      orderId: ordine.id, message: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}
