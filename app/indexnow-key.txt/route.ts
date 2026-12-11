import { chiaveIndexNow } from '@/lib/seo/indexnow';

/**
 * 11/12/2026 — La pagina che IndexNow legge per credere che l'avviso venga da noi.
 * Risponde con la sola chiave, in testo semplice; senza una chiave valida è «non trovato».
 * Si legge a ogni richiesta: la chiave sta nelle variabili del server, non nella build.
 */
export const dynamic = 'force-dynamic';

export function GET(): Response {
  const key = chiaveIndexNow();
  if (!key) return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  return new Response(key, {
    status: 200,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
  });
}
