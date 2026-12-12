import { type NextResponse } from 'next/server';
import { withSellerAnchePendingRateLimit, withSellerAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors, apiSuccess } from '@/lib/api/responses';
import { CorpoTroppoGrande, jsonRichiesta } from '@/lib/api/corpo';
import { chiediRitocco, rispondiAlRitocco, statoDelRitocco, type EsitoRitocco } from '@/lib/agenzia/ritocco-del-sito';
import type { StatoDelRitocco } from '@/lib/agenzia/ritocco-del-sito-pagina';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * /api/seller/sito-generato/ritocco — «RIFAI» SU UN PEZZO SOLO DEL SITO (11/12/2026, migrazione 999zu).
 *
 * GET  — i pezzi del sito online col testo di oggi, e l'ultimo ritocco con la sua chat (se è aperto o finito da
 *        poco). Guarda anche se l'AD ha risposto: la pagina lo chiama ogni 21 secondi mentre l'AD lavora.
 * POST — `{ azione: 'inizia', pezzo, messaggio }`: il negozio sceglie il pezzo e risponde alla prima domanda della
 *        pagina; `{ azione: 'rispondi', messaggio }`: risponde alla domanda dell'AD. I tetti sono quelli del sito
 *        intero (999zt), nel database.
 *
 * Il negozio è sempre quello entrato: l'id viene dall'accesso, MAI dal corpo della richiesta (il corpo porta solo
 * l'azione, il pezzo e il testo).
 */

const NASCOSTO: StatoDelRitocco = { tipo: 'ritocco', acceso: false, pezzi: [], corrente: null };
const senzaCache = { headers: { 'Cache-Control': 'no-store' } };

export const GET = withSellerAnchePendingRateLimit(
  { name: 'seller-sito-ritocco-stato', max: 40, windowMs: 60_000 },
  async ({ user, profile }): Promise<NextResponse> => {
    if (profile.role !== 'seller' || !profile.is_approved) return apiSuccess(NASCOSTO, senzaCache);
    const stato = await statoDelRitocco(user.id);
    if (!stato) return ApiErrors.unavailable('Non riesco a leggere il tuo sito adesso. Riprova fra poco.');
    return apiSuccess(stato, senzaCache);
  },
);

function risposta(r: EsitoRitocco): NextResponse {
  switch (r.esito) {
    case 'partito':
    case 'gia_in_corso':
      return apiSuccess({ esito: r.esito, stato: r.stato }, senzaCache);
    case 'tetto':
    case 'escluso':
      return ApiErrors.conflict(r.messaggio);
    case 'non_valido':
      return ApiErrors.invalidRequest(r.messaggio);
    case 'non_partito':
    case 'spento':
    case 'guasto':
      return ApiErrors.unavailable(r.messaggio);
  }
}

export const POST = withSellerAuthRateLimit(
  { name: 'seller-sito-ritocco', max: 6, windowMs: 60_000 },
  async ({ user, req }): Promise<NextResponse> => {
    // Il corpo col suo tetto (4 KB bastano: un'azione, un pezzo e al massimo 600 lettere di messaggio).
    let letto: unknown = null;
    try {
      letto = await jsonRichiesta(req, 4096);
    } catch (e) {
      if (e instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge('Il messaggio è troppo lungo: bastano poche righe.');
    }
    if (!letto || typeof letto !== 'object') return ApiErrors.invalidRequest('Scrivi cosa vuoi cambiare.');
    const corpo = letto as { azione?: unknown; pezzo?: unknown; messaggio?: unknown };
    if (corpo.azione === 'inizia') return risposta(await chiediRitocco(user.id, corpo.pezzo, corpo.messaggio));
    if (corpo.azione === 'rispondi') return risposta(await rispondiAlRitocco(user.id, corpo.messaggio));
    return ApiErrors.invalidRequest('Scrivi cosa vuoi cambiare.');
  },
);
