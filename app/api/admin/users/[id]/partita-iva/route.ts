import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getAdminSupabase } from '@/lib/supabase/server';
import { getClientIp } from '@/lib/rate-limit';
import { withAdminAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors } from '@/lib/api/responses';
import { writeAudit } from '@/lib/audit';
import { jsonRichiesta, CorpoTroppoGrande, TETTO_JSON } from '@/lib/api/corpo';
import { normalizzaPartitaIva, partitaIvaValida } from '@/lib/admin/regole-approvazione';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';

/**
 * 3/12/2026 — LA PARTITA IVA LA SCRIVE NICOLA, COL TITOLARE ACCANTO.
 *
 * Il titolare entrato dal link del preventivo non scrive la partita IVA: il link non la chiede, e
 * l'approvazione la pretende. Nicola, il 3/12: «andrò io da lui in negozio e inserirò la sua partita
 * IVA insieme a lui». Dal pannello Utenti la partita IVA si poteva solo leggere
 * (…/kyc): per scriverla bisognava entrare nell'account del titolare, dal suo telefono.
 *
 * Qui lo staff la scrive o la corregge per un negozio, in qualunque stato (anche già approvato:
 * cambiarla «si chiede all'assistenza», e l'assistenza è questa). Stesso controllo della cifra finale
 * dell'approvazione. Ogni scrittura va nel registro, con la partita IVA di prima e quella nuova.
 */
const Corpo = z.object({ partitaIva: z.string().min(1).max(32) });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function handler(req: NextRequest, caller: { id: string }, targetId: string) {
  if (!UUID.test(targetId)) return ApiErrors.invalidRequest('ID non valido');

  let corpo: unknown;
  try {
    corpo = await jsonRichiesta(req, TETTO_JSON);
  } catch (errore) {
    if (errore instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge(errore.message);
    return ApiErrors.invalidRequest('Richiesta non leggibile');
  }
  const esito = Corpo.safeParse(corpo);
  if (!esito.success) return ApiErrors.invalidRequest('Scrivi la partita IVA.');

  const piva = normalizzaPartitaIva(esito.data.partitaIva);
  if (!partitaIvaValida(piva)) {
    return ApiErrors.invalidRequest('Questa partita IVA non è valida: controlla le 11 cifre.');
  }

  const admin = getAdminSupabase();
  const { data: profilo, error: errLettura } = await admin
    .from('profiles')
    .select('role, business_vat_number')
    .eq('id', targetId)
    .maybeSingle();
  if (errLettura) {
    logger.error('[admin-partita-iva] profilo non leggibile', { targetId, message: errLettura.message });
    return ApiErrors.internal('Non è stato possibile salvare la partita IVA.');
  }
  if (!profilo) return ApiErrors.notFound('Utente non trovato.');
  if (profilo.role !== 'seller') return ApiErrors.conflict('La partita IVA si scrive solo per un negozio.');

  const prima = (profilo.business_vat_number as string | null) ?? null;
  if (prima === piva) return NextResponse.json({ ok: true, partitaIva: piva });

  const { error, count } = await admin
    .from('profiles')
    .update({ business_vat_number: piva }, { count: 'exact' })
    .eq('id', targetId)
    .eq('role', 'seller');
  if (error) {
    logger.error('[admin-partita-iva] scrittura fallita', { targetId, message: error.message });
    return ApiErrors.internal('Non è stato possibile salvare la partita IVA.');
  }
  if (count === 0) return ApiErrors.conflict('Il profilo è cambiato mentre salvavi: riapri la scheda e riprova.');

  await writeAudit({
    actorId: caller.id,
    action: 'kyc.partita_iva',
    targetTable: 'profiles',
    targetId,
    metadata: { evento: 'partita_iva_scritta_dallo_staff', prima, dopo: piva },
    ip: getClientIp(req),
    userAgent: req.headers.get('user-agent') ?? undefined,
  });

  return NextResponse.json({ ok: true, partitaIva: piva });
}

export const POST = withAdminAuthRateLimit(
  { name: 'admin-partita-iva', max: 30, windowMs: 60 * 60_000 },
  ({ req, user, params }) => handler(req, user, String(params.id)),
);
