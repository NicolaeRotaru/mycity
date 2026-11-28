/**
 * I PREZZI NON ENTRANO MAI (li scrive il negoziante). Due collaudi del 24/11 hanno trovato forme
 * che passavano («1,5», «Brioche 2», «EUR 2», «euro 3», «Brioche:2», «2.-», «4 E»): la regola ora
 * è larga apposta, e scartare una frase buona costa meno che pubblicarne una con un prezzo.
 *  · VALUTA: il simbolo o la parola della moneta, in qualunque posizione;
 *  · NUMERO_DA_PREZZO: un numero coi decimali o col trattino («1,50», «3.5», «2.-») o seguito da «E».
 * Nelle righe del MENU basta una cifra qualsiasi per scartare la riga (vedi prodottiTipici).
 *
 * 28/11/2026 (onda 3, CUC-R14-005) — In un file a sé, senza import. Stavano in scheda-cliente.ts,
 * che importa da rapporto.ts, mentre rapporto.ts importava `senzaPrezzo` da scheda-cliente.ts: i due
 * file si importavano a giro. scheda-cliente.ts le riesporta con gli stessi nomi.
 */
const VALUTA = /€|\b(eur|euro|euri|chf)\b|\beur\d/i;
const NUMERO_DA_PREZZO = /\d+[.,]\d{1,2}\b|\d+[.,]-|\d\s?E\b/;

/** Vero se il testo non nomina una moneta: si usa sugli orari, che hanno cifre e punti per forza. */
export function senzaValuta(testo: string): boolean {
  return !VALUTA.test(testo);
}

/** Vero se il testo non dice un prezzo: solo così entra in un post, nel sito o nel profilo. */
export function senzaPrezzo(testo: string): boolean {
  return !VALUTA.test(testo) && !NUMERO_DA_PREZZO.test(testo);
}
