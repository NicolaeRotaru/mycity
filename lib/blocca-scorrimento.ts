/**
 * BLOCCARE LO SCORRIMENTO DELLA PAGINA, IN UN POSTO SOLO — 2/12/2026.
 *
 * Nicola, 2/12, dal telefono: «molto spesso non riesco a scrollare, riesco a cambiare le pagine ma
 * non riesco a scrollare la pagina». È il segno di `overflow: hidden` rimasto sul corpo della pagina:
 * i tocchi passano (il menu in basso cambia pagina), lo scorrimento no. E siccome cambiando pagina il
 * corpo resta lo stesso, il blocco si portava dietro su tutte le pagine fino a una ricarica.
 *
 * Chi lo lasciava: ogni pannello (finestra, conferma, cassetto del menu, foglio dal basso) bloccava
 * lo scorrimento da sé, e quasi tutti alla chiusura rimettevano «il valore che avevano trovato». Se
 * all'apertura qualcun altro aveva già bloccato, il valore trovato era «bloccato», e alla chiusura
 * rimettevano il blocco. Il caso di tutti i giorni era il cassetto del menu admin sul telefono:
 * bloccava due volte (il suo effetto più quello del foglio dal basso) e alla chiusura il secondo
 * rimetteva il «bloccato» che il primo aveva appena tolto. Aperto e chiuso il menu, la pagina non
 * scorreva più.
 *
 * Adesso c'è un contatore: la pagina è bloccata finché almeno un pannello lo chiede, e si sblocca
 * quando l'ultimo lo lascia, in qualunque ordine si chiudano. Un rilascio vale una volta sola.
 */

let blocchi = 0;
/** Il valore che il corpo aveva prima del primo blocco: si rimette quando l'ultimo blocco va via. */
let primaDelBlocco = '';

/** Blocca lo scorrimento della pagina. Restituisce la funzione che lo rilascia (chiamarla due volte non fa niente). */
export function bloccaScorrimento(): () => void {
  if (typeof document === 'undefined') return () => undefined;
  if (blocchi === 0) {
    const ora = document.body.style.overflow;
    // Un «hidden» trovato senza nessun blocco attivo è un avanzo: alla fine non lo si rimette.
    primaDelBlocco = ora === 'hidden' ? '' : ora;
    document.body.style.overflow = 'hidden';
  }
  blocchi += 1;
  let rilasciato = false;
  return () => {
    if (rilasciato) return;
    rilasciato = true;
    blocchi = Math.max(0, blocchi - 1);
    if (blocchi === 0) document.body.style.overflow = primaDelBlocco;
  };
}

/** Quanti pannelli tengono bloccata la pagina adesso. */
export function blocchiAttivi(): number {
  return blocchi;
}

/**
 * La rete di sicurezza: se nessun pannello tiene il blocco ma il corpo è ancora bloccato (un codice che
 * non passa da qui, un pannello smontato a metà), si sblocca. Si chiama a ogni cambio di pagina.
 */
export function sbloccaGliAvanzi(): void {
  if (typeof document === 'undefined') return;
  if (blocchi === 0 && document.body.style.overflow === 'hidden') document.body.style.overflow = '';
}
