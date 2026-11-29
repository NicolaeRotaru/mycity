import { env } from '@/lib/env';
import { paginaDelSito, pagineDelSito } from './costruisci';
import { PERCORSI_DI_PRIMA } from './standard';
import type { SitoDelCliente } from './leggi';
import { INTESTAZIONI_NON_TROVATO, PAGINA_SITO_NON_TROVATO } from './non-trovato';

/**
 * LA RISPOSTA DEL SITO DI UN CLIENTE — 28/11/2026, divisa il 29/11 fra le due porte:
 *  - l'indirizzo provvisorio `www.mycity-marketplace.com/sito/raquel-cafe-ffb27af9` (app/sito/…);
 *  - l'indirizzo tutto suo `raquel-cafe.vercel.app` (app/sito-del-dominio/…, ci arriva il portiere).
 * Sul provvisorio la pagina dice a Google di non mostrarla (`noindex`): l'indirizzo da mostrare è il suo.
 */

const INTESTAZIONI_DEL_SITO = {
  'content-type': 'text/html; charset=utf-8',
  // Al massimo un minuto: un negozio sospeso sparisce entro un minuto (collaudo 28/11).
  'cache-control': 'public, max-age=0, s-maxage=60',
} as const;

export const nonTrovato = () => new Response(PAGINA_SITO_NON_TROVATO, { status: 404, headers: INTESTAZIONI_NON_TROVATO });

export function rispostaDelSito(req: Request, sito: SitoDelCliente, pagina: string[] | undefined, sulSuoIndirizzo: boolean): Response {
  if (pagina && pagina.length > 1) return nonTrovato();
  const percorso = pagina?.length ? `/${pagina[0].toLowerCase()}` : '/';
  const intestazioni = sulSuoIndirizzo ? INTESTAZIONI_DEL_SITO : { ...INTESTAZIONI_DEL_SITO, 'x-robots-tag': 'noindex' };

  // Le pagine del primo sito (28/11 mattina) hanno cambiato nome: «/chi-siamo» porta a «/il-locale».
  // Collaudo 28/11: sul Base «/il-locale» e «/contatti» non esistono (è una pagina sola): lì si va alla home, ai contatti.
  const nuovo = PERCORSI_DI_PRIMA[percorso];
  if (nuovo && sito.stato === 'online') {
    const { sellerId: _s, vetrinaAperta: _v, dominio: _d, ...d } = sito.dati;
    const esiste = pagineDelSito({ ...d, vetrina: null }).some((p) => p.percorso === nuovo);
    const radice = d.base || '/';
    const dove = esiste ? `${d.base}${nuovo}` : nuovo === '/contatti' ? `${radice}#contatti` : radice;
    return Response.redirect(new URL(dove, req.url), 308);
  }
  if (sito.stato === 'nessuno') return nonTrovato();
  if (sito.stato === 'altrove') {
    if (sulSuoIndirizzo) return nonTrovato();
    return Response.redirect(new URL(`${sito.percorso}${percorso === '/' ? '' : percorso}`, req.url), 308);
  }
  const { sellerId, vetrinaAperta, dominio: _d, ...dati } = sito.dati;
  // Sul suo indirizzo la vetrina è sul marketplace, non su raquel-cafe.vercel.app (lì il portiere la chiuderebbe).
  const vetrina = vetrinaAperta ? new URL(`/store/${sellerId}`, sulSuoIndirizzo ? env.appUrl() : req.url).toString() : null;
  const html = paginaDelSito({ ...dati, vetrina }, percorso);
  if (!html) return nonTrovato();
  return new Response(html, { status: 200, headers: intestazioni });
}
