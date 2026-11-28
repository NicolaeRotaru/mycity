import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getAdminSupabase, getServerSupabase } from '@/lib/supabase/server';
import { withAdminAuth } from '@/lib/api/middleware';
import { apiSuccess, ApiErrors } from '@/lib/api/responses';
import { rateLimitAsync, getClientIp } from '@/lib/rate-limit';
import { logger } from '@/lib/logger';
import { AI_NEGOZI_ACCESA } from '@/lib/funzioni-al-lancio';
import { AiCallError, mapAiError } from '@/lib/ai/run';
import {
  fetchExternalSnapshot,
  isStale,
  type Marketplace,
  type ExternalData,
  ritentoDopoErroreConsentito,
  restituisciRitentoDopoErrore,
} from '@/lib/products/externalSync';

/**
 * GET/POST /api/products/[id]/external-refresh
 *
 * GET (pubblico): usato dalle pagine cliente. Restituisce SUBITO lo snapshot in
 * cache; se è scaduto (TTL) lancia un refresh in background con debounce — al
 * massimo ~1 chiamata AI per prodotto per TTL, anche sotto traffico.
 *
 * POST (admin): forza un refresh sincrono (ignora il TTL) per il bottone
 * "Aggiorna ora" del pannello prodotto admin.
 */
export const runtime = 'nodejs';

type Row = {
  external_source_url: string | null;
  external_marketplace: string | null;
  external_data: ExternalData | null;
  external_synced_at: string | null;
  external_sync_status: string | null;
};

/**
 * #25 — La lettura passa dalla sessione, non dalla chiave che scavalca le
 * regole. Prima anche la rotta pubblica leggeva col client amministrativo:
 * chiunque conoscesse l'identificativo di una bozza — un prodotto non ancora
 * pubblicato, o di un negozio sospeso — ne otteneva i dati esterni. Con il
 * client legato alla sessione decide la RLS, come per ogni altra lettura.
 * La SCRITTURA in sottofondo resta amministrativa: quella e' un lavoro del
 * server, non dell'utente.
 */
async function loadRow(id: string, comeVisitatore = false): Promise<Row | null> {
  const client = comeVisitatore ? await getServerSupabase() : getAdminSupabase();
  const { data } = await client
    .from('products')
    .select('external_source_url, external_marketplace, external_data, external_synced_at, external_sync_status')
    .eq('id', id)
    .single();
  return (data as Row | null) ?? null;
}

/**
 * 17/11/2026 (R03-007) — Il fornitore AI risponde 404: il modello configurato non
 * c'e' (piu'). Non e' un guasto di questo prodotto e riprovare non serve: si dice
 * come nelle rotte AI (`mapAiError`) e parte l'allarme sul modello.
 */
function modelloNonTrovato(err: unknown): boolean {
  return err instanceof AiCallError && err.status === 404;
}

/**
 * 27/11/2026 — Il budget AI finito (o la spesa di oggi che non si legge) non e' colpa del
 * prodotto: non va segnato «error», se no resta dietro il freno di sei ore anche quando il
 * budget torna.
 */
function fermoPerSpesaAi(err: unknown): boolean {
  return err instanceof AiCallError && (err.motivo === 'tetto_spesa' || err.motivo === 'spesa_sconosciuta');
}

/** Recupera lo snapshot fresco dal marketplace e lo salva. Best-effort. */
async function doRefresh(
  id: string,
  sourceUrl: string,
  marketplace: string | null,
  statoPrima: string | null,
  /** R02-010 (onda 2) — Vero se per questo tentativo si e' preso il permesso di sei ore (prodotto in errore, dal GET). */
  permessoDiSeiOrePreso = false,
): Promise<{ data: ExternalData; errore?: undefined } | { data: null; errore: unknown }> {
  const admin = getAdminSupabase();
  try {
    const extract = await fetchExternalSnapshot(sourceUrl, (marketplace as Marketplace) ?? undefined);
    const data = extract.external;
    await admin
      .from('products')
      .update({ external_data: data, external_synced_at: new Date().toISOString(), external_sync_status: 'idle' })
      .eq('id', id);
    return { data };
  } catch (err) {
    // Segna l'errore. 12/11/2026 (R04-011) — external_synced_at NON si tocca:
    // vuol dire «dati arrivati a quest'ora», e qui non e' arrivato niente. Il
    // freno contro i tentativi a raffica resta il cancello di 30 minuti per
    // prodotto nel GET.
    if (fermoPerSpesaAi(err)) {
      // Il prodotto torna com'era prima del tentativo (anche fuori da 'pending'), non in errore.
      logger.warn('external-refresh fermo per la spesa AI', { id });
      await admin.from('products').update({ external_sync_status: statoPrima }).eq('id', id);
      // R02-010 (onda 2) — Il prodotto non e' stato ritentato: il permesso di sei ore gli torna.
      if (permessoDiSeiOrePreso) await restituisciRitentoDopoErrore(id);
      return { data: null, errore: err };
    }
    if (modelloNonTrovato(err)) {
      logger.error('[ai] il fornitore non trova il modello: controllare AI_MODELLO_SMART', { feature: 'marketplace-import', id });
    } else {
      logger.warn('external-refresh fallito', { id, status: err instanceof Error ? err.message : 'err' });
    }
    await admin
      .from('products')
      .update({ external_sync_status: 'error' })
      .eq('id', id);
    // Onda 3 (R09-003) — L'ora dell'errore nel database: il freno di sei ore parte da qui, per ogni
    // copia del sito (ritentoDopoErroreConsentito). A parte e senza guardare l'esito: prima della
    // migrazione onda3_R09_1 la colonna non c'e', e lo stato 'error' qui sopra si scrive lo stesso.
    await admin
      .from('products')
      .update({ external_sync_error_at: new Date().toISOString() })
      .eq('id', id);
    return { data: null, errore: err };
  }
}

const idSchema = z.string().uuid();

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await ctx.params;
  if (!idSchema.safeParse(id).success) return ApiErrors.invalidRequest('ID non valido');

  // #208 — Un tetto per indirizzo IP. Questa rotta e' pubblica e, quando il
  // dato e' vecchio, fa partire una chiamata AI a pagamento: senza freno,
  // bastava chiedere in ciclo per far spendere. Il debounce sotto vale per
  // prodotto, quindi con mille prodotti valeva mille volte.
  const limitePerIp = await rateLimitAsync({
    key: `ext-refresh-ip:${getClientIp(_req)}`,
    max: 30,
    windowMs: 60_000,
  });
  if (!limitePerIp.allowed) return ApiErrors.rateLimited(limitePerIp.retryAfterSec);

  const row = await loadRow(id, true);
  if (!row || !row.external_source_url) return apiSuccess({ external: null });

  const stale = isStale(row.external_synced_at);
  const pending = row.external_sync_status === 'pending';

  // R04-011 — Con gli strumenti AI spenti non si scrive niente: si restituisce
  // quello che c'e', com'e', come fa il giro a orario (external-price-alerts).
  if (!AI_NEGOZI_ACCESA) {
    return apiSuccess({ external: row.external_data ?? null, synced_at: row.external_synced_at, stale });
  }

  // Path comune: dati freschi o refresh già in corso → nessuna chiamata AI.
  if (!stale || pending) {
    return apiSuccess({ external: row.external_data ?? null, synced_at: row.external_synced_at, stale: false });
  }

  // Gate in-memory (cheap) + lock in Postgres (cross-instance) per il debounce.
  const gate = await rateLimitAsync({ key: `ext-refresh:${id}`, max: 1, windowMs: 30 * 60_000 });
  // R04-011 (revisione) — Un prodotto in errore si ritenta al massimo ogni sei
  // ore, come quando il freno era scrivere «aggiornato adesso».
  const inErrore = row.external_sync_status === 'error';
  const ritentoOk = !inErrore || (gate.allowed && (await ritentoDopoErroreConsentito(id)));
  if (gate.allowed && ritentoOk) {
    const admin = getAdminSupabase();
    const { data: claimed } = await admin
      .from('products')
      .update({ external_sync_status: 'pending' })
      .eq('id', id)
      .neq('external_sync_status', 'pending')
      .select('id');
    if (claimed && claimed.length > 0) {
      // Fire-and-forget: il cliente riceve subito la cache, il fresco arriverà
      // alla prossima vista (l'app gira su processo Node persistente).
      void doRefresh(
        id,
        row.external_source_url,
        row.external_marketplace,
        row.external_sync_status,
        inErrore,
      );
    } else if (inErrore) {
      // Onda 3 (R09-003) — Il refresh l'ha preso un'altra richiesta: questa non ritenta, e il
      // permesso di sei ore che ha appena preso torna al prodotto.
      await restituisciRitentoDopoErrore(id);
    }
  }

  return apiSuccess({ external: row.external_data ?? null, synced_at: row.external_synced_at, stale: true });
}

export const POST = withAdminAuth(async ({ params }): Promise<NextResponse> => {
    const id = String(params.id);
    if (!idSchema.safeParse(id).success) return ApiErrors.invalidRequest('ID non valido');

    const row = await loadRow(id);
    if (!row || !row.external_source_url) return ApiErrors.invalidRequest('Prodotto senza sorgente esterna');

    const esito = await doRefresh(id, row.external_source_url, row.external_marketplace, row.external_sync_status);
    if (!esito.data) {
      // R03-007 — Un 404 del fornitore non e' «riprova»: le stesse parole delle rotte AI.
      if (modelloNonTrovato(esito.errore)) return ApiErrors.unavailable('Funzione AI momentaneamente non disponibile.');
      // R03-004 — Anche il tetto di spesa (503), il limite del fornitore (429) e la chiave rifiutata (401)
      // si dicono per quello che sono, con le parole di `mapAiError` (come le altre rotte AI): prima
      // l'admin leggeva «Riprova» anche a budget finito. Gli altri guasti restano «Riprova».
      const e = esito.errore;
      if (e instanceof AiCallError && (e.motivo === 'tetto_spesa' || e.status === 401 || e.status === 429 || e.status === 503)) {
        return mapAiError(e, 'marketplace-import');
      }
      return ApiErrors.badGateway('Aggiornamento non riuscito. Riprova.');
    }
    return apiSuccess({ external: esito.data, synced_at: new Date().toISOString() });
});
