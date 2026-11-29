import type { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';

/**
 * 28/11/2026 (onda 3, R14-004) — IL CODICE CHE TORNA DISPONIBILE CHIUDE ANCHE LA SUA RIVENDICAZIONE.
 *
 * `release_coupon` rimette l'uso nel contatore del codice ma lascia aperta la rivendicazione del
 * cliente (`coupon_redemptions`, migrazione 361), che è quella che dice «questo cliente sta già usando
 * il suo benvenuto». Il carrello scaduto la chiudeva già (R08-002, lib/stripe/webhook/carrello-scaduto.ts);
 * le due strade che rimborsano un pagamento appena arrivato no: il carrello che non quadra col
 * preventivo (quadratura.ts) e la fascia che al pagamento non si poteva più servire
 * (fascia-al-pagamento.ts). Il cliente che riprovava subito trovava il benvenuto «già in uso» fino
 * alla scadenza della rivendicazione (due minuti).
 *
 * Si chiude solo la rivendicazione scritta nella riga di intento di QUESTO carrello
 * (`delivery.rivendicazione`), e solo se è ancora aperta: una scrittura condizionata, ripetibile
 * quando Stripe riconsegna l'evento. Non lancia: il rimborso è già fatto.
 */
export async function chiudiLaRivendicazioneDelCarrello(
  admin: ReturnType<typeof getAdminSupabase>,
  carrello: { delivery?: unknown },
  pendingCheckoutId: string,
): Promise<void> {
  const delivery = carrello.delivery as { rivendicazione?: unknown } | null | undefined;
  const rivendicazione = delivery?.rivendicazione;
  if (typeof rivendicazione !== 'string' || rivendicazione === '') return;
  try {
    const { error } = await admin
      .from('coupon_redemptions')
      .update({ released_at: new Date().toISOString() })
      .eq('id', rivendicazione)
      .is('released_at', null);
    if (error) logger.warn('[stripe] rivendicazione del codice non chiusa', { pendingCheckoutId, message: error.message });
  } catch (err) {
    logger.warn('[stripe] rivendicazione del codice non chiusa', { pendingCheckoutId, err });
  }
}
