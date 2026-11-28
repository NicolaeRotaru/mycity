/**
 * 28/11/2026 (onda 3, R06-004) — IL SEGNO DEL RECLAMO CHE HA APERTO IL SITO.
 *
 * Il rimborso di un ordine in contanti già pagato «passa sempre dal reclamo, mezzo automatico: il
 * sito apre da solo il reclamo con la cifra» (fatto pagamenti.rimborso-contanti, Nicola 29/10). Il
 * reclamo lo apre il server per conto del cliente (lib/ordini/reclamo-dei-contanti.ts): il cliente
 * resta `opener_id`, così lo vede, e chi lo chiude gli scrive. La descrizione comincia con questo
 * segno: la pagina del reclamo non dice «l'hai aperto tu» a chi non l'ha aperto.
 *
 * File senza dipendenze: lo legge anche la pagina del cliente, nel browser.
 */
export const SEGNO_RECLAMO_DAL_SITO = 'Aperto dal sito:';

export function reclamoApertoDalSito(descrizione: string | null | undefined): boolean {
  return typeof descrizione === 'string' && descrizione.startsWith(SEGNO_RECLAMO_DAL_SITO);
}
