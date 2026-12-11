import { NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { withAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors } from '@/lib/api/responses';
import { richiestaConTetto } from '@/lib/api/corpo';
import { tipoDaiPrimiByte, ESTENSIONE_PER_TIPO } from '@/lib/upload/firma-del-file';
import { cancelloEtaServer } from '@/lib/maggiore-eta';
import { rispostaPerErroreDatabase } from '@/lib/api/errore-database';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

const MAX_BYTES = 8 * 1024 * 1024; // 8 MB
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const ALLOWED_KINDS = new Set([
  'id_front', 'id_back', 'selfie',
  'rider_license', 'rider_insurance', 'rider_haccp',
]);

/**
 * 5/11/2026 — Chi può caricare cosa. Prima qualunque account caricava qualunque
 * tipo: un cliente, che per comprare non deve identificarsi, poteva lasciarci
 * carta d'identità e selfie; un negozio patente e polizza. Raccolta oltre lo scopo.
 */
const TIPI_PER_RUOLO: Record<string, ReadonlySet<string>> = {
  rider: ALLOWED_KINDS,
  seller: new Set(['id_front', 'id_back', 'selfie']),
};

/** I documenti d'identità: se se ne sostituisce uno già verificato, la verifica si riapre. */
const TIPI_DELL_IDENTITA = new Set(['id_front', 'id_back', 'selfie']);

/**
 * Il percorso nel secchio da un valore salvato: un percorso, oppure un vecchio link
 * firmato «…/object/sign/kyc-docs/<percorso>?token=…» (start-check li accetta ancora).
 */
function percorsoDaValore(valore: string): string {
  if (!valore.startsWith('http')) return valore;
  const m = /\/object\/(?:sign|public|authenticated)\/kyc-docs\/([^?#]+)/.exec(valore);
  if (!m) return valore;
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
}

/**
 * Quante volte si rilegge il profilo e si riprova lo scambio del percorso
 * quando un altro caricamento dello stesso tipo l'ha cambiato nel frattempo.
 */
const TENTATIVI_SCAMBIO = 3;

/** Il tipo di documento e la colonna del profilo che ne tiene il percorso. */
const COLONNA_PER_TIPO: Record<string, string> = {
  id_front:        'kyc_id_doc_front_url',
  id_back:         'kyc_id_doc_back_url',
  selfie:          'kyc_selfie_url',
  rider_license:   'rider_license_url',
  rider_insurance: 'rider_insurance_url',
  rider_haccp:     'rider_haccp_url',
};

/**
 * Toglie un file dal secchio senza far fallire il caricamento, ma mai in
 * silenzio: il percorso finisce nel registro, perché è l'unico posto da cui
 * l'orfano si ritrova.
 */
async function togliDalSecchio(
  admin: ReturnType<typeof getAdminSupabase>,
  percorso: string,
  contesto: Record<string, unknown>,
): Promise<void> {
  try {
    const { error } = await admin.storage.from('kyc-docs').remove([percorso]);
    if (!error) return;
    logger.error('[kyc] copia del documento non tolta dal secchio', { ...contesto, percorso, err: error.message });
  } catch (e) {
    logger.error('[kyc] copia del documento non tolta dal secchio', {
      ...contesto, percorso, err: e instanceof Error ? e.message : String(e),
    });
  }
}

/**
 * Upload di documento KYC in bucket privato "kyc-docs".
 *
 * - Solo l'utente autenticato puo' caricare per se' stesso.
 * - I file vanno in path `{userId}/{kind}-{timestamp}.{ext}`; ricaricare lo
 *   stesso tipo toglie la copia di prima (una sola copia per tipo).
 * - Il bucket NON e' pubblico: gli URL si generano signed con
 *   createSignedUrl quando servono (admin review, provider KYC).
 *
 * Salva il PATH del file (non una signed URL) nelle colonne profile
 * corrispondenti: kyc_id_doc_front_url, kyc_id_doc_back_url, kyc_selfie_url,
 * rider_license_url, rider_insurance_url, rider_haccp_url. Le signed URL si
 * generano on-demand con TTL breve (no esposizione di URL valide nel DB).
 */
// Rate limit: 20 upload / 10 min per utente (anti-abuse + protezione storage)
export const POST = withAuthRateLimit({ name: 'kyc-upload', max: 20, windowMs: 10 * 60_000 }, async ({ user, req }): Promise<NextResponse> => {
  const admin = getAdminSupabase();

  /**
   * 8/9/2026 — IL DOCUMENTO DEL MINORENNE ERA GIÀ NEL NOSTRO ARCHIVIO QUANDO IL
   * CANCELLO DEI DICIOTTO ANNI SI ACCORGEVA DI LUI.
   *
   * Il controllo dell'età girava sul pulsante finale del modulo. I documenti,
   * invece, partono appena si sceglie il file: carta d'identità, retro e selfie
   * arrivavano qui, finivano nel secchio `kyc-docs`, e solo dopo il ragazzo
   * leggeva «servono 18 anni compiuti».
   *
   * Il caso vero non è chi aggira il controllo: è chi lo subisce. Da quel
   * momento conserviamo il documento d'identità di un quindicenne senza una
   * base giuridica utile — il contratto che la giustificherebbe non può
   * esistere — senza informativa dedicata ai minori e senza nessuno che lo
   * cancelli: la pulizia dell'archivio passa solo dalla chiusura dell'account,
   * che quel ragazzo non chiederà mai.
   *
   * Quindi l'ordine dei passi si rovescia: prima la data di nascita nel
   * profilo, poi i documenti. Il controllo sta **prima** della lettura del
   * corpo: di un minorenne non entra in memoria nemmeno il file.
   */
  const { data: profiloEta, error: erroreProfilo } = await admin
    .from('profiles')
    .select('legal_birth_date, role')
    .eq('id', user.id)
    .single();
  // 5/11/2026 (S05) — Un database che non risponde non è «manca la data di nascita».
  if (erroreProfilo && erroreProfilo.code !== 'PGRST116') {
    return rispostaPerErroreDatabase(erroreProfilo, 'kyc/upload-document', 'Non riesco a leggere il profilo, riprova tra poco');
  }
  const cancello = cancelloEtaServer(profiloEta);
  if (!cancello.ok) {
    // Nel registro il motivo e chi, mai la data di nascita: è un dato di una persona.
    logger.warn('[kyc] upload rifiutato dal cancello dei 18 anni', { userId: user.id, motivo: cancello.motivo });
    return cancello.stato === 403
      ? ApiErrors.forbidden(cancello.messaggio ?? '')
      : ApiErrors.invalidRequest(cancello.messaggio ?? '');
  }

  // Tetto PRIMA di leggere il corpo. `req.formData()` legge e analizza l'intero

  // corpo in memoria: il controllo su file.size arrivava quando il file era già

  // tutto in RAM, e le route di Next non impongono un limite loro. Un solo

  // caricamento da qualche centinaio di megabyte bastava a far cadere il server.

  // #180 — Il tetto vero, non quello dichiarato da chi chiama. Prima si
  // guardava l'intestazione `content-length`: bastava ometterla per saltare il
  // controllo, e il file finiva comunque tutto in memoria.
  // R03-011 — Un caricamento interrotto a metà (la rete mobile cade, il corpo multipart arriva
  // troncato) fa lanciare la lettura del corpo. Prima nessuno lo prendeva: 500 generico e nessuna
  // riga [kyc] nel registro. È un file arrivato a metà, non un guasto nostro: si dice di riprovare.
  let form: FormData;
  try {
    const richiesta = await richiestaConTetto(req, MAX_BYTES + 64 * 1024);
    if (!richiesta) return ApiErrors.payloadTooLarge('File troppo grande.');
    form = await richiesta.formData();
  } catch (e) {
    logger.warn('[kyc] corpo multipart illeggibile', { userId: user.id, err: e instanceof Error ? e.message : String(e) });
    return ApiErrors.invalidRequest('Il file non è arrivato intero: riprova.');
  }
  const file = form.get('file');
  const kindRaw = form.get('kind');
  const kind = typeof kindRaw === 'string' ? kindRaw : '';

  if (!ALLOWED_KINDS.has(kind)) return ApiErrors.invalidRequest('Tipo documento non valido');
  const ruolo = (profiloEta as { role?: string | null } | null)?.role ?? '';
  if (!TIPI_PER_RUOLO[ruolo]?.has(kind)) {
    return ApiErrors.forbidden('Questo documento non serve per il tuo tipo di account: non lo carichiamo.');
  }
  if (!(file instanceof File)) return ApiErrors.invalidRequest('File mancante');
  if (file.size > MAX_BYTES) return ApiErrors.invalidRequest('File troppo grande (max 8 MB)');
  if (!ALLOWED_MIME.has(file.type)) return ApiErrors.invalidRequest('Formato non supportato (JPG/PNG/WEBP/PDF)');

  const bytes = new Uint8Array(await file.arrayBuffer());

  /**
   * 22/8/2026 — DUE CONTROLLI SI FIDAVANO DI CHI CARICA.
   *
   * ① Il tipo del file veniva dall'intestazione che scrive il chiamante: un
   *    file qualunque presentato come `image/jpeg` passava la lista dei tipi
   *    ammessi, perché nessuno guardava i primi byte.
   *
   * ② L'estensione era «tutto quello che segue l'ultimo punto del nome»,
   *    senza lista bianca, e finiva dentro il percorso di salvataggio: il nome
   *    scelto da chi carica decideva come si chiamava il file da noi.
   *
   * Adesso la firma vera si legge dai byte, e l'estensione si ricava dal tipo
   * verificato con una mappa chiusa — come fa già lib/products/rehostImages.ts.
   */
  const tipoVero = tipoDaiPrimiByte(bytes);
  if (!tipoVero || tipoVero !== file.type) {
    return ApiErrors.invalidRequest(
      'Il file non è del formato che dichiara. Carica un JPG, PNG, WEBP o PDF vero.',
    );
  }

  const ext = ESTENSIONE_PER_TIPO[tipoVero];
  const path = `${user.id}/${kind}-${Date.now()}.${ext}`;

  /**
   * 31/10/2026 — LA FOTO MOSSA RESTAVA NEL SECCHIO PER SEMPRE.
   *
   * Ogni caricamento ha un percorso nuovo (c'è l'orario dentro) e il profilo
   * tiene solo l'ultimo. Chi ricaricava la carta d'identità perché la prima
   * foto era mossa lasciava la prima copia nel secchio senza nessun puntatore:
   * la potatura dei 90 giorni cancella solo i percorsi scritti nel profilo, e
   * l'orfano non lo trovava più nessuno (art. 5.1.e e 17 GDPR).
   *
   * Leggere il percorso di prima e toglierlo dopo l'aggiornamento non basta:
   * due caricamenti ravvicinati dello stesso tipo leggono tutti e due il
   * percorso vecchio prima che uno dei due aggiorni il profilo, e la copia di
   * quello che arriva per primo resta orfana. Quindi lo scambio è condizionato:
   * il profilo si aggiorna SOLO se la colonna vale ancora quello che abbiamo
   * letto. Se nel frattempo l'ha cambiata un altro caricamento, si rilegge e
   * si riprova: ogni scambio riuscito toglie esattamente la copia che ha
   * sostituito, e nel secchio ne resta una sola per tipo.
   */
  const colonna = COLONNA_PER_TIPO[kind];

  const { error: upErr } = await admin.storage
    .from('kyc-docs')
    .upload(path, bytes, { contentType: file.type, upsert: false });
  if (upErr) {
    logger.error('[kyc] upload failed', upErr);
    return ApiErrors.internal('Upload fallito (bucket "kyc-docs" esiste?)');
  }

  // Persistiamo il PATH nel bucket privato, NON una signed URL a lunga scadenza:
  // così un breach del DB non espone URL valide per 30 giorni. Le signed URL si
  // generano on-demand (start-check, review admin) con TTL breve.
  let sostituito: string | null | undefined;
  for (let tentativo = 1; tentativo <= TENTATIVI_SCAMBIO && sostituito === undefined; tentativo++) {
    const { data: primaDiOra, error: errLettura } = await admin
      .from('profiles')
      .select(colonna)
      .eq('id', user.id)
      .single();
    const valore = (primaDiOra as unknown as Record<string, unknown> | null)?.[colonna];
    if (errLettura || (valore != null && typeof valore !== 'string')) {
      // Senza il valore di adesso lo scambio non si può condizionare: scrivere
      // alla cieca lascerebbe orfana la copia che il profilo indica.
      logger.error('[kyc] percorso precedente non letto: documento non salvato', {
        userId: user.id, kind, err: errLettura?.message ?? 'valore non testuale',
      });
      await togliDalSecchio(admin, path, { userId: user.id, kind, copia: 'nuova' });
      return ApiErrors.internal('Documento non salvato. Riprova.');
    }
    const attuale = typeof valore === 'string' ? valore : null;

    const scambio = admin
      .from('profiles')
      .update({ [colonna]: path })
      .eq('id', user.id);
    const { data: righe, error: errProfilo } = await (
      attuale === null ? scambio.is(colonna, null) : scambio.eq(colonna, attuale)
    ).select('id');
    if (errProfilo) {
      // Il profilo non punta al file appena caricato: lasciarlo nel secchio
      // vorrebbe dire un documento d'identità senza puntatore. Si toglie, e la
      // rotta non risponde «fatto» con un percorso che il profilo non ha.
      logger.error('[kyc] percorso del documento non salvato nel profilo', {
        userId: user.id, kind, err: errProfilo.message,
      });
      await togliDalSecchio(admin, path, { userId: user.id, kind, copia: 'nuova' });
      return ApiErrors.internal('Documento non salvato. Riprova.');
    }
    if (Array.isArray(righe) && righe.length > 0) sostituito = attuale;
  }
  if (sostituito === undefined) {
    // Altri caricamenti dello stesso tipo hanno vinto ogni scambio: questa
    // copia non la indica nessuno, quindi non resta.
    logger.warn('[kyc] scambio del percorso perso per caricamenti concorrenti', { userId: user.id, kind });
    await togliDalSecchio(admin, path, { userId: user.id, kind, copia: 'nuova' });
    return ApiErrors.conflict('Un altro caricamento dello stesso documento è in corso. Riprova.');
  }

  // Solo adesso, col profilo che punta alla copia nuova, la sostituita si toglie.
  // Solo dentro la cartella della persona: un valore di prima del cambio a
  // «percorso» (una URL firmata) o di un'altra cartella non si tocca.
  // 5/11/2026 (S05) — Anche un vecchio valore salvato come link firmato indica un
  // file nel secchio: se ne ricava il percorso, così la copia di prima non resta.
  const vecchioPercorso = sostituito !== null ? percorsoDaValore(sostituito) : null;
  if (vecchioPercorso !== null && vecchioPercorso !== path && vecchioPercorso.startsWith(`${user.id}/`)) {
    await togliDalSecchio(admin, vecchioPercorso, { userId: user.id, kind, copia: 'vecchia' });
  }

  // 5/11/2026 (S05) — Il documento che era stato verificato non c'è più: la
  // verifica non può restare «fatta» su un documento che nessuno ha guardato.
  if (sostituito !== null && TIPI_DELL_IDENTITA.has(kind)) {
    const { error: errRiapri } = await admin
      .from('profiles')
      .update({ kyc_provider_status: null, kyc_provider_check_id: null })
      .eq('id', user.id);
    if (errRiapri) logger.error('[kyc] verifica non riaperta dopo il documento nuovo', { userId: user.id, kind, err: errRiapri.message });
  }

  // 5/11/2026 (S05) — L'ingresso di un documento d'identità lascia la sua riga nel
  // registro (chi, cosa, quando), come l'approvazione. Il percorso no: basta il tipo.
  await writeAudit({
    actorId: user.id,
    action: 'kyc.upload',
    targetTable: 'profiles',
    targetId: user.id,
    metadata: { tipo: kind, sostituisce: sostituito !== null },
  });

  // URL breve (10 min) solo per l'anteprima immediata lato client, non persistita.
  const { data: signed } = await admin.storage
    .from('kyc-docs')
    .createSignedUrl(path, 60 * 10);

  return NextResponse.json({ url: signed?.signedUrl ?? null, path, kind }, { status: 200 });
});
