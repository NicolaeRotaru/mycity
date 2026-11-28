import type { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';

/**
 * 28/11/2026 (onda 3, R14-006) — LA CARTA SI ACCENDE NEGOZIO PER NEGOZIO.
 *
 * L'interruttore CARTA_ACCESA vale per tutto il sito, ma la regola viva dice che la carta si accende
 * per un negozio solo dopo la verifica Stripe del suo conto. La cassa con carta leggeva del negozio
 * nome, posizione e orari, e non guardava il conto: si poteva pagare con la carta un negozio che non
 * ha finito la verifica. MyCity incassava, e il bonifico restava fermo (PENDING_SELLER_ONBOARDING,
 * lib/stripe/payout.ts) finché il negozio non la completava, o andava pagato a mano.
 *
 * Qui si guarda, con il client di servizio (il conto non è nella vetrina pubblica), che ogni negozio
 * del carrello abbia il conto Stripe collegato e i bonifici attivi: `stripe_account_id` e
 * `stripe_payouts_enabled`, le stesse due colonne che guarda il giro dei bonifici.
 *  · un negozio che non li ha → 'solo-contanti', col nome, e la cassa risponde 409;
 *  · lettura caduta → 'guasto': la cassa non apre il pagamento («riprova»);
 *  · un negozio senza riga (non succede: la cassa l'ha appena trovato fra i negozi che vendono) si
 *    scrive nei log e non blocca: decide la riga che c'è, non quella che manca.
 */
export type CartaDelNegozio =
  | { esito: 'ok' }
  | { esito: 'solo-contanti'; negozi: string[] }
  | { esito: 'guasto' };

export async function laCartaPerQuestiNegozi(
  admin: ReturnType<typeof getAdminSupabase>,
  negozi: ReadonlyArray<{ id: string; store_name?: string | null }>,
): Promise<CartaDelNegozio> {
  if (negozi.length === 0) return { esito: 'ok' };
  let risposta: { data: unknown; error: { message?: string } | null };
  try {
    risposta = await admin
      .from('profiles')
      .select('id, store_name, stripe_account_id, stripe_payouts_enabled')
      .in('id', negozi.map((n) => n.id));
  } catch (err) {
    // Il client di Supabase non lancia sugli errori del database (risponde `{ error }`): qui arriva
    // solo un client fatto male. Non si inventa un «no» al posto di un negozio che c'è.
    logger.error('[carta] conto Stripe dei negozi non controllato: client senza lettura', { err });
    return { esito: 'ok' };
  }
  if (risposta.error) {
    logger.error('[carta] conto Stripe dei negozi non letto: pagamento non aperto', { message: risposta.error.message });
    return { esito: 'guasto' };
  }
  const righe = (Array.isArray(risposta.data) ? risposta.data : []) as Array<{
    id: string;
    store_name?: string | null;
    stripe_account_id?: string | null;
    stripe_payouts_enabled?: boolean | null;
  }>;
  const perId = new Map(righe.map((r) => [r.id, r]));
  const soloContanti: string[] = [];
  for (const n of negozi) {
    const r = perId.get(n.id);
    if (!r) {
      logger.warn('[carta] negozio del carrello senza riga del profilo: conto Stripe non controllato', { sellerId: n.id });
      continue;
    }
    if (!r.stripe_account_id || r.stripe_payouts_enabled !== true) {
      soloContanti.push((n.store_name ?? r.store_name ?? '').trim() || 'Un negozio del carrello');
    }
  }
  return soloContanti.length > 0 ? { esito: 'solo-contanti', negozi: soloContanti } : { esito: 'ok' };
}

/** La frase per il cliente: quale negozio accetta solo i contanti, e cosa può fare. */
export function fraseSoloContanti(negozi: ReadonlyArray<string>): string {
  const chi = negozi.length === 1 ? `${negozi[0]} accetta` : `${negozi.slice(0, -1).join(', ')} e ${negozi[negozi.length - 1]} accettano`;
  const prodotti = negozi.length === 1 ? 'i suoi prodotti' : 'i loro prodotti';
  return `${chi} per ora solo il pagamento in contanti alla consegna: scegli i contanti, oppure togli dal carrello ${prodotti} per pagare il resto con la carta.`;
}
