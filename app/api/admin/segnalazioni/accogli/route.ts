import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAdminSupabase } from '@/lib/supabase/server';
import { withAdminAuth } from '@/lib/api/middleware';
import { ApiErrors } from '@/lib/api/responses';
import { writeAudit } from '@/lib/audit';
import { jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { colonnaNonTrovata } from '@/lib/db/migrazione-148';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';

/**
 * 12/11/2026 (R02-003) — ACCOGLIERE UNA SEGNALAZIONE SU UN PRODOTTO LO TOGLIE DAVVERO.
 *
 * «Accolta (il contenuto va tolto)» aggiornava solo la riga della segnalazione: il prodotto
 * restava in vetrina, e intanto a chi aveva segnalato e al venditore partiva «il contenuto è
 * stato rimosso». Adesso la pagina passa di qui PRIMA di registrare la decisione: il prodotto
 * va in bozza (fuori dalla vetrina: si vede solo con status 'available'), l'azione finisce nel
 * registro, e solo se la scrittura è riuscita la decisione e il suo esito partono.
 */
const Corpo = z.object({
  id: z.string().uuid(),
  // 03/12/2026 (ondata 3) — «rimetti» vale solo per una recensione: la torna a far vedere.
  azione: z.enum(['togli', 'rimetti']).default('togli'),
  motivo: z.string().trim().max(500).optional(),
});

/**
 * 03/12/2026 (ondata 3) — UNA RECENSIONE ACCOLTA SI NASCONDE, NON SI CANCELLA.
 *
 * I Termini promettono di togliere le recensioni non genuine, ma da qui si toglievano solo i
 * prodotti: una recensione accolta restava pubblicata, o si poteva solo cancellare. Adesso la
 * riga resta nel database con nascosta_il, nascosta_da e il motivo (migrazione 999zo): la regola
 * di lettura la toglie al pubblico e dalle medie. L'autore riceve una notifica semplice.
 * «rimetti» la fa tornare visibile. Senza la migrazione non si nasconde niente e lo si dice.
 */
const COLONNE_NASCOSTA = ['nascosta_il', 'nascosta_da', 'motivo_nascosta'] as const;
const SERVE_LA_MIGRAZIONE =
  'Per nascondere una recensione serve prima una modifica al database. Finché non c\'è, la recensione resta visibile.';
type RigaRecensione = { id: string; user_id: string | null; product_id?: string | null; store_id?: string | null };

async function nascondiORimetti(
  admin: ReturnType<typeof getAdminSupabase>,
  recensioneId: string,
  nascondi: boolean,
  adminId: string,
  motivo: string | undefined,
): Promise<NextResponse> {
  const patch = nascondi
    ? { nascosta_il: new Date().toISOString(), nascosta_da: adminId, motivo_nascosta: motivo || 'Segnalazione accolta dallo staff' }
    : { nascosta_il: null, nascosta_da: null, motivo_nascosta: null };
  // «recensione» vale per due tabelle (prodotti e negozi): si prova la prima, poi la seconda.
  for (const tabella of ['reviews', 'store_reviews'] as const) {
    // R04-009 — «togli» scrive solo dove nascosta_il è ancora vuoto: un secondo «togli» non riscrive la data
    // né rimanda l'avviso all'autore. «rimetti» non ha filtro.
    const { data, error } = tabella === 'reviews'
      ? await (nascondi
        ? admin.from('reviews').update(patch).eq('id', recensioneId).is('nascosta_il', null)
        : admin.from('reviews').update(patch).eq('id', recensioneId)).select('id, user_id, product_id')
      : await (nascondi
        ? admin.from('store_reviews').update(patch).eq('id', recensioneId).is('nascosta_il', null)
        : admin.from('store_reviews').update(patch).eq('id', recensioneId)).select('id, user_id, store_id');
    if (error && colonnaNonTrovata(error, COLONNE_NASCOSTA)) {
      logger.warn('[segnalazioni] recensione non nascosta: manca la migrazione 999zo', { recensione: recensioneId });
      return NextResponse.json(
        { ok: false, error: { code: 'MIGRAZIONE_MANCANTE', message: SERVE_LA_MIGRAZIONE } },
        { status: 409 },
      );
    }
    if (error) {
      logger.error('[segnalazioni] recensione non aggiornata', { recensione: recensioneId, tabella, error: error.message });
      return ApiErrors.internal(nascondi ? 'Non sono riuscito a nascondere la recensione' : 'Non sono riuscito a rimettere visibile la recensione');
    }
    const riga = ((data ?? []) as RigaRecensione[])[0];
    if (!riga) {
      if (nascondi) {
        // Nessuna riga toccata: o non è in questa tabella, o è già nascosta (niente nuova data, niente nuovo avviso).
        const { data: esiste } = await admin.from(tabella).select('id').eq('id', recensioneId).maybeSingle();
        if (esiste) return NextResponse.json({ ok: true, recensione: recensioneId, nascosta: true, giaNascosta: true }, { status: 200 });
      }
      continue;
    }
    logger.info('[segnalazioni] recensione ' + (nascondi ? 'nascosta' : 'rimessa visibile'), { recensione: riga.id, tabella, admin: adminId });
    const link = riga.product_id ? `/product/${riga.product_id}` : riga.store_id ? `/store/${riga.store_id}` : null;
    let autoreAvvisato = false;
    if (riga.user_id) {
      const { error: erroreNotifica } = await admin.from('notifications').insert({
        user_id: riga.user_id,
        category: 'system',
        title: nascondi ? 'La tua recensione è stata nascosta' : 'La tua recensione è di nuovo visibile',
        body: nascondi
          ? 'Abbiamo ricevuto una segnalazione e l\'abbiamo controllata. La tua recensione ora non si vede più. Se pensi che sia un errore, scrivici.'
          : 'L\'abbiamo controllata di nuovo. Adesso la tua recensione si vede come prima.',
        link,
      });
      // La recensione è già nascosta: una notifica caduta non la fa tornare indietro, ma si dice.
      if (erroreNotifica) logger.error('[segnalazioni] autore della recensione non avvisato', { recensione: riga.id, error: erroreNotifica.message });
      else autoreAvvisato = true;
    }
    return NextResponse.json({ ok: true, recensione: riga.id, nascosta: nascondi, autoreAvvisato }, { status: 200 });
  }
  // Non c'è in nessuna delle due tabelle: cancellata da chi l'aveva scritta, quindi è già fuori.
  if (!nascondi) return ApiErrors.notFound('La recensione non c\'è più');
  return NextResponse.json({ ok: true, recensione: recensioneId, giaAssente: true }, { status: 200 });
}

/**
 * 05/12/2026 (R16-001) — UN MESSAGGIO ACCOLTO SI NASCONDE, NON SI CANCELLA.
 *
 * Da qui un messaggio della chat non si poteva togliere: la segnalazione restava senza decisione.
 * Adesso la riga resta nel database con nascosto_il, nascosto_da e il motivo: la regola di lettura
 * (migrazione nuova) lo toglie ai due della conversazione e lascia vederlo allo staff. Senza la
 * migrazione non si nasconde niente e lo si dice. Come per le recensioni, si scrive solo dove
 * nascosto_il è ancora vuoto: un secondo «Accolta» non riscrive il quando e il chi. Zero righe
 * toccate: o è già nascosto, o non c'è più; in tutti e due i casi dalla chat è già fuori e la
 * decisione si può registrare.
 */
const COLONNE_NASCOSTO = ['nascosto_il', 'nascosto_da', 'motivo_nascosto'] as const;
const SERVE_LA_MIGRAZIONE_MESSAGGIO =
  'Per nascondere un messaggio serve prima una modifica al database. Finché non c\'è, il messaggio resta visibile.';

async function nascondiMessaggio(
  admin: ReturnType<typeof getAdminSupabase>,
  messaggioId: string,
  adminId: string,
  motivo: string | undefined,
): Promise<NextResponse> {
  const patch = { nascosto_il: new Date().toISOString(), nascosto_da: adminId, motivo_nascosto: motivo || 'Segnalazione accolta dallo staff' };
  const { data, error } = await admin
    .from('messages')
    // Le colonne arrivano con la migrazione nuova: i tipi generati del database non le conoscono ancora
    // (per questo il filtro «is null» si scrive con .filter: senza la colonna la scrittura cade, e qui
    // sotto si risponde che serve la migrazione).
    .update(patch as never)
    .eq('id', messaggioId)
    .filter('nascosto_il', 'is', null)
    .select('id');
  if (error && colonnaNonTrovata(error, COLONNE_NASCOSTO)) {
    logger.warn('[segnalazioni] messaggio non nascosto: manca la migrazione', { messaggio: messaggioId });
    return NextResponse.json(
      { ok: false, error: { code: 'MIGRAZIONE_MANCANTE', message: SERVE_LA_MIGRAZIONE_MESSAGGIO } },
      { status: 409 },
    );
  }
  if (error) {
    logger.error('[segnalazioni] messaggio non nascosto', { messaggio: messaggioId, error: error.message });
    return ApiErrors.internal('Non sono riuscito a nascondere il messaggio');
  }
  if (!data || data.length === 0) {
    // Nessuna riga toccata: o è già nascosto (niente nuova data, niente nuovo «chi»), o non c'è più.
    const { data: esiste } = await admin.from('messages').select('id').eq('id', messaggioId).maybeSingle();
    if (esiste) return NextResponse.json({ ok: true, messaggio: messaggioId, nascosto: true, giaNascosto: true }, { status: 200 });
    return NextResponse.json({ ok: true, messaggio: messaggioId, giaAssente: true }, { status: 200 });
  }
  logger.info('[segnalazioni] messaggio nascosto', { messaggio: messaggioId, admin: adminId });
  return NextResponse.json({ ok: true, messaggio: messaggioId, nascosto: true }, { status: 200 });
}

export const POST = withAdminAuth(async ({ user, req }): Promise<NextResponse> => {
  let corpo;
  try {
    corpo = Corpo.parse(await jsonRichiesta(req, TETTO_JSON));
  } catch {
    return ApiErrors.invalidRequest('Segnalazione non valida');
  }

  const admin = getAdminSupabase();
  const { data: segnalazione, error: erroreLettura } = await admin
    .from('segnalazioni')
    .select('id, tipo, oggetto_id')
    .eq('id', corpo.id)
    .maybeSingle();
  if (erroreLettura) return ApiErrors.internal('Non riesco a leggere la segnalazione');
  if (!segnalazione) return ApiErrors.notFound('Segnalazione non trovata');
  const s = segnalazione as { id: string; tipo: string; oggetto_id: string };
  if (s.tipo === 'recensione') {
    return nascondiORimetti(admin, s.oggetto_id, corpo.azione === 'togli', user.id, corpo.motivo);
  }
  if (corpo.azione === 'rimetti') {
    return ApiErrors.conflict('Da qui si rimette visibile solo una recensione.');
  }
  if (s.tipo === 'messaggio') {
    return nascondiMessaggio(admin, s.oggetto_id, user.id, corpo.motivo);
  }
  if (s.tipo !== 'prodotto') {
    return ApiErrors.conflict('Da qui si tolgono solo i prodotti, le recensioni e i messaggi.');
  }

  // 28/11/2026 (R01-010, onda 2) — IL VENDITORE LO RIMETTEVA IN VENDITA DA SOLO. La bozza da sola non
  // diceva «tolto dallo staff»: con «Attiva» il prodotto tornava in vetrina. Il segno
  // `tolto_dallo_staff_at` (migrazione 999k) lo tiene fuori finché lo staff non lo rimette
  // (rotta admin dei prodotti). Senza la migrazione si toglie lo stesso, senza il segno, e lo si dice.
  const tolto = { status: 'draft', tolto_dallo_staff_at: new Date().toISOString() };
  let { data: tolti, error: erroreScrittura } = await admin
    .from('products')
    .update(tolto)
    .eq('id', s.oggetto_id)
    .select('id');
  if (erroreScrittura && colonnaNonTrovata(erroreScrittura, ['tolto_dallo_staff_at'])) {
    logger.warn('[segnalazioni] prodotto tolto senza il segno: manca la migrazione 999k', { prodotto: s.oggetto_id });
    ({ data: tolti, error: erroreScrittura } = await admin
      .from('products')
      .update({ status: 'draft' })
      .eq('id', s.oggetto_id)
      .select('id'));
  }
  if (erroreScrittura) return ApiErrors.internal('Non sono riuscito a togliere il prodotto');
  // Il prodotto non c'è più (cancellato dal venditore): dalla vetrina è già fuori, quindi «tolto»
  // è vero e la decisione si può registrare. Niente da scrivere nel registro.
  if (!tolti || tolti.length === 0) {
    return NextResponse.json({ ok: true, tolto: s.oggetto_id, giaAssente: true }, { status: 200 });
  }

  await writeAudit({
    actorId: user.id,
    action: 'product.hide',
    targetTable: 'products',
    targetId: s.oggetto_id,
    metadata: { origine: 'segnalazione-accolta', segnalazione: s.id, dopo: { status: 'draft', tolto_dallo_staff_at: tolto.tolto_dallo_staff_at } },
  });

  return NextResponse.json({ ok: true, tolto: s.oggetto_id }, { status: 200 });
});
