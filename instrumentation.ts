/**
 * Next.js instrumentation hook.
 *
 * Next 14 chiama register() una volta sola all'avvio del runtime (server o
 * edge), prima del primo request. Qui carichiamo le config Sentry corrette
 * in base al runtime.
 *
 * Setup richiesto in next.config.js:
 *   experimental: { instrumentationHook: true }   // Next 14
 *   (in Next 15+ e' attivo by default e non serve la flag)
 */

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config');
  }
  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.edge.config');
  }
}

/**
 * Hook richiesto da Sentry per catturare automaticamente errori
 * nelle React Server Components di Next 14.2+.
 *
 * 4/12/2026 — UN ERRORE CHE NESSUNO HA CATTURATO SI CONTA ANCHE LUI.
 *
 * Con Sentry spento l'unico sensore degli errori del server è il conto in Upstash che legge
 * l'allarme ERRORI_DEL_SITO (lib/logger.ts, `contaErroreDelSito`), e lo faceva salire solo
 * `logger.error`. Gli errori che una rotta o una pagina lancia senza try arrivano qui, e qui
 * andavano solo a Sentry: senza DSN non succedeva niente, e una rotta che rispondeva 500 a tutti
 * lasciava il conto a zero. Adesso si contano (solo il numero), poi vanno a Sentry come prima.
 * Un conteggio perso non ferma la cattura.
 */
export async function onRequestError(...args: Parameters<typeof import('@sentry/nextjs').captureRequestError>) {
  try {
    const { contaErroreDelSito } = await import('./lib/logger');
    contaErroreDelSito();
  } catch {
    // Il conto è un campanello in più: se non suona, Sentry riceve l'errore lo stesso.
  }
  const { captureRequestError } = await import('@sentry/nextjs');
  captureRequestError(...args);
}
