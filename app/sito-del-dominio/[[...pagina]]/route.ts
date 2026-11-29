import { leggiSitoPerDominio } from '@/lib/agenzia/sito-finito/leggi';
import { eUnHostDiUnSitoCliente } from '@/lib/agenzia/sito-finito/dominio';
import { nonTrovato, rispostaDelSito } from '@/lib/agenzia/sito-finito/risposta';

/**
 * IL SITO DEL CLIENTE AL SUO INDIRIZZO — 29/11/2026.
 *
 * Nicola, 29/11: «deve essere indirizzo nome.vercel.app per ogni cliente». Chi apre `raquel-cafe.vercel.app/il-locale`
 * arriva qui dal portiere (middleware.ts), che riscrive la richiesta in `/sito-del-dominio/il-locale` lasciando
 * l'host com'era. Il sito si trova dall'host, in `ordini_sdg.sito_dominio`. Chiesta da un altro indirizzo (anche dal
 * dominio del marketplace) la pagina non c'è.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ pagina?: string[] }> }): Promise<Response> {
  const { pagina } = await params;
  const host = req.headers.get('host') ?? new URL(req.url).host;
  if (!host || !eUnHostDiUnSitoCliente(host)) return nonTrovato();
  if (pagina && pagina.length > 1) return nonTrovato();
  return rispostaDelSito(req, await leggiSitoPerDominio(host), pagina, true);
}
