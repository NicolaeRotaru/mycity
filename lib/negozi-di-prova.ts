/**
 * 11/12/2026 — I NEGOZI DI PROVA NON VANNO IN VETRINA NÉ SU GOOGLE. Una casa sola.
 *
 * Prima l'elenco stava copiato in app/sitemap.ts e in app/about/page.tsx, con un solo id
 * (44444444-…0001) che nel database non c'era più: l'esclusione non toglieva niente, e il negozio di
 * prova «PROVA - Raquel Cafè» finiva nella mappa del sito mandata a Google.
 *
 * Un negozio è di prova se:
 *  · il suo id è in questo elenco, oppure
 *  · il nome comincia con «PROVA» (la convenzione di Nicola, stessa regola di lib/agenti/clienti.ts).
 * Non si usa il prefisso 11111111-…: prenderebbe anche SDG Agenzia, che è un negozio vero.
 * Archiviare il negozio nel database resta un lavoro di Nicola: qui lo si nasconde soltanto.
 */
export const ID_NEGOZI_DI_PROVA: ReadonlySet<string> = new Set([
  '44444444-4444-4444-4444-aaaaaaaa0001', // il primo negozio di prova: dal database non c'è più, resta per sicurezza
  'ffb27af9-ad17-42a5-8215-a7ad3dfe0224', // «PROVA - Raquel Cafè»
]);

/** Il nome di un negozio fatto per provare: comincia con «prova» (maiuscole o minuscole). */
const NOME_DI_PROVA = /^\s*prova\b/i;

export function eNegozioDiProva(negozio: { id?: string | null; store_name?: string | null } | null | undefined): boolean {
  if (!negozio) return false;
  if (negozio.id && ID_NEGOZI_DI_PROVA.has(negozio.id)) return true;
  return typeof negozio.store_name === 'string' && NOME_DI_PROVA.test(negozio.store_name);
}

/** Toglie dall'elenco i negozi di prova; gli altri restano nell'ordine in cui erano. */
export function togliNegoziDiProva<T extends { id?: string | null; store_name?: string | null }>(righe: readonly T[]): T[] {
  return righe.filter((r) => !eNegozioDiProva(r));
}
