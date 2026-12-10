/**
 * Oltre questo numero di pezzi è quasi sempre un errore. Lo usano il modulo «Manda le foto», che gira nel browser, e il
 * controllo della scheda, che gira sul server. Sta in un file da solo perché il modulo non si porti dietro tutto il
 * controllo, con l'elenco delle parole vietate (collaudo del 10/12).
 */
export const PEZZI_MASSIMI = 10_000;
