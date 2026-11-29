import { NextResponse, type NextRequest } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { withAdminAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors } from '@/lib/api/responses';
import { writeAudit } from '@/lib/audit';
import { riapriAttivita } from '@/lib/account/archiviazione';

export const runtime = 'nodejs';

/**
 * RIAPRI UN'ATTIVITÀ ARCHIVIATA — 29/11/2026.
 *
 * Rimette tutto com'era prima di «Archivia»: l'accesso (aperto, o chiuso se il titolare non aveva ancora
 * accettato il preventivo), l'abbonamento in contanti, la vetrina e il sito. La riga dell'archivio non si
 * cancella: si chiude (`riaperta_il`), ed è la storia. Dopo il giro dei 6 mesi non si riapre più: i dati
 * del titolare non ci sono più.
 */

async function handler(_req: NextRequest, caller: { id: string }, targetId: string) {
  if (!targetId || targetId.length < 10) return ApiErrors.invalidRequest('ID utente non valido.');

  let admin;
  try { admin = getAdminSupabase(); } catch { return ApiErrors.unavailable(); }

  const { data: target, error: errTarget } = await admin
    .from('profiles')
    .select('id, role, store_name')
    .eq('id', targetId)
    .single();
  if (errTarget && errTarget.code !== 'PGRST116' && errTarget.code !== '22P02') {
    logger.error('admin riapri: lettura utente fallita', { targetId, code: errTarget.code, message: errTarget.message });
    return ApiErrors.internal('Non riesco a leggere l’utente adesso: riprova fra poco.');
  }
  if (!target) return ApiErrors.notFound('Utente non trovato.');

  const esito = await riapriAttivita(admin, { idAttivita: targetId, da: caller.id, nomeAttivita: target.store_name ?? null });
  if (!esito.ok) {
    if (esito.motivo === 'non_archiviata') return ApiErrors.conflict(esito.errore);
    if (esito.motivo === 'persona_tolta') return ApiErrors.conflict(esito.errore);
    logger.error('admin riapri: non riuscita', { targetId, errore: esito.errore });
    return ApiErrors.internal(esito.errore);
  }

  logger.info('admin riapri: fatto', { targetId, n8n: esito.n8n });
  await writeAudit({
    actorId: caller.id,
    action: 'user.riapri',
    targetTable: 'profiles',
    targetId,
    metadata: { role: target.role, n8n: esito.n8n },
  });

  return NextResponse.json({ ok: true, riaperta: { id: targetId, n8n: esito.n8n } });
}

export const POST = withAdminAuthRateLimit(
  { name: 'admin-riapri-attivita', max: 20, windowMs: 60 * 60_000 },
  ({ req, user, params }) => handler(req, user, String(params.id)),
);
