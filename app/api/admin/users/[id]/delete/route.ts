import { NextResponse, type NextRequest } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { cancellaAccount } from '@/lib/account/cancellazione';
import { withAdminAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors } from '@/lib/api/responses';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

/**
 * Cancellazione di un account da parte di un admin.
 * Pipeline = a /api/account/delete ma:
 *  - target preso da [id] in URL (non dal token)
 *  - chiamante deve essere admin (verificato via DB)
 *  - admin non puo' cancellare se stesso da qui (anti lock-out)
 *  - errori dettagliati nel response (utile per debug, e' admin)
 */



async function handler(_req: NextRequest, caller: { id: string }, { params }: { params: { id: string } }) {
  const targetId = params.id;

  if (!targetId || targetId.length < 10) return ApiErrors.invalidRequest('ID utente non valido.');

  // 27/8/2026 (R009) — L'OPERAZIONE MENO REVERSIBILE DEL SITO LEGGEVA LA CHIAVE
  // DI SERVIZIO DA `process.env` A MANO, saltando sia `getAdminSupabase()` sia
  // il punto unico di lib/env.ts. Era la peggiore delle cinque copie: il giorno
  // in cui la chiave si ruota o le opzioni del client cambiano, questa e' la
  // rotta che si scopre rotta per ultima.
  let admin;
  try { admin = getAdminSupabase(); } catch { return ApiErrors.unavailable(); }

  // Anti lock-out
  if (caller.id === targetId) {
    return ApiErrors.invalidRequest('Non puoi eliminare il tuo stesso account da qui. Usa Impostazioni → Elimina account.');
  }

  // Esistenza target
  const { data: targetProfile, error: errTarget } = await admin
    .from('profiles')
    .select('id, role, full_name, store_name')
    .eq('id', targetId)
    .single();
  // 20/11/2026 (R04-002) — Un guasto del database non è «non trovato»: 500 «riprova». «Non c'è»
  // restano PGRST116 («nessuna riga») e 22P02 (un id che non è un UUID: nessuna riga può averlo).
  if (errTarget && errTarget.code !== 'PGRST116' && errTarget.code !== '22P02') {
    // Un 500 senza riga nel registro non lo vede nessuno: il guasto resta solo nella risposta.
    logger.error('admin delete: lettura utente fallita', { targetId, code: errTarget.code, message: errTarget.message });
    return ApiErrors.internal('Non riesco a leggere l’utente adesso: riprova fra poco.');
  }
  if (!targetProfile) return ApiErrors.notFound('Utente non trovato.');

  // 13/11/2026 (R14-008) — Un amministratore non si cancella da qui. La pagina
  // nasconde il bottone per gli amministratori, ma la rotta lo accettava: bastava
  // una chiamata diretta perche' un amministratore ne cancellasse un altro, il
  // passo meno reversibile del sito. La regola adesso sta dove non si aggira.
  // Per cancellarlo davvero prima gli si toglie il ruolo (Modifica → ruolo).
  if (targetProfile.role === 'admin') {
    return ApiErrors.forbidden(
      'Un amministratore non si cancella da qui: prima togligli il ruolo di amministratore.',
    );
  }

  // 29/11/2026 — UN'ATTIVITÀ SI CANCELLA SOLO DALL'ARCHIVIO, E SOLO PER LEGGE. Nicola: si archivia, non si cancella.
  // La cancellazione porta via in cascata il lavoro (bozza, scheda, analisi, ordine di SDG): per un venditore la
  // si accetta solo se è già archiviato («Cancella per legge», su richiesta della persona). Prima la regola stava
  // solo nella pagina, e una chiamata diretta la scavalcava. Se la 999zi non è ancora applicata, come prima.
  if (targetProfile.role === 'seller' || targetProfile.role === 'pending_approval') {
    const { data: archiviata, error: errArchivio } = await admin.rpc('attivita_archiviata', { p_id: targetId });
    if (errArchivio && (errArchivio as { code?: string }).code !== 'PGRST202') {
      logger.error('admin delete: archivio non letto', { targetId, message: errArchivio.message });
      return ApiErrors.internal('Non riesco a controllare l’archivio adesso: riprova fra poco.');
    }
    if (!errArchivio && archiviata !== true) {
      return ApiErrors.conflict('Un’attività non si cancella: si archivia. «Cancella per legge» c’è nella scheda «Archiviati», solo se la persona l’ha chiesto.');
    }
  }

  // #178 — Una pipeline sola, la stessa del cron. Prima questa strada
  // anonimizzava il profilo e basta: la carta d'identita' e il selfie
  // restavano nello storage, le recensioni col nome dentro restavano, e la
  // newsletter continuava ad arrivare. Due strade per la stessa promessa —
  // «i tuoi dati vengono cancellati» — e una delle due non la manteneva.
  const esito = await cancellaAccount(admin, targetId);
  if (!esito.ok) {
    // 3/9/2026 — I contanti che un fattorino non ha ancora versato non sono un
    // guasto del sito: sono una regola. Rispondere «errore interno» faceva
    // sembrare rotto il pannello e nascondeva l'unica cosa da fare, cioè farsi
    // versare i soldi. Qui la risposta dice il motivo e l'importo.
    if (esito.motivo === 'cassa_da_versare') {
      logger.warn('admin delete: cancellazione rinviata, cassa contanti aperta', { targetId });
      return ApiErrors.conflict(esito.errore ?? 'Cancellazione rinviata: cassa contanti ancora aperta.');
    }
    // R15-002 — Lo stesso per l'ordine del cliente ancora da consegnare: la cancellazione aspetta la
    // consegna (o l'annullo), e la risposta dice perché invece di un «errore interno».
    if (esito.motivo === 'ordini_aperti_del_cliente') {
      logger.warn('admin delete: cancellazione rinviata, ordini del cliente da consegnare', { targetId });
      return ApiErrors.conflict(esito.errore ?? 'Cancellazione rinviata: ordini ancora da consegnare.');
    }
    logger.error('admin delete: cancellazione fallita', { targetId, errore: esito.errore });
    // 27/8/2026 (R016) — Era `{ error: 'stringa' }`, l'altra forma: il pannello
    // legge `error.message` e mostrava «Operazione non riuscita» al posto del
    // motivo vero della cancellazione fallita.
    return ApiErrors.internal(esito.errore ?? 'Cancellazione non riuscita');
  }

  // 13/11/2026 (R14-007) — Due cancellazioni dello stesso account partite insieme
  // (doppio clic, due amministratori): una chiude l'account, l'altra trova
  // «utente non trovato». Prima la seconda rispondeva con un errore falso; ora
  // risponde che l'account non c'e' piu', senza una seconda riga nel registro.
  if (esito.giaCancellato) {
    return NextResponse.json({ ok: true, giaCancellato: true, deleted: { id: targetId, role: targetProfile.role } });
  }

  await writeAudit({
    actorId: caller.id,
    action: 'user.delete',
    targetTable: 'profiles',
    targetId: targetId,
    // 5/11/2026 (S05) — Solo ruolo e id: il nome della persona appena cancellata
    // restava scritto nel registro (e nel suo specchio activity_events).
    metadata: { role: targetProfile.role },
  });

  return NextResponse.json({
    ok: true,
    deleted: { id: targetId, role: targetProfile.role, name: targetProfile.store_name ?? targetProfile.full_name },
  });
}

// Rate limit destructive: 20 cancellazioni / ora per admin (anti-abuse + audit trail)
// 30/8/2026 (R017) — L'ADATTATORE A MANO NON C'E' PIU'.
//
// Qui c'era la riga che tutte le rotte dinamiche si riscrivevano: prendeva il
// secondo argomento di Next, ne aspettava la promessa e la riportava dentro
// l'involucro. Copiata tredici volte, e in ognuna bastava dimenticare l'`await`
// per far arrivare `undefined` alla query. Adesso i pezzi dell'indirizzo li
// risolve l'involucro, una volta sola, e arrivano gia' pronti nel contesto.
export const DELETE = withAdminAuthRateLimit(
  { name: 'admin-delete-user', max: 20, windowMs: 60 * 60_000 },
  ({ req, user, params }) => handler(req, user, { params: { id: String(params.id) } }),
);
