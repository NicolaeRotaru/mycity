import { leggiSitoDelCliente } from '@/lib/agenzia/sito-finito/leggi';
import { rispostaDelSito } from '@/lib/agenzia/sito-finito/risposta';

/**
 * IL SITO DEL CLIENTE, ONLINE — 28/11/2026.
 *
 * Nicola, 28/11 verso le 14:10: «deve essere già su Vercel il sito del cliente che ha accettato». Questa rotta è il
 * sito: `/sito/raquel-cafe-ffb27af9` è la home, `/sito/raquel-cafe-ffb27af9/chi-siamo` un'altra pagina. È una pagina
 * intera e a sé, senza la testata e il carrello del marketplace: il visitatore vede il sito del locale.
 *
 * `noindex`: questo è l'indirizzo «subito online». Dal 29/11 il cliente ha anche il suo indirizzo `nome.vercel.app`
 * (app/sito-del-dominio/…), ed è quello che Google mostra; due copie dello stesso sito lo penalizzerebbero.
 * La risposta, uguale per le due porte, sta in lib/agenzia/sito-finito/risposta.ts.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ indirizzo: string; pagina?: string[] }> }): Promise<Response> {
  const { indirizzo, pagina } = await params;
  if (pagina && pagina.length > 1) return rispostaDelSito(req, { stato: 'nessuno' }, pagina, false);
  return rispostaDelSito(req, await leggiSitoDelCliente(indirizzo), pagina, false);
}
