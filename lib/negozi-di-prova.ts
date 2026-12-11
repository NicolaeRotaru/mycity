/**
 * 11/12/2026 — I NEGOZI DI PROVA, IN UNA CASA SOLA.
 *
 * Sono profili approvati come un negozio vero, quindi la vista pubblica dei negozi li elenca.
 * Non vanno su Google (app/sitemap.ts) e non contano tra i «negozi attivi» di «Chi siamo»
 * (app/about/page.tsx): i due file leggono questo elenco, cosi' un id nuovo si aggiunge qui una volta.
 * Archiviarli nel database e' lavoro di Nicola.
 *
 * - 44444444-…-aaaaaaaa0001: il profilo di prova (4/12/2026).
 * - ffb27af9-…-a7ad3dfe0224: il negozio di prova pubblico, «PROVA», 0 prodotti (letto nel database il 10/12/2026 23:48).
 */
export const NEGOZI_DI_PROVA: readonly string[] = [
  '44444444-4444-4444-4444-aaaaaaaa0001',
  'ffb27af9-ad17-42a5-8215-a7ad3dfe0224',
];
