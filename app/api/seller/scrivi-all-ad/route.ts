import { type NextResponse } from 'next/server';
import { withSellerAuth } from '@/lib/api/middleware';
import { rateLimitAsync } from '@/lib/rate-limit';
import { ApiErrors, apiSuccess } from '@/lib/api/responses';
import { CorpoTroppoGrande, jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { logger } from '@/lib/logger';
import { getAdminSupabase } from '@/lib/supabase/server';
import { tabellaNonAncoraCreata } from '@/lib/digitalizzazione/tabella-mancante';
import { APERTE_MAX, MessaggioDelNegozio, PropostaSalvata, type StatoRichiesta } from '@/lib/ad/richieste-dei-negozi';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * /api/seller/scrivi-all-ad — IL NEGOZIO SCRIVE ALL'AD (Nicola, 9/12/2026, lib/ad/richieste-dei-negozi.ts).
 *
 * GET: le richieste del negozio che chiede, dalla più nuova, con lo stato e, quando c'è, l'esito.
 * POST { testo }: nasce una richiesta «da_fare». L'AD la prende al suo giro e prepara il lavoro; Nicola lo approva in
 * Admin e va nella vetrina. Qui il sito non risponde da solo e non chiama nessuna AI.
 * Solo per il negozio approvato: è uno strumento del pannello completo, come era il Copilot. Il negozio della riga è
 * sempre chi è collegato (`user.id`): dal corpo arriva solo il testo.
 */

/** Quante richieste mostra la pagina del negozio. */
const RICHIESTE_IN_PAGINA = 20;

type Riga = {
  id: string;
  testo: string;
  stato: StatoRichiesta;
  proposta: unknown;
  nota_nicola: string | null;
  esito: { cambiati?: unknown; non_entrati?: unknown } | null;
  creata_il: string;
  decisa_il: string | null;
};

const lista = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export const GET = withSellerAuth(async ({ user }): Promise<NextResponse> => {
  const { data, error } = await getAdminSupabase()
    .from('richieste_negozi')
    .select('id, testo, stato, proposta, nota_nicola, esito, creata_il, decisa_il')
    .eq('seller_id', user.id)
    .order('creata_il', { ascending: false })
    .limit(RICHIESTE_IN_PAGINA);
  if (error) {
    if (tabellaNonAncoraCreata(error)) return apiSuccess({ attiva: false, aperteMax: APERTE_MAX, richieste: [] });
    logger.error('[seller-scrivi-all-ad] richieste non lette', { message: error.message });
    return ApiErrors.unavailable('Non riesco a leggere le tue richieste adesso. Riprova fra poco.');
  }
  const richieste = ((data ?? []) as Riga[]).map((r) => {
    const proposta = PropostaSalvata.safeParse(r.proposta);
    // «Fatto» solo col lavoro scritto: «approvata» con l'esito ancora vuoto è il clic di Nicola mentre la scrittura è in
    // corso, e se la scrittura non passa la richiesta torna in attesa. Per il negozio è ancora in attesa.
    const fatta = r.stato === 'approvata' && r.esito != null;
    return {
      id: r.id,
      testo: r.testo,
      stato: r.stato === 'approvata' && !fatta ? 'in_attesa' : r.stato,
      creataIl: r.creata_il,
      decisaIl: fatta || r.stato !== 'approvata' ? r.decisa_il : null,
      // Il messaggio dell'AD e le modifiche il negozio li legge solo dopo il sì di Nicola e la scrittura; la nota di
      // Nicola solo quando la richiesta non si fa (quella di un «rimanda» è per l'AD, non per il negozio).
      messaggio: fatta && proposta.success ? proposta.data.messaggio : null,
      cambiati: fatta ? lista(r.esito?.cambiati) : [],
      nonEntrati: fatta ? lista(r.esito?.non_entrati) : [],
      nota: r.stato === 'scartata' ? r.nota_nicola : null,
    };
  });
  return apiSuccess({ attiva: true, aperteMax: APERTE_MAX, richieste });
});

// Il freno (8 invii in 24 ore) conta solo gli invii che passano la validazione e il tetto delle richieste aperte:
// un testo troppo corto o il «hai già 5 richieste aperte» non consumano un invio del negozio.
const FRENO = { name: 'seller-scrivi-all-ad', max: 8, windowMs: 24 * 60 * 60_000 };

export const POST = withSellerAuth(
  async ({ req, user }): Promise<NextResponse> => {
    let corpo: unknown;
    try {
      corpo = await jsonRichiesta(req, TETTO_JSON);
    } catch (errore) {
      if (errore instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge(errore.message);
      return ApiErrors.invalidRequest('Messaggio non leggibile.');
    }
    const letto = MessaggioDelNegozio.safeParse(corpo);
    if (!letto.success) return ApiErrors.invalidRequest(letto.error.issues[0]?.message ?? 'Scrivi cosa ti serve.');

    const admin = getAdminSupabase();
    // Una lettura vera (non `head`): su una tabella che non c'è il `head` torna senza errore, e la richiesta sembrerebbe
    // partita (lo stesso tranello delle schede dalle foto).
    const { data: aperte, error: erroreAperte } = await admin
      .from('richieste_negozi')
      .select('id')
      .eq('seller_id', user.id)
      .in('stato', ['da_fare', 'in_attesa'])
      .limit(APERTE_MAX);
    if (erroreAperte) {
      if (tabellaNonAncoraCreata(erroreAperte)) return ApiErrors.unavailable('Questa funzione si accende a breve. Per ora scrivici dall\'assistenza.');
      logger.error('[seller-scrivi-all-ad] richieste aperte non lette', { message: erroreAperte.message });
      return ApiErrors.unavailable('Non riesco a salvare la richiesta adesso. Riprova fra poco.');
    }
    if ((aperte ?? []).length >= APERTE_MAX) {
      return ApiErrors.conflict(`Hai già ${APERTE_MAX} richieste aperte: aspetta che l'AD le finisca, poi scrivi la prossima.`);
    }

    const freno = await rateLimitAsync({ key: `${FRENO.name}:${user.id}`, max: FRENO.max, windowMs: FRENO.windowMs });
    if (!freno.allowed) return ApiErrors.rateLimited(freno.retryAfterSec);

    const { data: nata, error } = await admin
      .from('richieste_negozi')
      .insert({ seller_id: user.id, testo: letto.data.testo })
      .select('id, stato, creata_il')
      .single();
    if (error || !nata) {
      if (tabellaNonAncoraCreata(error)) return ApiErrors.unavailable('Questa funzione si accende a breve. Per ora scrivici dall\'assistenza.');
      logger.error('[seller-scrivi-all-ad] richiesta non salvata', { message: error?.message });
      return ApiErrors.unavailable('Non riesco a salvare la richiesta adesso. Riprova fra poco.');
    }
    return apiSuccess(nata as { id: string; stato: StatoRichiesta; creata_il: string }, { status: 201 });
  },
);
