/**
 * 28/11/2026 (onda 3, R18-004) — «SI PUÒ CHIEDERE UN ALTRO RESO?» HA UNA RISPOSTA SOLA.
 *
 * La pagina dell'ordine (app/orders/[id]/stato-del-reso.ts) diceva che dopo un reso rimborsato non se
 * ne chiede un altro; il modulo del reso guardava solo i resi aperti, e la rotta che lo crea
 * (app/api/returns/create) pure: una richiesta al server veniva accettata (201) su un ordine già
 * rimborsato, il negozio riceveva una richiesta inutile e, se il primo rimborso era parziale, il
 * bonifico del resto al negozio tornava fermo (un reso aperto ferma il giro dei bonifici). E un
 * ordine rimborsato per intero senza nessun reso (dall'amministrazione, da un reclamo) offriva ancora
 * «Richiedi reso». Qui la regola, letta da rotta, modulo e pagina:
 *  ① l'ordine rimborsato per intero (payment_status REFUNDED) non ha più niente da rendere;
 *  ② un reso aperto ferma il secondo (il server ha anche l'indice unico della migrazione 119);
 *  ③ un reso dell'intero ordine già rimborsato chiude l'ordine;
 *  ④ un articolo con un reso già rimborsato non si rende di nuovo (gli altri articoli sì).
 * Un reso RIFIUTATO o RITIRATO non ferma una nuova richiesta: è la regola di oggi della pagina, e
 * cambiarla è una scelta (vedi il referto R18-004).
 */

export const STATI_DEL_RESO_APERTI = ['REQUESTED', 'APPROVED', 'SHIPPED_BACK', 'RECEIVED'] as const;

/** Un reso già chiesto sull'ordine. `order_item_id` assente = non letto: vale come «tutto l'ordine». */
export type ResoGiaChiesto = { status: string; order_item_id?: string | null };

export const FRASE_RESO_APERTO = 'Esiste già una richiesta di reso aperta per questo ordine';
export const FRASE_ORDINE_RIMBORSATO = "L'ordine è già stato rimborsato per intero: non c'è niente da rendere.";
export const FRASE_RESO_RIMBORSATO = "Il reso di quest'ordine è già stato rimborsato: non se ne può chiedere un altro.";
export const FRASE_ARTICOLO_RIMBORSATO = "Il reso di questo articolo è già stato rimborsato: puoi rendere solo gli altri.";

const tuttoLOrdine = (r: ResoGiaChiesto) => r.order_item_id == null;

/** Gli articoli che hanno già un reso rimborsato. */
export function articoliGiaRimborsati(resi: readonly ResoGiaChiesto[] | null | undefined): Set<string> {
  return new Set(
    (resi ?? []).filter((r) => r.status === 'REFUNDED' && r.order_item_id).map((r) => String(r.order_item_id)),
  );
}

/**
 * Perché NON si può chiedere un reso (su `articolo`, o su tutto l'ordine se manca): la frase da
 * mostrare, oppure `null` se si può.
 */
export function percheNonSiChiedeUnAltroReso(a: {
  resi: readonly ResoGiaChiesto[] | null | undefined;
  pagamento?: string | null;
  articolo?: string | null;
}): string | null {
  const resi = a.resi ?? [];
  if (resi.some((r) => (STATI_DEL_RESO_APERTI as readonly string[]).includes(r.status))) return FRASE_RESO_APERTO;
  if (a.pagamento === 'REFUNDED') return FRASE_ORDINE_RIMBORSATO;
  if (resi.some((r) => r.status === 'REFUNDED' && tuttoLOrdine(r))) return FRASE_RESO_RIMBORSATO;
  if (a.articolo && articoliGiaRimborsati(resi).has(a.articolo)) return FRASE_ARTICOLO_RIMBORSATO;
  return null;
}
