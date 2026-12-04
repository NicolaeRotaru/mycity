import { NextResponse, type NextRequest } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { withAdminAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors, apiError } from '@/lib/api/responses';
import { writeAudit } from '@/lib/audit';
import { jsonRichiesta, CorpoTroppoGrande } from '@/lib/api/corpo';
import { archiviaAttivita, eMotivoArchivio, NOTA_MASSIMA } from '@/lib/account/archiviazione';

export const runtime = 'nodejs';

/**
 * ARCHIVIA UN'ATTIVITÀ — 29/11/2026.
 *
 * Nicola: «un'attività che non diventa cliente si archivia, non si cancella». Per i venditori questa rotta
 * prende il posto di «Elimina» (…/delete): spegne vetrina, sito e accesso, ferma l'abbonamento in contanti
 * e avvisa n8n — e il lavoro fatto (bozza del sito, scheda, analisi, ordine di SDG, preventivo) resta.
 * Riaprire: …/riapri. La cancellazione vera resta solo per chi la chiede per legge.
 *
 * Stesse guardie di «Elimina»: solo amministratori, non se stessi, non un altro amministratore, 20 all'ora.
 */

const RUOLI_ARCHIVIABILI = new Set(['seller', 'pending_approval']);

async function handler(req: NextRequest, caller: { id: string }, targetId: string) {
  if (!targetId || targetId.length < 10) return ApiErrors.invalidRequest('ID utente non valido.');

  let corpo: { motivo?: unknown; nota?: unknown } | null = null;
  try {
    corpo = await jsonRichiesta(req, 4 * 1024);
  } catch (e) {
    if (e instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge('La richiesta è troppo grande.');
    corpo = null;
  }
  if (!corpo || !eMotivoArchivio(corpo.motivo)) {
    return ApiErrors.invalidRequest('Scegli il motivo: prezzo, non interessato, tempi o altro.');
  }
  if (corpo.nota != null && typeof corpo.nota !== 'string') return ApiErrors.invalidRequest('La nota deve essere un testo.');
  if (typeof corpo.nota === 'string' && corpo.nota.length > NOTA_MASSIMA) {
    return ApiErrors.invalidRequest(`La nota è troppo lunga: al massimo ${NOTA_MASSIMA} caratteri.`);
  }

  let admin;
  try { admin = getAdminSupabase(); } catch { return ApiErrors.unavailable(); }

  if (caller.id === targetId) return ApiErrors.invalidRequest('Non puoi archiviare il tuo stesso account.');

  const { data: target, error: errTarget } = await admin
    .from('profiles')
    .select('id, role, full_name, store_name')
    .eq('id', targetId)
    .single();
  if (errTarget && errTarget.code !== 'PGRST116' && errTarget.code !== '22P02') {
    logger.error('admin archivia: lettura utente fallita', { targetId, code: errTarget.code, message: errTarget.message });
    return ApiErrors.internal('Non riesco a leggere l’utente adesso: riprova fra poco.');
  }
  if (!target) return ApiErrors.notFound('Utente non trovato.');

  // Un amministratore non si archivia: come «Elimina», la regola sta qui e non solo nella pagina.
  if (target.role === 'admin') return ApiErrors.forbidden('Un amministratore non si archivia.');
  if (!RUOLI_ARCHIVIABILI.has(String(target.role))) {
    return ApiErrors.invalidRequest('Si archiviano le attività (venditori). Per gli altri account resta «Elimina».');
  }

  const esito = await archiviaAttivita(admin, {
    idAttivita: targetId,
    da: caller.id,
    motivo: corpo.motivo,
    nota: typeof corpo.nota === 'string' ? corpo.nota : null,
    nomeAttivita: target.store_name ?? null,
  });
  if (!esito.ok) {
    if ('motivo' in esito && esito.motivo === 'abbonamento_con_carta') return ApiErrors.conflict(esito.errore);
    // R04-001 — Ordini pagati ancora aperti (o soldi del negozio da incassare): 409 col numero, niente archivio.
    if ('motivo' in esito && esito.motivo === 'ordini_aperti') {
      return apiError(409, esito.errore, 'CONFLICT', { ordiniAperti: esito.ordiniAperti });
    }
    logger.error('admin archivia: non riuscita', { targetId, errore: esito.errore });
    return ApiErrors.internal(esito.errore);
  }
  if (esito.giaArchiviata) return NextResponse.json({ ok: true, giaArchiviata: true });

  // Il log dice sempre dove è finito l'avviso a n8n: «spento» se manca l'indirizzo.
  logger.info('admin archivia: fatto', { targetId, n8n: esito.n8n, contantiFermati: esito.contantiFermati });

  await writeAudit({
    actorId: caller.id,
    action: 'user.archivia',
    targetTable: 'profiles',
    targetId,
    metadata: { role: target.role, motivo: corpo.motivo, n8n: esito.n8n, contantiFermati: esito.contantiFermati },
  });

  return NextResponse.json({ ok: true, archiviata: { id: targetId, n8n: esito.n8n } });
}

// Stesso tetto di «Elimina»: 20 all'ora per amministratore.
export const POST = withAdminAuthRateLimit(
  { name: 'admin-archivia-attivita', max: 20, windowMs: 60 * 60_000 },
  ({ req, user, params }) => handler(req, user, String(params.id)),
);
