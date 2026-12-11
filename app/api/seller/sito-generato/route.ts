import { type NextResponse } from 'next/server';
import { withSellerAnchePendingRateLimit, withSellerAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors, apiSuccess } from '@/lib/api/responses';
import { MESSAGGI, generaIlSito, statoNascosto, statoPerIlNegozio } from '@/lib/agenzia/sito-dal-pulsante';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * /api/seller/sito-generato — IL PULSANTE «GENERA IL MIO SITO» (09/12/2026, migrazione 999zt).
 *
 * Nicola, 9/12 verso le 23:10: il negozio preme il pulsante, il lavoro passa da n8n all'AD, l'AD scrive il sito e
 * il sito va online nella pagina «Sito web». La logica sta in lib/agenzia/sito-dal-pulsante.ts; qui c'è la porta.
 *
 * GET  — lo stato: l'ultima richiesta, il sito online e il suo indirizzo, «usati X su Y questo mese» (per
 *        l'abbonato solo le pressioni di oggi: il mese non ha tetto) e se oggi c'è ancora posto. Fa anche il
 *        controllo dell'esito (la pagina lo chiama ogni 21 secondi mentre l'AD scrive).
 * POST — genera (o rifà) il sito. I tetti li tiene il database, in una transazione sola: 10 al mese con la versione
 *        gratis, nessun tetto del mese con l'abbonamento (Nicola, 10/12/2026: «tieni 10 modifiche al mese gratis e
 *        nell'abbonamento invece sono illimitate»), 10 al giorno sommando tutti i negozi, 3 al giorno per negozio
 *        anche per gli abbonati (Nicola, 10/12 alle 13:14, contando anche le pressioni restituite, non quelle che
 *        n8n non ha preso: deciso il 10/12 alle 22:10).
 *
 * Il negozio è sempre quello entrato: l'id viene dall'accesso, mai dalla richiesta. Il POST non legge un corpo.
 *
 * 10/12/2026 (collaudo) — Il negozio «in verifica» (modalità demo) apre anche lui la pagina «Sito web». Con la porta
 * dei soli approvati la GET gli rispondeva 403 col testo dei prodotti, e il riquadro lo mostrava con un «Riprova»
 * che rifaceva lo stesso 403 per sempre. Adesso la GET usa la porta delle rotte sorelle (preventivo, scheda del
 * cliente) e a chi non è approvato risponde «riquadro nascosto». La POST resta solo per gli approvati.
 * Quinto collaudo: il negozio in verifica legge perché il pulsante non c'è ancora (`perche`); l'admin che entra
 * dalla porta dei negozi non legge niente (`perche` vuoto: il riquadro non si mostra).
 */

export const GET = withSellerAnchePendingRateLimit(
  { name: 'seller-sito-generato-stato', max: 40, windowMs: 60_000 },
  async ({ user, profile }): Promise<NextResponse> => {
    if (profile.role !== 'seller') return apiSuccess(statoNascosto(null), { headers: { 'Cache-Control': 'no-store' } });
    if (!profile.is_approved) return apiSuccess(statoNascosto(MESSAGGI.nonApprovato), { headers: { 'Cache-Control': 'no-store' } });
    const stato = await statoPerIlNegozio(user.id);
    if (!stato) return ApiErrors.unavailable('Non riesco a leggere il tuo sito adesso. Riprova fra poco.');
    return apiSuccess(stato, { headers: { 'Cache-Control': 'no-store' } });
  },
);

export const POST = withSellerAuthRateLimit(
  { name: 'seller-sito-generato', max: 6, windowMs: 60_000 },
  async ({ user }): Promise<NextResponse> => {
    const r = await generaIlSito(user.id);
    switch (r.esito) {
      case 'partito':
      case 'gia_in_corso':
        return apiSuccess({ esito: r.esito, stato: r.stato }, { headers: { 'Cache-Control': 'no-store' } });
      case 'tetto_mese':
      case 'tetto_negozio_giorno':
      case 'tetto_giorno':
      case 'escluso':
        return ApiErrors.conflict(r.messaggio);
      case 'non_partito':
      case 'spento':
      case 'guasto':
        return ApiErrors.unavailable(r.messaggio);
    }
  },
);
