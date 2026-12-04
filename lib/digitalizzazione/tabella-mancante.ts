/**
 * LA TABELLA NON C'È ANCORA — 4/12/2026.
 *
 * Le fondamenta delle undici voci (migrations/999zq) le applica Nicola dopo «ok migrazioni». Fino a
 * quel momento il codice deve funzionare lo stesso: una tabella che manca non è un guasto da mostrare
 * al negoziante, è un pezzo che non si vede ancora. Questa funzione distingue «non c'è» da «non sono
 * riuscito a leggerla»: il secondo resta un errore.
 *
 * PostgREST risponde `PGRST205` quando non trova la tabella e `PGRST202` quando non trova la funzione;
 * Postgres `42P01` e `42883`. Il testo si guarda lo stesso, perché il codice non arriva sempre.
 */
export function tabellaNonAncoraCreata(errore: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!errore) return false;
  if (['PGRST205', 'PGRST202', '42P01', '42883'].includes(String(errore.code ?? ''))) return true;
  const testo = String(errore.message ?? '').toLowerCase();
  return testo.includes('could not find the table') || testo.includes('could not find the function') || /relation .* does not exist/.test(testo);
}
