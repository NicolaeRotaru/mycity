import { withSellerAnchePendingRateLimit } from '@/lib/api/middleware';
import { ApiErrors, apiSuccess } from '@/lib/api/responses';
import { CorpoTroppoGrande, jsonRichiesta } from '@/lib/api/corpo';
import { getServerSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { leggiFondamenta } from '@/lib/digitalizzazione/leggi-fondamenta';
import { controllaNumeriDichiarati } from '@/lib/digitalizzazione/fondamenta';
import { tabellaNonAncoraCreata } from '@/lib/digitalizzazione/tabella-mancante';

export const runtime = 'nodejs';

/**
 * LE FONDAMENTA DELLE DODICI VOCI — 4/12/2026. GET le legge, PUT salva i tre numeri dichiarati.
 *
 * Nicola: «di tutte e undici (le basi)… le fondamenta in verità». Il riquadro «La tua attività su 12
 * voci» chiede qui quello che il negozio ha scritto (incasso dell'anno, linea, persone) e quello che
 * ha fatto su MyCity (vendite dell'anno, scheda dalla foto usata, collaboratori entrati, cassa
 * collegata). Tutto col client della SESSIONE del negozio: le regole di accesso di migrations/999zq
 * valgono anche qui, e l'id viene sempre dall'accesso, mai dalla richiesta.
 *
 * Prima della migrazione le tabelle non ci sono: GET risponde lo stesso (i dati che mancano sono
 * «non lo so»), PUT risponde 503 e il modulo non compare nemmeno.
 */

const TETTO = 2 * 1024;

export const GET = withSellerAnchePendingRateLimit({ name: 'seller-dodici-voci-leggi', max: 60, windowMs: 60_000 }, async ({ user }) => {
  try {
    const supa = await getServerSupabase();
    const lettura = await leggiFondamenta(supa, user.id);
    return apiSuccess(lettura, { headers: { 'Cache-Control': 'no-store' } });
  } catch (errore) {
    logger.error('[dodici-voci] non lette', { userId: user.id, errore: String(errore) });
    return ApiErrors.unavailable('Non sono riuscito a leggere i tuoi numeri. Riprova fra poco.');
  }
});

export const PUT = withSellerAnchePendingRateLimit({ name: 'seller-dodici-voci-salva', max: 10, windowMs: 60_000 }, async ({ user, req }) => {
  let corpo: unknown;
  try {
    corpo = await jsonRichiesta(req, TETTO);
  } catch (errore) {
    if (errore instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge(errore.message);
    return ApiErrors.invalidRequest('Richiesta non leggibile');
  }
  const esito = controllaNumeriDichiarati(corpo);
  if (!esito.ok) return ApiErrors.invalidRequest('Controlla i numeri segnati', { errori: esito.errori });

  try {
    const supa = await getServerSupabase();
    const { error } = await supa.from('numeri_del_negozio_dichiarati').upsert(
      {
        seller_id: user.id,
        incasso_annuo_euro: esito.numeri.incassoAnnuoEuro,
        linea_mbps: esito.numeri.lineaMbps,
        persone_che_lavorano: esito.numeri.personeCheLavorano,
        aggiornato_il: new Date().toISOString(),
      },
      { onConflict: 'seller_id' },
    );
    if (error) {
      if (tabellaNonAncoraCreata(error)) return ApiErrors.unavailable('Questa parte non è ancora attiva.');
      // 42501: le regole di accesso hanno detto no (per esempio, non è un negozio).
      if (error.code === '42501') return ApiErrors.forbidden('Solo un negozio può scrivere i suoi numeri.');
      logger.error('[dodici-voci] numeri non salvati', { userId: user.id, message: error.message });
      return ApiErrors.unavailable('Non sono riuscito a salvare. Riprova fra poco.');
    }
    return apiSuccess({ numeri: esito.numeri });
  } catch (errore) {
    logger.error('[dodici-voci] numeri non salvati', { userId: user.id, errore: String(errore) });
    return ApiErrors.unavailable('Non sono riuscito a salvare. Riprova fra poco.');
  }
});
