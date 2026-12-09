import { type NextResponse } from 'next/server';
import { withSellerAuth, withSellerAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors, apiSuccess } from '@/lib/api/responses';
import { CorpoTroppoGrande, jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { logger } from '@/lib/logger';
import { getAdminSupabase } from '@/lib/supabase/server';
import {
  collegamentoDaAmbiente,
  corpoPerIlPannello,
  leggiMessaggio,
  mandaAlPannello,
  telefonoPerLaRisposta,
  type ProfiloDelNegozio,
} from '@/lib/ad/scrivi-all-ad';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Il Pannello dell'AD scrive nella coda e chiama n8n prima di rispondere (fino a ~25 s).
export const maxDuration = 30;

/**
 * /api/seller/scrivi-all-ad — IL NEGOZIO SCRIVE ALL'AD (Nicola, 9/12/2026, lib/ad/scrivi-all-ad.ts).
 *
 * GET: il numero a cui rispondere che il sito conosce già, e se il collegamento con l'AD è acceso.
 * POST { testo, telefono? }: il messaggio parte verso l'Ufficio del Pannello dell'AD. L'AD prepara la bozza, Nicola
 * la manda su WhatsApp. Solo per il negozio approvato: è uno strumento del pannello completo, come era il Copilot.
 * Il nome e l'id del negozio li legge il server dal profilo: dal corpo arrivano solo il testo e, se c'è, il telefono.
 */

const COLONNE = 'id, store_name, full_name, email, store_phone, phone';

async function profiloDelNegozio(id: string): Promise<ProfiloDelNegozio | null> {
  const { data, error } = await getAdminSupabase().from('profiles').select(COLONNE).eq('id', id).maybeSingle();
  if (error || !data) return null;
  return data as ProfiloDelNegozio;
}

export const GET = withSellerAuth(async ({ user }): Promise<NextResponse> => {
  const profilo = await profiloDelNegozio(user.id);
  return apiSuccess({
    telefono: profilo ? telefonoPerLaRisposta({ telefono: '' }, profilo) : '',
    collegato: collegamentoDaAmbiente().acceso,
  });
});

export const POST = withSellerAuthRateLimit(
  // Il conto vero (5 al giorno per negozio) lo tiene il Pannello sulla sua coda; questo ferma chi insiste.
  { name: 'seller-scrivi-all-ad', max: 8, windowMs: 24 * 60 * 60_000 },
  async ({ req, user }): Promise<NextResponse> => {
    let corpo: unknown;
    try {
      corpo = await jsonRichiesta(req, TETTO_JSON);
    } catch (errore) {
      if (errore instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge(errore.message);
      return ApiErrors.invalidRequest('JSON non valido');
    }
    const letto = leggiMessaggio(corpo);
    if (!letto.ok) return ApiErrors.invalidRequest(letto.errore);

    const filo = collegamentoDaAmbiente();
    if (!filo.acceso) {
      logger.warn('[scrivi-all-ad] collegamento con l’AD spento', { motivo: filo.motivo });
      return ApiErrors.unavailable('Il collegamento con l’AD non è ancora acceso. Per ora scrivici su WhatsApp.');
    }
    const profilo = await profiloDelNegozio(user.id);
    if (!profilo) return ApiErrors.unavailable('Non riesco a leggere i dati del tuo negozio adesso. Riprova fra poco.');

    const esito = await mandaAlPannello(filo, corpoPerIlPannello(letto.messaggio, profilo));
    if (esito.stato === 'tetto') return ApiErrors.rateLimited(3600, esito.messaggio);
    if (esito.stato === 'non_partito') return ApiErrors.badGateway(esito.messaggio);
    if (esito.stato === 'incerto') {
      logger.warn('[scrivi-all-ad] esito incerto', { userId: user.id });
      return apiSuccess({ inviato: false, incerto: true, messaggio: esito.messaggio });
    }

    // La traccia del messaggio sta nella coda dell'Ufficio dell'AD, col testo: qui non se ne fa una seconda copia.
    return apiSuccess({ inviato: true });
  },
);
