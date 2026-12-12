import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuthRateLimit } from '@/lib/api/middleware';
import { getAdminSupabase } from '@/lib/supabase/server';
import { ApiErrors } from '@/lib/api/responses';
import { CorpoTroppoGrande, jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { logger } from '@/lib/logger';
import { controlloEta } from '@/lib/maggiore-eta';
import { ABBONAMENTO_NEGOZI_ACCESO } from '@/lib/funzioni-al-lancio';
import { getClientIp } from '@/lib/rate-limit';
import { VERSIONE_TESTI_LEGALI } from '@/lib/legal/versione';
import { notifyAdmins } from '@/lib/stripe/webhook/comune';
import { ibanValido, normalizzaIban } from '@/app/sell/iban';
import { MAX_DETTAGLIO_ATTIVITA, TIPI_ATTIVITA, descriviAttivita } from '@/lib/agenzia/tipi-attivita';
import { cittaDallIndirizzo, indiziDelTitolare } from '@/lib/agenzia/nuovo-cliente-n8n';
import { mandaAlFlussoUnaVolta } from '@/lib/agenzia/nuovo-cliente-una-volta';
import { dentroLAreaServita, FRASE_NEGOZIO_FUORI_AREA } from '@/lib/ordini/zona-di-consegna';
import { RUOLI_CHE_POSSONO_CHIEDERE_UN_NEGOZIO, cosaMancaAlNegozioPerLApprovazione, inUnaFrase, type NegozioDaControllare } from '@/lib/admin/regole-approvazione';
import { portatoreValido } from '@/lib/portatori';
import { leggiSceltaMyCity, segnaSuMyCity } from '@/lib/agenzia/solo-mycity';

export const runtime = 'nodejs';

/**
 * LA RICHIESTA DI DIVENTARE NEGOZIO — scritta dal server, non dal browser.
 *
 * 31/10/2026 (ondata 4) — UN CLIENTE CHE CHIEDEVA DI VENDERE VENIVA RESPINTO
 * DAL DATABASE DOPO AVER COMPILATO TUTTO IL MODULO. La pagina /sell scriveva il
 * profilo dal browser con `role: 'seller'` dentro. La guardia sui profili
 * (migrazione 119) lascia cambiare a una persona solo le colonne di un elenco,
 * e `role` giustamente non c'è: chi può darsi un ruolo da solo può darsi anche
 * quello di amministratore. Risultato: chi si era iscritto come cliente e poi
 * voleva aprire un negozio riceveva «Non hai i permessi per questa azione» e
 * la richiesta non arrivava mai.
 *
 * Aprire `role` nella guardia sarebbe stato il cerotto sbagliato. Il ruolo lo
 * cambia il server, con la chiave di servizio, dopo aver deciso lui chi può
 * chiederlo:
 *  · un cliente (o un negozio già iscritto) che manda la richiesta → sì;
 *  · un negozio SOSPESO → no: la sospensione la toglie lo staff, non un modulo
 *    rimandato (prima tornava «in attesa» e rientrava nella coda come nuovo);
 *  · un negozio già approvato → no: rimandare il modulo lo riporterebbe in
 *    attesa e gli spegnerebbe la vetrina;
 *  · un fattorino o un amministratore → no: perderebbero il loro ruolo.
 *
 * Il controllo si rifà dentro la scrittura stessa (filtri su ruolo e stato):
 * se lo staff sospende il negozio fra la lettura e la scrittura, la scrittura
 * non tocca niente e la risposta lo dice.
 */

// 3/12/2026 — La lista sta in lib/admin/regole-approvazione.ts: la legge anche la pagina /sell.
const RUOLI_CHE_POSSONO_CHIEDERE = RUOLI_CHE_POSSONO_CHIEDERE_UN_NEGOZIO;
const STATI_CHE_POSSONO_CHIEDERE = ['pending', 'rejected'] as const;

// R04-014 — Un solo controllo della partita IVA, quello dell'approvazione (rifiuta anche «00000000000»).
import { partitaIvaValida } from '@/lib/admin/regole-approvazione';

const normalizzaPiva = (v: string) => v.replace(/\s+/g, '').toUpperCase().replace(/^IT/, '');

const vero = (messaggio: string) => z.boolean().refine((v) => v === true, { message: messaggio });

const CampiRichiesta = z.object({
  // 22/11/2026 — Non serve più essere una bottega: bar, ristoranti, artigiani, servizi.
  // Facoltativo per il server: un modulo vecchio ancora aperto in un browser non lo manda,
  // e in quel caso il tipo già salvato resta com'è.
  businessType: z.enum(TIPI_ATTIVITA).optional(),
  businessTypeDetail: z
    .string()
    .trim()
    .max(MAX_DETTAGLIO_ATTIVITA, `Che attività hai: al massimo ${MAX_DETTAGLIO_ATTIVITA} caratteri`)
    .optional()
    .nullable(),
  contactPhone: z.string().trim().regex(/^[0-9 +]{8,16}$/, 'Numero di telefono non valido'),
  legalFirstName: z.string().trim().min(2, 'Inserisci il nome'),
  legalLastName: z.string().trim().min(2, 'Inserisci il cognome'),
  legalFiscalCode: z.string().trim().regex(/^[A-Z0-9]{11,16}$/i, 'Codice fiscale non valido'),
  legalBirthDate: z.string().min(1, 'Inserisci la data di nascita'),
  legalResidenceAddr: z.string().trim().min(3, 'Inserisci la via di residenza'),
  legalResidenceCity: z.string().trim().min(2, 'Inserisci la città'),
  legalResidenceZip: z.string().trim().regex(/^[0-9]{5}$/, 'CAP non valido'),
  businessLegalName: z.string().trim().min(2, 'Inserisci la ragione sociale'),
  businessVatNumber: z
    .string()
    .transform(normalizzaPiva)
    .refine(partitaIvaValida, { message: 'Partita IVA non valida: controlla le 11 cifre' }),
  businessAddress: z.string().trim().min(3, 'Inserisci la via della sede legale'),
  businessCity: z.string().trim().min(2, 'Inserisci la città della sede legale'),
  businessZip: z.string().trim().regex(/^[0-9]{5}$/, 'CAP della sede legale non valido'),
  storeName: z.string().trim().min(3, 'Il nome del negozio deve avere almeno 3 caratteri').max(80, 'Il nome del negozio può avere al massimo 80 caratteri: accorcialo'),
  storeDescription: z.string().max(500).optional().nullable(),
  storeLogo: z.string().url().nullable().optional(),
  storeMedia: z.array(z.unknown()).max(20).optional(),
  storeAddress: z.string().trim().min(3, "Inserisci l'indirizzo del negozio"),
  storeLat: z.number().finite(),
  storeLng: z.number().finite(),
  // 26/11/2026 — Facoltativi: due indizi del titolare per l'analisi (Instagram, scheda Google Maps). Vanno solo a n8n.
  instagram: z.string().max(400).optional().nullable(),
  googleMaps: z.string().max(400).optional().nullable(),
  // Spazi e minuscole si tolgono prima del controllo; poi la cifra mod 97.
  billingIban: z
    .string()
    .transform(normalizzaIban)
    .refine((v) => v === '' || ibanValido(v), { message: "IBAN non valido: controlla i caratteri" })
    .optional()
    .nullable(),
  // Per la fattura elettronica: PEC o codice destinatario (SDI). Facoltativi.
  businessPec: z.string().trim().email('PEC non valida').max(200).optional().or(z.literal('')).nullable(),
  businessSdi: z
    .string()
    .trim()
    .regex(/^[A-Z0-9]{7}$/i, 'Codice SDI non valido: sono 7 caratteri')
    .optional()
    .or(z.literal(''))
    .nullable(),
  // 4/12/2026 — Chi ha mandato il negozio (lib/portatori.ts). Volutamente NON validato qui: uno slug
  // storto non deve mai far fallire l'iscrizione, si scarta più sotto con `portatoreValido`.
  portatore: z.unknown().optional(),
  acceptTos: vero('Devi accettare i Termini di servizio'),
  acceptPrivacy: vero('Devi accettare la Privacy policy'),
  acceptAccuracy: vero('Devi confermare i dati'),
  // Con l'abbonamento spento non si fa accettare nessun addebito.
  acceptBilling: ABBONAMENTO_NEGOZI_ACCESO ? vero("Devi accettare l'addebito") : z.boolean().optional(),
});

/**
 * 25/11/2026 — IL MODULO CORTO. Nicola: «questa pagina è troppo lunga, lascia il
 * minimo indispensabile per identificare quella attività». /sell manda solo tipo,
 * nome, indirizzo, partita IVA, telefono e le spunte. Titolare, ditta, IBAN,
 * PEC, SDI, logo, foto e descrizione si scrivono dopo, dal Profilo del negozio.
 * Qui restano accettati se arrivano (una pagina rimasta aperta col modulo vecchio
 * li manda ancora), con gli stessi controlli di prima.
 *
 * 07/12/2026 — SOLO LE SPUNTE. Nicola: «Togli anche l'obbligo di inserire la partita IVA, così il
 * venditore può iscriversi solo con email e password, in modo semplice e veloce, ed è già attivo».
 * Restano obbligatorie solo le spunte di legge (Termini, Privacy, dati veri e maggiore età): senza,
 * non c'è contratto. Tipo, nome, posizione, partita IVA e telefono diventano facoltativi: se
 * arrivano si controllano come prima (una partita IVA scritta male resta fuori), se mancano non si
 * scrivono e restano come sono sul profilo. Si completano dopo, dal pannello.
 * L'approvazione NON cambia: senza partita IVA e dati di chi firma lo staff non approva
 * (lib/admin/regole-approvazione.ts), e finché non approva il negozio non si vede ai clienti
 * (public.negozio_in_vetrina, migrazione 999zm; prova tests/sql/rls/iscritto-con-le-sole-spunte-non-si-vede.test.sql).
 *
 * 11/12/2026 — Il nome del negozio torna obbligatorio (Nicola). Lo schema lo lascia facoltativo perché chi
 * l'ha già salvato sul profilo non lo deve rimandare; il freno è nel gestore, dopo la lettura del profilo.
 */
const RichiestaNegozio = CampiRichiesta.partial({
  contactPhone: true,
  businessVatNumber: true,
  storeName: true,
  storeAddress: true,
  storeLat: true,
  storeLng: true,
  legalFirstName: true,
  legalLastName: true,
  legalFiscalCode: true,
  legalBirthDate: true,
  legalResidenceAddr: true,
  legalResidenceCity: true,
  legalResidenceZip: true,
  businessLegalName: true,
  businessAddress: true,
  businessCity: true,
  businessZip: true,
}).superRefine((f, ctx) => {
  if (f.businessType === 'altro' && (f.businessTypeDetail ?? '').trim().length < 2) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['businessTypeDetail'], message: 'Scrivi in poche parole che attività hai' });
  }
  // 07/12/2026 — La posizione è facoltativa, ma o c'è tutta o non c'è: un indirizzo senza il punto sulla mappa
  // salverebbe il negozio dove non è, e un punto senza indirizzo non si legge.
  const pezzi = [f.storeAddress, f.storeLat, f.storeLng].filter((v) => v !== undefined).length;
  if (pezzi > 0 && pezzi < 3) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['storeAddress'], message: "Metti il negozio sulla mappa: premi «Cerca» accanto all'indirizzo. Oppure lascia vuoto e lo fai dopo." });
  }
});

/** I campi diventati facoltativi il 07/12/2026: scritti vuoti valgono come non scritti. */
const FACOLTATIVI_SE_VUOTI = ['businessVatNumber', 'contactPhone', 'storeName', 'storeAddress'] as const;

function togliIVuoti(corpo: unknown): unknown {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return corpo;
  const copia: Record<string, unknown> = { ...(corpo as Record<string, unknown>) };
  for (const chiave of FACOLTATIVI_SE_VUOTI) {
    const v = copia[chiave];
    if (v === null || (typeof v === 'string' && v.trim() === '')) delete copia[chiave];
  }
  return copia;
}

/**
 * La migrazione 703 aggiunge le colonne del tipo di attività. Se il codice arriva online prima
 * della migrazione, PostgREST risponde «colonna sconosciuta» e senza questo controllo nessuno
 * potrebbe più iscriversi. In quel caso la richiesta si salva senza il tipo, e il log lo dice.
 */
function mancaLaColonnaDelTipo(errore: { code?: string; message?: string } | null): boolean {
  if (!errore) return false;
  const codiceColonna = errore.code === 'PGRST204' || errore.code === '42703';
  return codiceColonna && /business_type/.test(errore.message ?? '');
}

/**
 * 4/12/2026 — IL PORTATORE SI SALVA A PARTE, E NON FA MAI FALLIRE L'ISCRIZIONE.
 *
 * La colonna `profiles.portatore` arriva con la migrazione 999zp. Se il codice va online prima,
 * scriverla dentro la richiesta farebbe rispondere «colonna sconosciuta» e nessun negozio potrebbe
 * più iscriversi. Per questo è un secondo aggiornamento, dopo che la richiesta è già salvata: se
 * fallisce (colonna assente, rete, qualunque cosa) si scrive nel log e si va avanti.
 * Si scrive solo la prima volta: `.is('portatore', null)` non sovrascrive chi ce l'ha già.
 */
async function salvaIlPortatore(
  admin: ReturnType<typeof getAdminSupabase>,
  userId: string,
  portatoreGrezzo: unknown,
): Promise<void> {
  const portatore = portatoreValido(portatoreGrezzo);
  if (!portatore) return;
  try {
    const { error } = await admin
      .from('profiles')
      .update({ portatore })
      .eq('id', userId)
      .is('portatore', null);
    if (error) {
      logger.warn('[seller-apply] portatore non salvato (se manca la colonna: migrazione 999zp)', {
        userId, code: error.code, message: error.message,
      });
    }
  } catch (errore) {
    logger.warn('[seller-apply] portatore non salvato', { userId, errore });
  }
}

/**
 * 4/12/2026 — CHI CHIEDE DI VENDERE DA /sell HA SCELTO MYCITY.
 *
 * La vetrina (`negozio_in_vetrina`, migrazione 999zm) mostra un negozio approvato solo se ha `su_mycity` vero,
 * `visibile_senza_abbonamento` vero o un abbonamento in corso. Questa rotta non scriveva nessuno dei tre, e nemmeno
 * l'approvazione dello staff: un negozio iscritto da qui e approvato restava nascosto, e in cruscotto leggeva «La tua
 * vetrina non è ancora visibile… Scegli un abbonamento». Ma MyCity è gratis (Nicola, 1/12, lib/agenzia/solo-mycity.ts).
 *
 * Si scrive SOLO `su_mycity` vero: basta alla vetrina (999zm) e non apre niente a pagamento. Mai
 * `visibile_senza_abbonamento` da qui: apre scheda del cliente, rapporto e pagella
 * (lib/agenzia/scheda-dopo-abbonamento.ts), le aprirebbe già mentre il negozio è in attesa, e resterebbero
 * aperte dopo un rifiuto o un «Ferma» (collaudo del 4/12). Per questo `conAbbonamento: true` sempre, anche
 * senza abbonamento: è il ramo di `segnaSuMyCity` che scrive solo `su_mycity`.
 * Solo se nessuno l'ha ancora detto: un sì o un no già scritti (dall'agente, o dal titolare sul link) non si toccano,
 * e nemmeno quando la lettura cade, perché allora non si sa. Senza la colonna della 999zm non si scrive niente.
 * Come il portatore: la richiesta è già salvata, quindi niente qui la fa fallire; un errore va nel log.
 */
async function segnaCheHaSceltoMyCity(admin: ReturnType<typeof getAdminSupabase>, userId: string): Promise<void> {
  try {
    const prima = await leggiSceltaMyCity(admin, userId);
    if (!prima.letta) {
      logger.warn('[seller-apply] scelta su MyCity non letta: non la scrivo, per non coprirne una già fatta', { userId });
      return;
    }
    if (prima.suMyCity !== null) return;
    if (!prima.colonna) {
      logger.warn('[seller-apply] «sì su MyCity» non scritto: manca la colonna su_mycity (migrazione 999zm). Approvato, il negozio resta nascosto senza abbonamento', { userId });
      return;
    }
    const scritto = await segnaSuMyCity(admin, userId, true, { conAbbonamento: true });
    if (!scritto) {
      logger.warn('[seller-apply] «sì su MyCity» non scritto: approvato, il negozio resterebbe nascosto senza abbonamento', { userId });
    }
  } catch (errore) {
    logger.warn('[seller-apply] «sì su MyCity» non scritto', { userId, errore });
  }
}

export const POST = withAuthRateLimit(
  { name: 'seller-apply', max: 10, windowMs: 60_000 },
  async ({ user, req }) => {
    // Il corpo si legge col tetto, come in ogni rotta (tests/unit/nessun-corpo-senza-tetto.test.ts):
    // un modulo da centinaia di megabyte non si carica in memoria prima di guardarlo.
    let corpo: unknown;
    try {
      corpo = await jsonRichiesta(req, TETTO_JSON);
    } catch (errore) {
      if (errore instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge(errore.message);
      return ApiErrors.invalidRequest('Richiesta non leggibile');
    }
    const esito = RichiestaNegozio.safeParse(togliIVuoti(corpo));
    if (!esito.success) {
      return ApiErrors.invalidRequest(esito.error.issues[0]?.message ?? 'Dati non validi');
    }
    const f = esito.data;

    // 26/11/2026 — Qui passava qualunque numero finito: un negozio salvato nella Via Roma di un'altra
    // città (il «Cerca» del selettore prendeva il primo risultato d'Italia) veniva approvato e poi
    // ogni consegna ai clienti di Piacenza era «fuori zona». Fuori da Piacenza e dintorni non si scrive.
    // 07/12/2026 — Solo se la posizione arriva: dal 7/12 si può iscriversi senza e metterla dopo.
    if (f.storeLat !== undefined && f.storeLng !== undefined && !dentroLAreaServita(f.storeLat, f.storeLng)) {
      return ApiErrors.invalidRequest(FRASE_NEGOZIO_FUORI_AREA);
    }

    // 25/11/2026 — La data di nascita arriva solo dal modulo vecchio: se c'è, si controlla come prima.
    if (f.legalBirthDate !== undefined) {
      const eta = controlloEta(f.legalBirthDate);
      if (!eta.ok) return ApiErrors.invalidRequest(eta.messaggio ?? 'Controlla la data di nascita.');
    }

    const admin = getAdminSupabase();
    const { data: attuale, error: errLettura } = await admin
      .from('profiles')
      .select('role, approval_status, approval_requested_at, store_name, store_address, business_type, business_type_detail')
      .eq('id', user.id)
      .maybeSingle();
    if (errLettura) {
      logger.error('[seller-apply] profilo non leggibile', { userId: user.id, message: errLettura.message });
      return ApiErrors.internal('Non è stato possibile inviare la richiesta');
    }
    if (!attuale) return ApiErrors.notFound('Profilo non trovato');

    if (attuale.approval_status === 'suspended') {
      return ApiErrors.forbidden(
        "Il tuo negozio è sospeso: per riattivarlo scrivi all'assistenza, non serve rimandare la richiesta.",
      );
    }
    if (attuale.role === 'seller' && attuale.approval_status === 'approved') {
      return ApiErrors.conflict('Il tuo negozio è già approvato.');
    }
    if (!(RUOLI_CHE_POSSONO_CHIEDERE as readonly string[]).includes(String(attuale.role))) {
      return ApiErrors.conflict(
        "Questo account ha già un altro ruolo: per aprire un negozio usa un account diverso o scrivi all'assistenza.",
      );
    }

    // 11/12/2026 — IL NOME DEL NEGOZIO È OBBLIGATORIO. Nicola: «da oggi un venditore si inscrive solo con email e
    // password, tutte le altre cose sono facoltative, invece il nome del negozio è obbligatorio». Senza nome non
    // si iscrive nessuno. Vale anche se il nome manca solo nel corpo: chi l'ha già scritto sul profilo (una
    // richiesta da correggere, un rifiutato che rimanda) non lo deve riscrivere, e il nome salvato resta.
    const nomeGiaSalvato = ((attuale as { store_name?: string | null }).store_name ?? '').trim();
    if (!f.storeName && !nomeGiaSalvato) {
      return ApiErrors.invalidRequest('Scrivi il nome del tuo negozio: è l\'unico dato obbligatorio, oltre alle spunte.');
    }

    const adesso = new Date().toISOString();
    // 22/11/2026 — Il tipo di attività si scrive solo se il modulo lo manda.
    const tipo = f.businessType
      ? {
          business_type: f.businessType,
          business_type_detail: f.businessType === 'altro' ? (f.businessTypeDetail ?? '').trim() || null : null,
        }
      : {};
    const richiestaLetta = (attuale as { approval_requested_at?: string | null }).approval_requested_at ?? null;
    /**
     * 25/11/2026 — SI SCRIVE SOLO QUELLO CHE ARRIVA. Col modulo corto, chi corregge
     * la richiesta (o la rimanda dopo un rifiuto) non manda logo, foto, IBAN, ditta
     * e titolare: scriverli a null li avrebbe cancellati. Un campo assente resta
     * com'è sul profilo; uno mandato vuoto (PEC, SDI, IBAN) si svuota come prima.
     */
    const se = <T,>(v: T | undefined, colonna: string, valore: (x: T) => unknown) =>
      v === undefined ? {} : { [colonna]: valore(v) };
    const daScrivere = {
      // 07/12/2026 — Facoltativi anche questi: chi si iscrive con le sole spunte non li manda, e un dato
      // già scritto sul profilo non si cancella.
      ...se(f.contactPhone, 'phone', (x) => x),
      ...se(f.contactPhone, 'store_phone', (x) => x),
      ...se(f.storeName, 'store_name', (x) => x),
      ...se(f.storeAddress, 'store_address', (x) => x),
      ...se(f.storeLat, 'store_lat', (x) => x),
      ...se(f.storeLng, 'store_lng', (x) => x),
      // I dati dell'impresa: sono quelli che «Venduto da» mostra al cliente
      // e che l'amministratore controlla prima di approvare.
      ...se(f.businessVatNumber, 'business_vat_number', (x) => x),
      ...se(f.legalFirstName, 'legal_first_name', (x) => x),
      ...se(f.legalLastName, 'legal_last_name', (x) => x),
      ...se(f.legalFiscalCode, 'legal_fiscal_code', (x) => x.toUpperCase()),
      ...se(f.legalBirthDate, 'legal_birth_date', (x) => x),
      ...se(f.legalResidenceAddr, 'legal_residence_addr', (x) => x),
      ...se(f.legalResidenceCity, 'legal_residence_city', (x) => x),
      ...se(f.legalResidenceZip, 'legal_residence_zip', (x) => x),
      ...se(f.businessLegalName, 'business_legal_name', (x) => x),
      ...se(f.businessAddress, 'business_address', (x) => x),
      ...se(f.businessCity, 'business_city', (x) => x),
      ...se(f.businessZip, 'business_zip', (x) => x),
      ...se(f.businessPec, 'business_pec', (x) => x || null),
      ...se(f.businessSdi, 'business_sdi', (x) => (x ? x.toUpperCase() : null)),
      ...se(f.storeDescription, 'store_description', (x) => x || null),
      ...se(f.storeLogo, 'store_logo', (x) => x ?? null),
      ...se(f.storeMedia, 'store_media', (x) => x),
      ...se(f.billingIban, 'billing_iban', (x) => x || null),
    };
    const scrivi = (conTipo: boolean) => {
      const aggiorna = admin
        .from('profiles')
        .update({
          ...(conTipo ? tipo : {}),
          ...daScrivere,
          role: 'seller',
          is_approved: false,
          approval_status: 'pending',
          approval_requested_at: adesso,
          tos_accepted_at: adesso,
          privacy_accepted_at: adesso,
          data_accuracy_confirmed_at: adesso,
        })
        .eq('id', user.id)
        .in('role', [...RUOLI_CHE_POSSONO_CHIEDERE])
        // NULL = profilo vecchio che non ha mai chiesto niente: può chiedere.
        .or(`approval_status.is.null,approval_status.in.(${STATI_CHE_POSSONO_CHIEDERE.join(',')})`);
      // R11-008 — Due invii partiti insieme leggevano lo stesso profilo e scrivevano tutti e due:
      // due righe di consenso e due avvisi agli amministratori. La scrittura vale solo se la
      // richiesta precedente è ancora quella letta: il secondo invio non tocca niente.
      return (richiestaLetta
        ? aggiorna.eq('approval_requested_at', richiestaLetta)
        : aggiorna.or('approval_requested_at.is.null')
      ).select('id');
    };
    let { data: scritti, error } = await scrivi(true);
    if (f.businessType && mancaLaColonnaDelTipo(error)) {
      logger.warn('[seller-apply] colonna del tipo di attività assente: manca la migrazione 703, salvo senza il tipo', {
        userId: user.id, code: error?.code,
      });
      ({ data: scritti, error } = await scrivi(false));
    }

    if (error) {
      logger.error('[seller-apply] richiesta non salvata', { userId: user.id, code: error.code, message: error.message });
      return ApiErrors.internal('Non è stato possibile inviare la richiesta');
    }
    if (!scritti || scritti.length === 0) {
      // R11-008 — Un altro invio della stessa richiesta è passato un attimo prima: è già arrivata.
      const { data: dopo } = await admin.from('profiles').select('approval_status, approval_requested_at').eq('id', user.id).maybeSingle();
      const giaArrivata = (dopo as { approval_status?: string | null; approval_requested_at?: string | null } | null);
      if (giaArrivata?.approval_status === 'pending' && giaArrivata.approval_requested_at && giaArrivata.approval_requested_at !== richiestaLetta) {
        return NextResponse.json({ ok: true }, { status: 200 });
      }
      // Lo stato è cambiato fra la lettura e la scrittura (es. sospeso dallo staff).
      return ApiErrors.conflict('Lo stato del tuo account è appena cambiato: ricarica la pagina.');
    }

    // La richiesta è dentro: ora, e solo ora, si prova a segnare chi ha mandato il negozio.
    await salvaIlPortatore(admin, user.id, f.portatore);
    // E chi chiede di vendere ha scelto MyCity: approvato, si vede anche senza abbonamento.
    await segnaCheHaSceltoMyCity(admin, user.id);

    // L'accettazione dei Termini va a verbale con la versione del testo, come
    // alla registrazione: senza la riga, appena approvato il negozio si vedeva
    // chiedere di nuovo le condizioni (/accetta-condizioni).
    // La richiesta è già salvata: un verbale che non entra si scrive nei log, e
    // la pagina /accetta-condizioni lo richiederà.
    // Collaudo K04 — una domanda già in attesa che il negozio corregge (o rimanda dopo due secondi)
    // non è un nuovo consenso: la riga a verbale c'è già dal primo invio.
    // 21/11/2026 (R03-009) — «Già in attesa» è la richiesta vera, come la leggono /sell e la coda
    // dell'amministrazione: un NEGOZIO in attesa con la data della richiesta. Ogni profilo nasce
    // «pending»: un cliente con la data rimasta da un tentativo precedente (o scritta da lui, la
    // colonna è fra quelle che può toccare) non è in coda, e senza il ruolo qui non riceveva mai
    // né il verbale né l'avviso agli amministratori.
    const giaAVerbale = attuale.approval_status === 'pending' && attuale.role === 'seller' && !!(attuale as { approval_requested_at?: string | null }).approval_requested_at;
    if (!giaAVerbale) try {
      const { error: errConsenso } = await admin.from('consent_log').insert({
        user_id: user.id,
        categoria: 'privacy_terms',
        valore: true,
        versione_testo: VERSIONE_TESTI_LEGALI.slice(0, 60),
        ip: getClientIp(req),
        user_agent: req.headers.get('user-agent')?.slice(0, 300) ?? null,
      });
      if (errConsenso) {
        logger.error('[seller-apply] consenso non messo a verbale', { userId: user.id, message: errConsenso.message });
      }
    } catch (errore) {
      logger.error('[seller-apply] consenso non messo a verbale', { userId: user.id, errore });
    }

    // Nicola deve saperlo subito: la coda dei negozi da approvare non avvisa da sola.
    // Una richiesta già in attesa che il negozio corregge non è un negozio nuovo: niente secondo avviso.
    const eraGiaInAttesa = attuale.approval_status === 'pending' && attuale.role === 'seller' && !!(attuale as { approval_requested_at?: string | null }).approval_requested_at;
    if (!eraGiaInAttesa) try {
      // 11/12/2026 — Il nome c'è sempre (è obbligatorio): quello mandato, o quello già salvato sul profilo.
      const nome = f.storeName ?? nomeGiaSalvato;
      await notifyAdmins(
        'Nuovo negozio da approvare',
        // 22/11/2026 — Con il tipo: «Bar Roma (bar o caffetteria)», non più solo il nome.
        nome
          ? `${nome}${f.businessType ? ` (${descriviAttivita(f.businessType, f.businessTypeDetail)})` : ''} ha chiesto di entrare su MyCity: approva da Utenti.`
          : `Un negozio senza nome ancora${user.email ? ` (${user.email})` : ''} si è iscritto su MyCity: lo trovi in Utenti. Per approvarlo servono nome, posizione, partita IVA e dati di chi firma.`,
        '/admin/users',
      );
    } catch (errore) {
      logger.error('[seller-apply] avviso agli amministratori non partito', { userId: user.id, errore });
    }

    // 24/11/2026 — Nicola: «un nuovo cliente che si collega a MyCity si inserisce nel database dei
    // clienti, e deve sfruttare il modulo 12». La nuova attività va anche al flusso n8n «16 · Nuovo
    // cliente da MyCity», che prepara la sua scheda nel foglio Clienti come fa il modulo 12.
    // Spento finché Nicola non scrive indirizzo e segreto; non blocca mai l'iscrizione.
    // 07/12/2026 — Una scheda senza nome nel foglio Clienti non serve a nessuno: parte la prima volta che il
    // negozio ha un nome, scritto qui o prima da un'altra strada (Admin → Utenti), e una volta sola: la memoria
    // sta nel registro delle azioni (lib/agenzia/nuovo-cliente-una-volta.ts). Il collaudo del 7/12 l'aveva
    // trovata muta per chi riceveva il nome da Nicola e per il rifiutato che rimanda con le sole spunte.
    const giaScritto = attuale as { store_name?: string | null; store_address?: string | null; business_type?: string | null; business_type_detail?: string | null };
    const nomeDelNegozio = f.storeName ?? (giaScritto.store_name ?? '').trim();
    const tipoDelNegozio = f.businessType ?? ((TIPI_ATTIVITA as readonly string[]).includes(giaScritto.business_type ?? '') ? (giaScritto.business_type as (typeof TIPI_ATTIVITA)[number]) : undefined);
    const indirizzo = f.storeAddress ?? (giaScritto.store_address?.trim() || undefined);
    if (nomeDelNegozio) {
      await mandaAlFlussoUnaVolta(admin, {
        idAttivita: user.id,
        nome: nomeDelNegozio,
        tipo: tipoDelNegozio ?? null,
        tipoDescritto: tipoDelNegozio ? descriviAttivita(tipoDelNegozio, f.businessType ? f.businessTypeDetail : giaScritto.business_type_detail) : null,
        indirizzo: indirizzo ?? null,
        // 25/11/2026 — Il modulo corto non chiede la sede legale: la città si ricava dall'indirizzo del negozio.
        citta: f.businessCity ?? cittaDallIndirizzo(indirizzo),
        descrizione: f.storeDescription ?? null,
        // 26/11/2026 — Gli indizi del titolare, ricontrollati qui: uno storto si lascia fuori, non ferma l'iscrizione.
        indizi: indiziDelTitolare(f.instagram, f.googleMaps),
      });
    }

    return NextResponse.json({ ok: true }, { status: 200 });
  },
);

/**
 * R11-003 — I DATI PER I BONIFICI DI UN NEGOZIO GIÀ ISCRITTO.
 *
 * IBAN, ragione sociale, partita IVA, sede, PEC e SDI si scrivevano solo dal
 * modulo d'iscrizione: chi era gia' approvato veniva rimandato a
 * /seller/profile (che quei campi non li aveva) e il POST qui sopra gli
 * rispondeva «già approvato». Un negozio approvato prima del modulo nuovo, o
 * che cambia banca, non poteva scrivere l'IBAN: Nicola il lunedi' non sapeva
 * dove mandare il bonifico. Qui si aggiornano SOLO quei dati, con gli stessi
 * controlli dell'iscrizione, senza toccare ruolo e stato del negozio.
 */
const DatiPerIBonifici = z.object({
  billingIban: z
    .string()
    .transform(normalizzaIban)
    .refine((v) => ibanValido(v), { message: 'IBAN non valido: controlla i caratteri' }),
  businessLegalName: CampiRichiesta.shape.businessLegalName,
  businessVatNumber: CampiRichiesta.shape.businessVatNumber,
  businessAddress: CampiRichiesta.shape.businessAddress,
  businessCity: CampiRichiesta.shape.businessCity,
  businessZip: CampiRichiesta.shape.businessZip,
  businessPec: CampiRichiesta.shape.businessPec,
  businessSdi: CampiRichiesta.shape.businessSdi,
});

export const PATCH = withAuthRateLimit(
  { name: 'seller-billing', max: 10, windowMs: 60_000 },
  async ({ user, req }) => {
    let corpo: unknown;
    try {
      corpo = await jsonRichiesta(req, TETTO_JSON);
    } catch (errore) {
      if (errore instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge(errore.message);
      return ApiErrors.invalidRequest('Richiesta non leggibile');
    }
    const esito = DatiPerIBonifici.safeParse(corpo);
    if (!esito.success) return ApiErrors.invalidRequest(esito.error.issues[0]?.message ?? 'Dati non validi');
    const f = esito.data;

    const admin = getAdminSupabase();
    const { data: attuale, error: errLettura } = await admin
      .from('profiles')
      // R04 — Nome, posizione e chi firma: le colonne che l'approvazione pretende, per dire nell'avviso
      // se un negozio in attesa si può approvare (come le rotte della partita IVA e di chi firma).
      .select('role, approval_status, billing_iban, store_name, store_address, store_lat, store_lng, legal_first_name, legal_last_name, legal_fiscal_code, legal_birth_date, business_legal_name, business_vat_number, business_address, business_city, business_zip, business_pec, business_sdi')
      .eq('id', user.id)
      .maybeSingle();
    if (errLettura) {
      logger.error('[seller-billing] profilo non leggibile', { userId: user.id, message: errLettura.message });
      return ApiErrors.internal('Non è stato possibile salvare i dati');
    }
    if (!attuale) return ApiErrors.notFound('Profilo non trovato');
    if (attuale.role !== 'seller') return ApiErrors.forbidden('Solo un negozio può salvare i dati per i bonifici.');
    if (attuale.approval_status === 'suspended') {
      return ApiErrors.forbidden("Il tuo negozio è sospeso: per i dati dei bonifici scrivi all'assistenza.");
    }

    // La partita IVA controllata all'approvazione non si cambia da qui: come in
    // /api/seller/partita-iva, per cambiarla si scrive all'assistenza.
    const att = attuale as Record<string, string | null | undefined>;
    const ivaPrima = att.business_vat_number ? normalizzaPiva(String(att.business_vat_number)) : '';
    if (ivaPrima && ivaPrima !== normalizzaPiva(f.businessVatNumber)) {
      return ApiErrors.conflict("La partita IVA c'è già: per cambiarla scrivi all'assistenza.");
    }

    const { data: scritti, error } = await admin
      .from('profiles')
      .update({
        billing_iban: f.billingIban,
        business_legal_name: f.businessLegalName,
        business_vat_number: f.businessVatNumber,
        business_address: f.businessAddress,
        business_city: f.businessCity,
        business_zip: f.businessZip,
        business_pec: f.businessPec || null,
        business_sdi: f.businessSdi ? f.businessSdi.toUpperCase() : null,
      })
      .eq('id', user.id)
      .eq('role', 'seller')
      .neq('approval_status', 'suspended')
      // Due salvataggi insieme partiti dal campo vuoto: scrive solo chi trova
      // ancora vuota (o uguale) la partita IVA letta sopra.
      .or(ivaPrima
        ? `business_vat_number.eq.${att.business_vat_number}`
        : 'business_vat_number.is.null,business_vat_number.eq.')
      .select('id');
    if (error) {
      logger.error('[seller-billing] dati non salvati', { userId: user.id, code: error.code, message: error.message });
      return ApiErrors.internal('Non è stato possibile salvare i dati');
    }
    if (!scritti || scritti.length === 0) {
      return ApiErrors.conflict('Lo stato del tuo account è appena cambiato: ricarica la pagina.');
    }

    // Un IBAN cambiato e' la mossa di chi vuole dirottare un bonifico: lo sa
    // subito chi paga, prima del lunedi'.
    const prima = normalizzaIban(String((attuale as { billing_iban?: string | null }).billing_iban ?? ''));
    if (prima !== f.billingIban) {
      try {
        await notifyAdmins(
          prima ? 'IBAN del negozio cambiato' : 'IBAN del negozio inserito',
          `${(attuale as { store_name?: string | null }).store_name ?? 'Un negozio'} ha ${prima ? 'cambiato' : 'inserito'} l'IBAN per i bonifici (finisce con ${f.billingIban.slice(-4)}). Controlla prima del prossimo bonifico.`,
          '/admin/payouts',
        );
      } catch (errore) {
        logger.error('[seller-billing] avviso del cambio IBAN non partito', { userId: user.id, errore });
      }
    }

    // I dati fiscali sono quelli che il cliente legge in «Venduto da»: ogni
    // cambio lo sa subito chi approva i negozi.
    const nuovi: Record<string, string | null> = {
      business_legal_name: f.businessLegalName,
      business_address: f.businessAddress,
      business_city: f.businessCity,
      business_zip: f.businessZip,
      business_pec: f.businessPec || null,
      business_sdi: f.businessSdi ? f.businessSdi.toUpperCase() : null,
    };
    const cambiati = Object.keys(nuovi).filter(
      (k) => String(att[k] ?? '').trim() !== String(nuovi[k] ?? '').trim() && String(att[k] ?? '').trim() !== '',
    );
    if (!ivaPrima) cambiati.push('business_vat_number (prima volta)');
    if (cambiati.length > 0) {
      // R04 — Un negozio in attesa non è ancora stato verificato: l'avviso dice se ora si può approvare o
      // cosa manca, con la stessa regola delle rotte della partita IVA e di chi firma.
      const ancora = attuale.approval_status === 'pending'
        ? cosaMancaAlNegozioPerLApprovazione({ ...(attuale as unknown as NegozioDaControllare), business_vat_number: f.businessVatNumber })
        : null;
      try {
        await notifyAdmins(
          'Dati fiscali del negozio cambiati',
          `${(attuale as { store_name?: string | null }).store_name ?? 'Un negozio'} ha cambiato: ${cambiati.join(', ')}. ` +
            (ancora === null
              ? "Controlla che siano ancora quelli verificati all'approvazione."
              : ancora.length === 0
                ? 'Ora ha tutto: si può approvare da Utenti.'
                : `Per approvarlo manca ancora ${inUnaFrase(ancora)}: glielo chiede la sua pagina.`),
          '/admin/users',
        );
      } catch (errore) {
        logger.error('[seller-billing] avviso del cambio dei dati fiscali non partito', { userId: user.id, errore });
      }
    }

    return NextResponse.json({ ok: true }, { status: 200 });
  },
);
