import { NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase/server';
import { getKycProvider, viesVatLookup } from '@/lib/kyc/providers';
import { withAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors } from '@/lib/api/responses';
import { writeAudit } from '@/lib/audit';
import { cancelloEtaServer } from '@/lib/maggiore-eta';
import { rispostaPerErroreDatabase } from '@/lib/api/errore-database';
import { documentiObbligatoriDelFattorino } from '@/lib/admin/regole-approvazione';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';

/** Le frasi per il fattorino a cui manca un documento chiesto dal suo mezzo. */
const MESSAGGIO_DOCUMENTO_MANCANTE: Partial<Record<string, string>> = {
  rider_license_url: 'Carica la patente (richiesta per scooter/auto).',
  rider_insurance_url: 'Carica polizza RC valida.',
};

/**
 * Avvia la verifica KYC per l'utente corrente.
 *
 * Pre-requisiti (in profiles):
 *  - kyc_id_doc_front_url presente
 *  - kyc_selfie_url presente (per face match)
 *  - legal_first_name, legal_last_name, legal_birth_date
 *
 * Per i Venditori con P.IVA, fa anche un controllo VIES sulla partita.
 *
 * Se il provider risponde APPROVED subito (mock, solo fuori produzione), il
 * profilo passa a kyc_provider_status=APPROVED. Se PENDING, resta in attesa.
 *
 * 16/11/2026 (R29-019) — Qui c'era scritto che il PENDING lo avrebbe chiuso il
 * webhook del fornitore su /api/kyc/webhook: quella rotta NON esiste, e oggi
 * nessuna parte del sistema chiude da sola questo stato. In produzione, senza
 * Onfido, il fornitore è la revisione manuale (id «manual_…»): la decisione la
 * prende una persona, e il sorvegliante (operational-alerts, punto 4) avvisa
 * l'amministratore dopo 48 ore, per i negozi e per i fattorini.
 *
 * 28/11/2026 (onda 3, R16-004) — La decisione di quella persona adesso chiude lo stato: «Approva» in
 * /api/admin/users/[id]/moderate scrive APPROVED, «Rifiuta» REJECTED (solo su una revisione manuale
 * ancora PENDING). Una verifica di Onfido resta del fornitore, e senza il suo webhook (che non c'è)
 * resta aperta: vale solo se un giorno si accende Onfido, che al lancio non c'è.
 */
// Rate limit: 5 check / ora — costo Onfido ~€1.5 a check, anti-abuse
export const POST = withAuthRateLimit({ name: 'kyc-start', max: 5, windowMs: 60 * 60_000 }, async ({ user }): Promise<NextResponse> => {
  const admin = getAdminSupabase();
  // `profiles` non ha la colonna `email` (sta in auth.users, e qui arriva gia' da `user.email`):
  // chiederla faceva fallire TUTTA la lettura (42703) e la rotta rispondeva «Profilo non trovato».
  const { data: profile, error: erroreProfilo } = await admin
    .from('profiles')
    .select(`
      id, role, approval_status,
      legal_first_name, legal_last_name, legal_fiscal_code, legal_birth_date,
      business_vat_number,
      kyc_id_doc_front_url, kyc_id_doc_back_url, kyc_selfie_url,
      rider_license_url, rider_insurance_url, rider_vehicle_type,
      kyc_provider_check_id, kyc_provider_status
    `)
    .eq('id', user.id)
    .single();

  // Un guasto del database non e' un profilo mancante: chi legge deve poterli distinguere.
  // Con `.single()` la riga che non c'e' arriva come PGRST116: quello e' «non trovato», non un guasto.
  // (Resta `.single()` e non `.maybeSingle()`: e' il contratto che le altre rotte KYC e le loro prove usano.)
  const profiloAssente = erroreProfilo?.code === 'PGRST116';
  if (erroreProfilo && !profiloAssente) {
    return rispostaPerErroreDatabase(erroreProfilo, 'kyc/start-check', 'Non riesco a leggere il profilo, riprova tra poco');
  }
  if (!profile) return ApiErrors.notFound('Profilo non trovato');

  // Validazioni
  if (!profile.kyc_id_doc_front_url) {
    return ApiErrors.invalidRequest("Carica prima il documento d'identita' (fronte).");
  }
  if (!profile.kyc_selfie_url) {
    return ApiErrors.invalidRequest('Carica prima un selfie per la verifica.');
  }
  if (!profile.legal_first_name || !profile.legal_last_name) {
    return ApiErrors.invalidRequest('Compila nome e cognome anagrafici.');
  }
  /**
   * 8/9/2026 — LA DATA DI NASCITA LA LEGGEVAMO SOLO PER PASSARLA AL FORNITORE.
   *
   * Venti righe più sotto `legal_birth_date` finiva dentro `startCheck` come
   * dato da mandare avanti, e nessuno la confrontava con niente: il fornitore
   * oggi è interno, quindi la verifica di un quindicenne partiva e poteva
   * tornare «APPROVED». Il campo è nato per il KYC come «dato da spedire»; qui
   * diventa una regola.
   */
  const cancelloEta = cancelloEtaServer(profile);
  if (!cancelloEta.ok) {
    return cancelloEta.stato === 403
      ? ApiErrors.forbidden(cancelloEta.messaggio ?? '')
      : ApiErrors.invalidRequest(cancelloEta.messaggio ?? '');
  }
  /**
   * 25/11/2026 — IL FATTORINO IN BICI NON CHIUDEVA MAI L'ISCRIZIONE.
   *
   * Qui si pretendevano sempre patente e polizza RC, qualunque fosse il mezzo. La pagina
   * /rider/onboarding e l'approvazione (R03-024) invece in bici chiedono solo documento e selfie:
   * il pulsante «Salva e avvia verifica» si apriva e questa rotta rispondeva 400 «Carica la
   * patente». Ora i documenti del fattorino li decide la stessa regola, in un posto solo
   * (lib/admin/regole-approvazione.ts). Documento e selfie sono già controllati sopra per tutti.
   */
  if (profile.role === 'rider') {
    const mancante = documentiObbligatoriDelFattorino(profile.rider_vehicle_type).find((d) => !profile[d.colonna]);
    if (mancante) {
      return ApiErrors.invalidRequest(MESSAGGIO_DOCUMENTO_MANCANTE[mancante.colonna] ?? `Carica ${mancante.nome}.`);
    }
  }

  // 5/11/2026 (S05) — Una verifica già in attesa non se ne crea un'altra: con un
  // fornitore vero ogni chiamata apriva una nuova scheda con nome, email e data di
  // nascita, senza documenti, che nessuno cancellava.
  const giaInAttesa = (profile as { kyc_provider_status?: string | null; kyc_provider_check_id?: string | null });
  // La verifica manuale (id «manual_…») non apre schede fuori: lì si rilancia, così una
  // P.IVA o un nome corretti si ricontrollano.
  if (giaInAttesa.kyc_provider_status === 'PENDING' && giaInAttesa.kyc_provider_check_id
      && !giaInAttesa.kyc_provider_check_id.startsWith('manual_')) {
    return NextResponse.json({ status: 'PENDING', providerCheckId: giaInAttesa.kyc_provider_check_id, vatCheck: null }, { status: 200 });
  }

  // Verifica VAT se seller
  let vatCheck: { valid: boolean; name?: string; irraggiungibile?: boolean } | null = null;
  if (profile.role === 'seller' && profile.business_vat_number) {
    vatCheck = await viesVatLookup(profile.business_vat_number);
    // 5/11/2026 (S05) — VIES irraggiungibile non è «P.IVA non valida».
    if (vatCheck.irraggiungibile) {
      return ApiErrors.unavailable('Il servizio europeo VIES non risponde: non posso controllare la partita IVA. Riprova tra poco.');
    }
    if (!vatCheck.valid) {
      return NextResponse.json({
        error: 'P.IVA non valida o non attiva al VIES. Controlla i dati.',
        vatCheck,
      }, { status: 400 });
    }
  }

  // I campi kyc_*_url contengono il PATH nel bucket privato: generiamo signed URL
  // fresche e brevi SOLO ora, al momento del check (nessuna URL persistita nel DB).
  // Fallback legacy: se il valore è già una URL http, la usiamo così com'è.
  const toSignedUrl = async (val: string | null): Promise<string | null> => {
    if (!val) return null;
    if (val.startsWith('http')) return val;
    const { data } = await admin.storage.from('kyc-docs').createSignedUrl(val, 60 * 15);
    return data?.signedUrl ?? null;
  };
  const [idFrontUrl, idBackUrl, selfieUrl] = await Promise.all([
    toSignedUrl(profile.kyc_id_doc_front_url),
    toSignedUrl(profile.kyc_id_doc_back_url),
    toSignedUrl(profile.kyc_selfie_url),
  ]);
  if (!idFrontUrl || !selfieUrl) {
    return ApiErrors.internal('Impossibile generare gli URL firmati dei documenti.');
  }

  // Provider KYC
  const provider = getKycProvider();
  const result = await provider.startCheck(
    {
      userId: profile.id,
      email: user.email ?? null,
      firstName: profile.legal_first_name,
      lastName: profile.legal_last_name,
      fiscalCode: profile.legal_fiscal_code,
      birthDate: profile.legal_birth_date,
    },
    {
      idFrontUrl,
      idBackUrl,
      selfieUrl,
    },
    // R01-015 — Il controllo di prima (anche rifiutato): il fornitore riprende la sua scheda invece
    // di aprirne un'altra con gli stessi dati personali.
    giaInAttesa.kyc_provider_check_id ?? null,
  );

  if (!result.ok) {
    return ApiErrors.badGateway(result.error ?? 'KYC provider error');
  }

  const { error: erroreSalvataggio } = await admin
    .from('profiles')
    .update({
      kyc_provider_check_id: result.providerCheckId,
      kyc_provider_status: result.status,
      kyc_provider_checked_at: new Date().toISOString(),
    })
    .eq('id', user.id);
  // 5/11/2026 (S05) — Se lo stato non si salva, non si dice «verifica in corso»:
  // nel profilo non resterebbe traccia della richiesta.
  if (erroreSalvataggio) {
    return rispostaPerErroreDatabase(erroreSalvataggio, 'kyc/start-check', 'Non sono riuscito a registrare la verifica: riprova tra poco');
  }

  /**
   * 28/11/2026 (onda 3, R19-002) — IL FATTORINO RESPINTO CHE RIMANDA I DOCUMENTI TORNA IN CODA.
   *
   * Luca viene respinto per la polizza scaduta, carica quella nuova e riavvia la verifica: qui si
   * scrivevano solo i campi del fornitore e `approval_status` restava 'rejected'. La coda dello staff
   * legge solo 'pending' (app/admin/users), quindi nessuno lo riesaminava; e la potatura dei respinti
   * (migrations/320, `documenti_da_cancellare_respinti`) contava i 90 giorni dal rifiuto e cancellava
   * anche i documenti nuovi. Per il negozio «ho mandato di nuovo» passa da /api/seller/apply; per il
   * fattorino non esisteva.
   *
   * Adesso, a verifica avviata, il fattorino respinto torna «in attesa» con l'ora della nuova
   * richiesta: lo staff lo vede in coda («Inviata il …»), e la potatura dei respinti non lo prende più.
   * Scrittura condizionata: solo se è ancora 'rejected' (mai uno sospeso, approvato o già in attesa).
   * Se non riesce, la verifica resta avviata e lo si scrive nel registro: non si risponde errore a chi
   * ha già caricato tutto.
   */
  let rimessoInCoda = false;
  if (profile.role === 'rider' && (profile as { approval_status?: string | null }).approval_status === 'rejected') {
    try {
      const { data: rimessi, error: erroreCoda } = await admin
        .from('profiles')
        .update({ approval_status: 'pending', approval_requested_at: new Date().toISOString() })
        .eq('id', user.id)
        .eq('approval_status', 'rejected')
        .select('id');
      if (erroreCoda) logger.error('[kyc] fattorino respinto non rimesso in coda', { userId: user.id, err: erroreCoda.message });
      rimessoInCoda = Array.isArray(rimessi) && rimessi.length > 0;
    } catch (e) {
      logger.error('[kyc] fattorino respinto non rimesso in coda', { userId: user.id, err: e instanceof Error ? e.message : String(e) });
    }
  }

  // 🟠-23: traccia in audit_logs la decisione KYC terminale. 5/11/2026 (S05): anche
  // l'INVIO (PENDING) lascia la sua riga, con l'ora: kyc_provider_checked_at si
  // sovrascrive a ogni tentativo, il registro no.
  await writeAudit({
    actorId: user.id,
    action: result.status === 'APPROVED' ? 'kyc.approve' : 'kyc.submit',
    targetTable: 'profiles',
    targetId: user.id,
    metadata: {
      role: profile.role, providerCheckId: result.providerCheckId ?? null, stato: result.status, via: 'start-check',
      ...(rimessoInCoda ? { rimessoInCoda: true } : {}),
    },
  });

  return NextResponse.json({ status: result.status, providerCheckId: result.providerCheckId, vatCheck }, { status: 200 });
});
