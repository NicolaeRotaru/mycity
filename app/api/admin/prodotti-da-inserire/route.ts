import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withAdminAuth } from '@/lib/api/middleware';
import { jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { getAdminSupabase } from '@/lib/supabase/server';
import { ApiErrors } from '@/lib/api/responses';
import { logger } from '@/lib/logger';
import { Disponibilita, leggiDisponibilita, salvaDisponibilita, type EsitoSalvataggio } from '@/lib/agenzia/prodotti-da-inserire';

export const runtime = 'nodejs';

/**
 * I NEGOZI DA RIEMPIRE, PER NICOLA — 3/12/2026 (lib/agenzia/prodotti-da-inserire.ts).
 *
 * GET: i negozi entrati «Solo MyCity» (preventivo accettato senza abbonamento), con l'appuntamento, quanti prodotti
 * ha detto il titolare, in che giorni e momenti si può passare, e quanti prodotti sono già nella vetrina (in vendita,
 * `status = 'available'`). In cima l'appuntamento più vicino che deve ancora venire; poi chi non ce l'ha; in fondo gli
 * appuntamenti passati, dal più recente. Le attività archiviate (999zi) non ci sono. Appuntamento (999b) e risposte
 * (999zn) si leggono a parte: senza quelle colonne la lista si apre lo stesso, vuota di quei dati.
 * POST: Nicola scrive o corregge le risposte (per esempio dette al telefono).
 */
type Profilo = { store_name: string | null; store_address: string | null; is_approved: boolean | null };
type RigaPreventivo = { seller_id: string; accettato_il: string | null; profiles: Profilo | Profilo[] };

/** PostgREST dà al massimo 1000 righe per lettura (supabase/config.toml, max_rows): si legge a pagine. */
const PAGINA = 1000;
const PAGINE_MASSIME = 50;

/** Un appuntamento iniziato da meno di 3 ore vale ancora «in corso» (la visita al negozio dura una mattina o un pomeriggio). */
const FINESTRA_IN_CORSO_MS = 3 * 60 * 60 * 1000;

/** Quanti prodotti in vendita ha ogni negozio. `null` se una pagina non si legge: meglio «non contati» di un numero falso. */
async function contaInVetrina(admin: ReturnType<typeof getAdminSupabase>, ids: string[]): Promise<Map<string, number> | null> {
  const contati = new Map<string, number>();
  for (let pagina = 0; pagina < PAGINE_MASSIME; pagina++) {
    const da = pagina * PAGINA;
    const { data, error } = await admin.from('products').select('seller_id').eq('status', 'available').in('seller_id', ids).order('id').range(da, da + PAGINA - 1);
    if (error) {
      logger.warn('[admin] prodotti dei negozi da riempire non contati', { message: error.message });
      return null;
    }
    for (const p of (data ?? []) as { seller_id: string }[]) contati.set(p.seller_id, (contati.get(p.seller_id) ?? 0) + 1);
    if ((data ?? []).length < PAGINA) return contati;
  }
  logger.warn('[admin] prodotti dei negozi da riempire: troppe pagine, conteggio fermato', { pagine: PAGINE_MASSIME });
  return null;
}

export const GET = withAdminAuth(async () => {
  const admin = getAdminSupabase();
  const negozi = await admin
    .from('preventivi_con_codice')
    .select('seller_id, accettato_il, profiles!inner(store_name, store_address, is_approved)')
    .eq('stato', 'accettato')
    .is('fascia_scelta', null)
    .order('accettato_il', { ascending: false })
    .limit(500);
  if (negozi.error) {
    logger.error('[admin] negozi da riempire non letti', { message: negozi.error.message });
    return ApiErrors.unavailable('Non riesco a leggere i negozi da riempire. Riprova fra poco.');
  }
  const tutte = (negozi.data ?? []) as unknown as RigaPreventivo[];
  // Le attività archiviate (999zi, archivio aperto) non si riempiono: fuori dalla lista. Senza la 999zi si va avanti.
  const archivio = tutte.length
    ? await admin.from('attivita_archiviate').select('id_attivita').in('id_attivita', tutte.map((r) => r.seller_id)).is('riaperta_il', null).limit(PAGINA)
    : { data: [], error: null };
  if (archivio.error) logger.warn('[admin] archivio non letto: la lista può contenere attività archiviate', { message: archivio.error.message });
  const archiviate = new Set(((archivio.error ? [] : archivio.data ?? []) as { id_attivita: string }[]).map((a) => a.id_attivita));
  const righe = tutte.filter((r) => !archiviate.has(r.seller_id));
  const ids = righe.map((r) => r.seller_id);
  if (ids.length === 0) return NextResponse.json({ ok: true, data: [] }, { status: 200, headers: { 'Cache-Control': 'no-store' } });

  const [visite, risposte, contati] = await Promise.all([
    admin.from('preventivi_con_codice').select('seller_id, visita_il').in('seller_id', ids).limit(PAGINA),
    admin.from('preventivi_con_codice').select('seller_id, prodotti_stimati, giorni_disponibili, momenti_disponibili').in('seller_id', ids).limit(PAGINA),
    contaInVetrina(admin, ids),
  ]);
  if (risposte.error) logger.warn('[admin] risposte sui prodotti non lette: controlla la migrazione 999zn', { message: risposte.error.message });

  const visitaDi = new Map(((visite.error ? [] : visite.data ?? []) as { seller_id: string; visita_il: string | null }[]).map((v) => [v.seller_id, v.visita_il]));
  const risposteDi = new Map(((risposte.error ? [] : risposte.data ?? []) as Record<string, unknown>[]).map((r) => [String(r.seller_id), leggiDisponibilita(r)]));
  const adesso = Date.now();
  /**
   * 0 = appuntamento che deve venire o in corso, 1 = nessun appuntamento, 2 = appuntamento passato.
   * R03-006 — Un appuntamento iniziato da meno di `FINESTRA_IN_CORSO_MS` è «in corso»: Nicola è ancora lì, e il
   * negozio resta in cima invece di scendere sotto quelli senza appuntamento.
   */
  const gruppo = (v: string | null) => (!v ? 1 : new Date(v).getTime() >= adesso - FINESTRA_IN_CORSO_MS ? 0 : 2);

  const dati = righe
    .map((r) => {
      const profilo = Array.isArray(r.profiles) ? r.profiles[0] : r.profiles;
      return {
        sellerId: r.seller_id,
        negozio: profilo?.store_name?.trim() || 'Negozio senza nome',
        indirizzo: profilo?.store_address ?? null,
        // La vetrina pubblica si apre solo dopo l'approvazione (app/store/[id]/layout.tsx): prima il link darebbe 404.
        approvato: profilo?.is_approved === true,
        accettatoIl: r.accettato_il,
        visitaIl: visitaDi.get(r.seller_id) ?? null,
        disponibilita: risposteDi.get(r.seller_id) ?? null,
        // `null` = non contati (lettura caduta): la pagina non scrive «0 inseriti» quando non lo sa.
        prodottiInseriti: contati ? contati.get(r.seller_id) ?? 0 : null,
      };
    })
    // Stabile: a parità di gruppo, chi non ha l'appuntamento resta dal preventivo accettato più di recente.
    .sort((a, b) => {
      const ga = gruppo(a.visitaIl);
      const gb = gruppo(b.visitaIl);
      if (ga !== gb) return ga - gb;
      if (ga === 0) return a.visitaIl!.localeCompare(b.visitaIl!);
      if (ga === 2) return b.visitaIl!.localeCompare(a.visitaIl!);
      return 0;
    });
  return NextResponse.json({ ok: true, data: dati }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
});

const Scrivi = z.object({ sellerId: z.string().uuid('Negozio non valido.'), disponibilita: Disponibilita });

export const POST = withAdminAuth(async ({ req, user }) => {
  let corpo: z.infer<typeof Scrivi>;
  try {
    const esito = Scrivi.safeParse(await jsonRichiesta(req, TETTO_JSON));
    if (!esito.success) return ApiErrors.invalidRequest(esito.error.issues[0]?.message ?? 'Dati non validi');
    corpo = esito.data;
  } catch {
    return ApiErrors.invalidRequest('Richiesta non leggibile');
  }
  // R03-007 — Il messaggio dà la colpa alla 999zn solo se manca davvero; il guasto è annotato da salvaDisponibilita.
  const visto: { esito: EsitoSalvataggio } = { esito: 'guasto' };
  await salvaDisponibilita(getAdminSupabase(), corpo.sellerId, corpo.disponibilita, (e) => { visto.esito = e; });
  const esito = visto.esito;
  if (esito === 'migrazione') return ApiErrors.unavailable('Non sono riuscito a salvare: manca la migrazione 999zn nel database.');
  if (esito === 'nessun-preventivo') return ApiErrors.notFound('Questo negozio non ha un preventivo a cui salvare le risposte.');
  if (esito === 'guasto') return ApiErrors.unavailable('Non sono riuscito a salvare: il database non ha risposto. Riprova fra poco.');
  logger.info('[admin] risposte sui prodotti scritte', { sellerId: corpo.sellerId, da: user.id });
  return NextResponse.json({ ok: true, data: corpo.disponibilita }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
});
