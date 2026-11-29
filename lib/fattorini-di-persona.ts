import { mailtoContatto } from '@/lib/contatti-pubblici';

/**
 * 28/11/2026 (onda3 R07-008, R07-009) — I FATTORINI LI CERCHIAMO DI PERSONA.
 *
 * Decisione 1 del 26/10 (Nicola): al lancio consegna lui con un secondo account, gli altri
 * fattorini li recluta di persona, nessun documento d'identità si carica dal sito, e il
 * reclutamento pubblico resta chiuso finché non c'è la posizione INAIL. «Diventa rider» porta a
 * un contatto.
 *
 * Il portiere teneva già fuori il fattorino non approvato (lib/auth/decisione-portiere.ts), ma
 * quattro punti del sito continuavano a reclutare: la mattonella «Rider» dell'iscrizione (anche
 * con ?role=rider), «Diventa rider» nel riquadro di accesso, la FAQ («registrati come rider, poi
 * carichi documento, patente e polizza») e «Lavora con noi». Chi seguiva l'invito creava un
 * account, confermava l'email, apriva /rider e tornava alla home senza una parola, e non poteva
 * finire l'iscrizione perché la pagina dei documenti è chiusa a chi non è approvato.
 *
 * Adesso le quattro porte portano qui, alla stessa frase e allo stesso contatto, e il fattorino
 * non approvato che apre la sua area arriva su questa pagina invece che sulla home.
 */
export const PAGINA_FATTORINI = '/fattorini';

export const FRASE_FATTORINI_DI_PERSONA = 'Per ora i fattorini li cerchiamo di persona, qui a Piacenza.';

/** L'email a cui scrive chi vuole consegnare con MyCity. */
export function mailtoFattorini(): string {
  return mailtoContatto('lavoro', 'Consegnare con MyCity');
}
