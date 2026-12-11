/**
 * I negozi di prova: profili approvati come negozi veri, che però non vanno al pubblico
 * (mappa del sito per i motori di ricerca, conteggio dei «negozi attivi» in «Chi siamo»).
 * Una casa sola: app/sitemap.ts e app/about/page.tsx leggono da qui.
 *
 * 11/12/2026 — L'id messo il 5/12 (44444444-…-aaaaaaaa0001) non esiste nella tabella dei profili:
 * l'esclusione non toglieva niente. L'id vero del negozio di prova, letto oggi nella vista pubblica
 * seller_public_profiles, è ffb27af9-ad17-42a5-8215-a7ad3dfe0224. Il vecchio resta: è innocuo.
 * Archiviare il negozio di prova nel database resta lavoro di Nicola.
 */
export const ID_NEGOZI_DI_PROVA: readonly string[] = [
  'ffb27af9-ad17-42a5-8215-a7ad3dfe0224',
  '44444444-4444-4444-4444-aaaaaaaa0001',
];

/** Lo stesso elenco come insieme, per filtrare in fretta. */
export const NEGOZI_DI_PROVA: ReadonlySet<string> = new Set(ID_NEGOZI_DI_PROVA);
