/**
 * 28/11/2026 (onda 3, R09-007) — LA BACHECA DEL FATTORINO MOSTRA UN GIRO PER CARRELLO.
 *
 * Maria compra pane dal forno e frutta dal fruttivendolo in un solo carrello: due ordini. La
 * bacheca li mostrava come due righe qualunque, una sotto l'altra o lontane, ognuna col suo
 * «Accetta»: Gino prendeva il pane, Luca la frutta e faceva lo stesso tragitto per 1 euro. Dalla
 * 999r `prendi_ordine` prende insieme gli ordini PRONTI dello stesso carrello; qui la bacheca li
 * mostra insieme, come un giro solo, col compenso del giro e un solo «Accetta».
 *
 * La chiave del carrello arriva dalla vista `ordini_disponibili_rider` (colonna `carrello`,
 * migrazione onda3_R09_1): un'impronta (md5) del cliente e del carrello, mai l'id del pagamento.
 * Prima della migrazione la vista non ha la colonna: la bacheca si rilegge senza e ogni ordine
 * resta un giro a sé, come prima.
 */

/** Le colonne della bacheca, senza la chiave del carrello (quelle che la vista ha anche prima della migrazione). */
export const COLONNE_DELLA_BACHECA =
  'id, seller_id, store_name, store_address, delivery_city, delivery_zip, delivery_status, payment_method, total_price, shipping_cost, rider_fee_cents, delivery_slot, articoli, created_at';

/** La vista non ha ancora la colonna `carrello` (migrazione non applicata): l'errore la nomina. */
export function mancaLaColonnaDelCarrello(errore: unknown): boolean {
  const e = errore as { code?: unknown; message?: unknown } | null;
  if (!e || (e.code !== '42703' && e.code !== 'PGRST204')) return false;
  return typeof e.message === 'string' && /\bcarrello\b/.test(e.message);
}

/**
 * Gli ordini in giri: quelli con la stessa chiave del carrello insieme, nel posto del primo che
 * compare (l'ordine della bacheca resta quello di prima). Senza chiave, un ordine per giro.
 */
export function giriDellaBacheca<T extends { id: string; carrello?: string | null }>(ordini: readonly T[]): T[][] {
  const giri: T[][] = [];
  const perCarrello = new Map<string, T[]>();
  for (const ordine of ordini) {
    const chiave = typeof ordine.carrello === 'string' && ordine.carrello ? ordine.carrello : null;
    if (!chiave) {
      giri.push([ordine]);
      continue;
    }
    const giro = perCarrello.get(chiave);
    if (giro) {
      giro.push(ordine);
    } else {
      const nuovo = [ordine];
      perCarrello.set(chiave, nuovo);
      giri.push(nuovo);
    }
  }
  return giri;
}
