import { prezziDelCarrello } from '@/lib/ordini/prezzi';
import { CODICI_SCONTO_IN_CASSA } from '@/lib/funzioni-al-lancio';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAdminSupabase, getServerSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { withAuthRateLimit, assertCanPurchase } from '@/lib/api/middleware';
import { vaChiestaSenzaTrattenere } from '@/lib/auth/accettazione-testi';
import { TETTO_PORTIERE_MS } from '@/lib/auth/decisione-portiere';
import { ApiErrors, apiError, apiSuccess } from '@/lib/api/responses';
import { rivendicaIlCodiceSconto } from '@/lib/ordini/rivendica-il-codice-sconto';
import { RITIRO_IN_NEGOZIO_ATTIVO } from '@/lib/constants';
import { coordinateDellaConsegna } from '@/lib/ordini/coordinate-della-consegna';
import { fuoriZonaDiConsegna, motivoFuoriZona } from '@/lib/ordini/zona-di-consegna';
import { romeNow } from '@/lib/store-hours';
import { MOTIVO_FASCIA_PIENA, motivoFasciaRifiutata, motivoRitiroRifiutato } from '@/lib/quando-arriva';
import { eLaFasciaPienaDelDatabase, rifiutoPerFasciaPiena } from '@/lib/ordini/giri-della-fascia';
// R09-009 — La fascia riportata al giorno della richiesta: una copia sola, condivisa con la carta.
import { fasciaDelGiornoDellaRichiesta, fasciaLeggibile } from '@/lib/ordini/fascia-leggibile';
import { contaFattoriniOnline, eConsegnaVeloce, veloceSiPuo } from '@/lib/ordini/consegna-veloce';
import { computeOrderSplit } from '@/lib/stripe/client';
import { fetchActiveDiscounts, type MappaSconti } from '@/lib/promotions';
import { sendEmail, type SendEmailResult } from '@/lib/email/client';
import { orderConfirmedBuyerTemplate, newOrderSellerTemplate } from '@/lib/email/templates';
import { contaAcquisto, analyticsConsentita } from '@/lib/analytics/server';
import { clientIdGaDalCookie } from '@/lib/analytics/ga-client-id';
import { marcaCarrelloRecuperato } from '@/lib/carrelli-abbandonati';
import { togliIlPagatoDalCarrelloSalvato } from '@/lib/carrello-sul-server';
import { collegaConsensiAnonimi, identificativiAnonimi } from '@/lib/analytics/riconcilia-consenso';
import { variantiDaiCookie } from '@/lib/analytics/varianti-dai-cookie';
import { chiaveCheckoutValida } from '@/lib/analytics/chiave-checkout';
import { dopoLaRisposta } from '@/lib/api/dopo-la-risposta';
import { conFilaPerRichiesta } from '@/lib/api/fila-per-richiesta';
import { CAMPI_124, conRipiegoSchema, senzaCampi } from '@/lib/db/migrazione-124';
import { COLONNA_CHIAVE_DEL_CARRELLO, conLaChiaveDelCarrello } from '@/lib/ordini/chiave-del-carrello';
import { decisioneSuChiaveOccupata, MESSAGGIO_ORDINE_IN_CORSO } from '@/lib/ordini/tentativo';
import { idOrdiniDelTentativo } from '@/lib/ordini/chiave-dopo-l-errore';
import { liberaRiserveAbbandonate } from '@/lib/ordini/riserve-abbandonate';
import { ordineInContantiPuoNascere } from '@/lib/ordini/ordine-in-contanti-puo-nascere';
import { campoFasciaConsegna } from '@/lib/ordini/fascia-consegna';
import { rispostaPerCarrelloNonVendibile, validaRigaDelCarrello } from '@/lib/ordini/valida-carrello';
import { conColonneDelServizio } from '@/lib/products/servizio';
import { jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { formatPriceFromCents } from '@/lib/format';
import { notifyAdmins } from '@/lib/stripe/webhook/comune';
import { avvisaSeLaPostaNonParte, indirizzoDellAccount, indirizzoNonLetto, segnaLaCodaSeLaPostaESpenta } from '@/lib/stripe/webhook/posta-non-partita';
import { MOTIVO_SOPRA_IL_TETTO_DEI_CONTANTI, sopraIlTettoDeiContanti } from '@/lib/ordini/tetto-dei-contanti';

// 009 / 190 — Queste risposte uscivano come `{ error: '…' }` grezzo, mentre
// tutto il resto del progetto risponde `{ ok:false, error:{ code, message } }`
// — la forma che il codice del browser si aspetta e che il file delle
// risposte dichiara «mai inconsistente». Sulle due rotte dei soldi il
// cliente vedeva «Qualcosa non ha funzionato» al posto di «il negozio e'
// chiuso»: il messaggio giusto c'era, e si perdeva nella forma sbagliata.

export const runtime = 'nodejs';

/**
 * 28/11/2026 (onda 3, R19-005) — IL TEMPO DELLA ROTTA, SCRITTO.
 *
 * Le email del nuovo ordine partono dopo la risposta, ma dentro questa stessa funzione
 * (`dopoLaRisposta`), una alla volta: per ogni negozio una al negozio e una al cliente, ognuna con
 * fino a 10 s di attesa del servizio di posta. Con il carrello più grande (10 negozi) e la posta
 * lenta sono circa 200 s; senza una durata dichiarata valeva quella del piano, e la funzione poteva
 * essere spenta a metà fila. 300 s coprono il caso peggiore con margine.
 *
 * Cosa cambia in produzione: con Fluid compute (oggi l'impostazione di Vercel) 300 s sono già la
 * durata di partenza, quindi niente; senza Fluid il tetto sale dai 10-15 s del piano a 300 s. Il
 * piano li accetta già: i lavori periodici hanno 300 s in vercel.json. Si paga il tempo usato,
 * non il tetto.
 */
export const maxDuration = 300;

const ItemSchema = z.object({
  productId: z.string().uuid(),
  quantity: z.number().int().positive().max(99),
  variantId: z.string().uuid().nullable().optional(),
});

const GroupSchema = z.object({
  sellerId: z.string().uuid(),
  items: z.array(ItemSchema).min(1).max(50),
});

const DeliverySchema = z.object({
  fullName: z.string().min(1).max(200),
  address: z.string().min(1).max(300),
  city: z.string().min(1).max(120),
  zip: z.string().min(1).max(20),
  phone: z.string().min(1).max(40),
  notes: z.string().max(500).optional().nullable(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
}).refine((d) => !(d.lat === 0 && d.lng === 0), { message: 'Coordinate di consegna non valide' });

/**
 * Quanti negozi al massimo in un carrello. Serve anche a rileggere gli ordini
 * di una chiave: gli identificativi si rifanno per tutte le posizioni possibili,
 * cosi' un carrello cambiato fra un tocco e l'altro non nasconde gli ordini nati.
 */
const NEGOZI_PER_CARRELLO = 10;

const Body = z.object({
  groups: z.array(GroupSchema).min(1).max(NEGOZI_PER_CARRELLO),
  delivery: DeliverySchema,
  couponCode: z.string().max(40).optional().nullable(),
  pickupInStore: z.boolean().default(false),
  // Opt-in: usa il credito MyCity (gift card / punti convertiti) per scalare il
  // totale. L'importo applicato è deciso SERVER-SIDE (addebito atomico), mai dal client.
  useCredit: z.boolean().default(false),
  // La fascia scelta in cassa. Non è più solo un'etichetta: da qui decide se il
  // negozio può servire (vedi `negozioPuoServire`), quindi si accettano solo le
  // sette che la cassa propone davvero — l'elenco è in lib/quando-arriva.ts.
  deliverySlot: campoFasciaConsegna,
  // 22/11/2026 — Il giorno di Roma della fascia («AAAA-MM-GG»), come l'ha contato la cassa quando
  // l'ha proposta: lo manda già (R19-017). Serve solo a `fasciaDelGiornoDellaRichiesta`.
  delivery_date: z.string().max(40).optional().nullable(),
  /**
   * 30/8/2026 (R163) — La chiave del checkout nata nel browser all'ingresso in
   * cassa. Serve SOLO ai conti: e' l'etichetta che lega `checkout_started` agli
   * `order_placed` che ne sono nati. Non decide niente sui soldi e non tocca
   * l'anti-doppione, che resta l'intestazione `idempotency-key`.
   */
  checkoutId: z.string().max(80).optional().nullable(),
  /**
   * 12/11/2026 (R03-011) — Il sottototale di ogni negozio come la cassa l'ha mostrato, in
   * centesimi e nello stesso ordine di `groups`. Non decide nessun importo (li ricalcola sempre
   * il server): serve solo a fermare l'ordine se i prezzi sono cambiati mentre il cliente era in
   * cassa. Facoltativo, per i browser con la pagina vecchia.
   */
  subtotaliVistiCents: z.array(z.number().int().nonnegative()).max(NEGOZI_PER_CARRELLO).optional().nullable(),
});

/**
 * 6/9/2026 — «ORDINE GIA IN CORSO» USCIVA IN UNA FORMA CHE NESSUN'ALTRA ROTTA USA.
 *
 * Il contratto del progetto (lib/api/responses.ts) dice che un errore e'
 * `{ ok:false, error:{ code, message } }` — «cosi' il frontend sa esattamente
 * cosa aspettarsi». Queste due uscite rispondevano invece `{ error: 'stringa' }`.
 * Chi scrive una chiamata nuova la legge nel modo sbagliato: il motivo vero non
 * arriva a schermo e chi sta comprando vede «Operazione non riuscita» senza
 * sapere perche' — su una rotta di cassa, la differenza fra riprovare e
 * abbandonare.
 *
 * `inCorso` resta dov'e', in cima al corpo: NON e' decorazione. Il browser lo
 * legge (`laChiaveVaButtata`, lib/ordini/chiave-dopo-l-errore.ts) per capire che
 * la chiave del tentativo appartiene a un invio gemello ancora vivo e NON va
 * buttata. Toglierlo da li' vuol dire ricreare il doppio ordine che tutta questa
 * storia serve a evitare. Il posto giusto per quel segnale sarebbe
 * `error.details`, ma spostarlo tocca il file che lo legge: quando si fa, si
 * fanno le due cose insieme.
 */
/**
 * Quante volte si prova a scrivere la riga che dice «questi ordini sono nati da
 * questa chiave». Un intoppo di rete passa al secondo colpo; se non passa
 * nemmeno al terzo non e' un intoppo, e scatta l'allarme.
 */
const SCRITTURE_DELLA_PROVA = 3;

/**
 * Per quanto una chiave del tentativo vale come «lo stesso invio ripetuto».
 * Chi ritocca «Ordina» perche' la risposta si e' persa lo fa entro minuti; lo
 * stesso pane il giorno dopo e' una spesa nuova. Mezza giornata tiene dentro il
 * ritocco lento e fuori la spesa del mattino dopo.
 */
const RIPETUTO_ENTRO_MS = 12 * 60 * 60_000;
/** Quante generazioni della stessa chiave si attraversano al massimo (ognuna e' una risposta persa a giorni di distanza). */
const GENERAZIONI_DELLA_CHIAVE = 10;

/**
 * 26/11/2026 — La migrazione 961 (la riserva scritta) non e' ancora sul
 * database: PostgREST non trova `reserve_stock` a due parametri. Allora si
 * riserva come prima, senza la riga, invece di fermare tutte le casse.
 */
function laRiservaScrittaNonCe(errore: unknown): boolean {
  const code = (errore as { code?: string } | null)?.code;
  return code === 'PGRST202' || code === '42883' || code === '42P01';
}

/**
 * 5/11/2026 — L'ALLARME CHE I COMMENTI PROMETTONO ARRIVA DAVVERO.
 *
 * Nei rami «serve una correzione a mano» (ordine nato in parte, ordine senza
 * articoli, annullamento non riuscito) partiva solo una riga nel registro, mentre
 * al cliente si diceva «ti aiutiamo noi». Adesso parte anche la campanella agli
 * amministratori, con la cifra. Non lancia mai: la risposta al cliente non cambia.
 */
async function allarmeAgliAmministratori(titolo: string, corpo: string, link = '/admin/orders'): Promise<void> {
  try {
    await notifyAdmins(titolo, corpo, link);
  } catch (e) {
    logger.error('[cod] allarme agli amministratori non partito', { titolo, message: e instanceof Error ? e.message : String(e) });
  }
}

/**
 * 26/11/2026 — LA POSTA SPENTA NON FA PIÙ NASCERE GLI ORDINI IN SILENZIO.
 *
 * Senza RESEND_API_KEY (o RESEND_FROM) sul sito vero `sendEmail` risponde «skipped» e lascia solo
 * una riga nel registro: l'ordine nasceva, il negozio non riceveva «Nuovo ordine», il cliente
 * nessuna conferma, e nessuno lo sapeva (l'avviso della posta rifiutata salta apposta i «skipped»,
 * e il semaforo /api/health lo vede solo chi lo apre). Adesso, sul sito vero, parte la campanella
 * agli amministratori, una volta per ordine (dal 2/12: dice che l'email è in coda). Le variabili mancanti
 * restano da mettere su Vercel: questo è il segnale, non la cura. Non lancia mai.
 */
async function avvisaSeLaPostaESpenta(
  orderId: string,
  esito: SendEmailResult,
  quale: 'il «Nuovo ordine» al negozio' | 'la conferma al cliente',
): Promise<void> {
  if (process.env.VERCEL_ENV !== 'production') return;
  // R04 — «È in coda» solo per l'email di questa chiamata, e solo se la sua riga in email_queue è entrata
  // (`inCoda: true`): l'altra email dello stesso ordine può non esserci entrata, o non essere ancora partita.
  // Che cosa legge davvero l'amministratore, con le chiavi di oggi (notifyAdmins scarta il doppione, vince
  // chi scrive per primo):
  // - email in coda: posta-non-partita, chiamata appena prima, ha già scritto `posta-spenta:<ordine>` per
  //   questa stessa email; questa campanella, con la stessa chiave, arriva solo se quella non è stata scritta.
  //   Una campanella per ordine.
  // - coda che rifiuta la riga (`inCoda: false`): qui non suona niente. lib/email/client.ts ha già suonato
  //   «Email persa» con la chiave `avvisoDellaCoda`, e posta-non-partita usa la stessa chiave, quindi resta
  //   quella sola: una campanella per ogni email persa, che dice di avvisare a mano.
  if (esito.ok || !('skipped' in esito) || !/RESEND_(API_KEY|FROM)/.test(esito.reason) || esito.inCoda !== true) return;
  try {
    await notifyAdmins(
      // R13-025 — Senza faccina, come gli altri avvisi (migrazione 215, R31-024, R06-010).
      'Ordine senza email: la posta del sito è spenta',
      `L'ordine in contanti #${orderId.slice(0, 8)} è nato, ma la posta non è partita (${esito.reason}): ` +
        // 2/12/2026 (ondata 2) — Le due email di questa rotta hanno sempre `rimandaA`: con la posta
        // spenta sul sito vero lib/email/client.ts le mette in coda, e il giro send-emails le spedisce
        // quando la variabile torna, entro i 3 giorni di `scade_at` (anche se l'ordine è stato
        // annullato nel frattempo). «Avvisa tu il negozio» faceva arrivare il negozio due avvisi.
        `${quale} è in coda. Parte da sola appena la posta torna, ` +
        'entro 3 giorni; se intanto l\'ordine viene annullato, parte lo stesso. ' +
        'La posta si riaccende mettendo la variabile su Vercel (Production).',
      `/admin/orders/${orderId}`,
      { unaVoltaPer: `posta-spenta:${orderId}` },
    );
  } catch (e) {
    logger.error('[cod] campanella della posta spenta non partita', { orderId, message: e instanceof Error ? e.message : String(e) });
  }
}

/**
 * 5/11/2026 — GLI ORDINI DI PRIMA SONO TUTTI ANNULLATI: NON SI DICE «FATTO».
 *
 * Entro la finestra, lo stesso carrello ritoccato dopo che il negozio ha annullato l'ordine (o
 * dopo l'annullo automatico) riceveva «Ordine effettuato!» con l'ordine annullato: il carrello si
 * svuotava e la pagina diceva «Annullato». Se tutti gli ordini della chiave sono annullati non sono
 * un invio da ripetere: si dice com'è andata e si libera la chiave, così il tocco dopo (con una
 * chiave nuova, quindi identificativi nuovi) fa un ordine vero. Nessun doppione: di quella chiave
 * non resta in piedi niente.
 *
 * Eccezione voluta al patto di `conLaChiaveLiberata` («lo mette solo chi ha tolto la riga»): qui la
 * riga NON si toglie. Gli identificativi degli ordini nascono dalla chiave: con la riga tolta, un
 * client che riusa la stessa chiave ricreerebbe gli stessi id, già presi dagli ordini annullati, e
 * resterebbe su «ordine già in corso». Con la riga al suo posto riceve di nuovo questo 409, e dopo
 * RIPETUTO_ENTRO_MS passa alla generazione dopo (`chiave~1`).
 */
function tuttiAnnullati(ordini: Array<{ delivery_status?: unknown }> | null | undefined): boolean {
  return !!ordini && ordini.length > 0 && ordini.every((o) => o.delivery_status === 'CANCELED');
}

/**
 * 24/11/2026 (R03-012) — DUE VELOCI NELLO STESSO ISTANTE CON UN FATTORINO SOLO.
 *
 * `veloceSiPuo` legge i fattorini liberi PRIMA dell'inserimento: due clienti insieme leggevano
 * tutti e due «un fattorino libero» e nascevano due veloci. L'ultima parola adesso è del database
 * (migrazione 840): mette in fila le veloci in contanti e ferma quella che non ha più un fattorino
 * libero con 23514 e il segno `veloce_senza_fattorino_libero`. È un «no» col suo motivo (409),
 * non un guasto (500). Gli ordini che non sono veloci non arrivano mai qui.
 */
const VELOCE_SENZA_FATTORINO_LIBERO =
  "Adesso non c'è un fattorino libero per la consegna veloce. Scegli una fascia oraria: la consegna arriva quando la scegli tu.";
function eLaVeloceSenzaFattorinoLibero(errore: unknown): boolean {
  const e = errore as { code?: unknown; hint?: unknown } | null | undefined;
  return e?.code === '23514' && e?.hint === 'veloce_senza_fattorino_libero';
}

/**
 * 28/11/2026 (onda 3, R19-006) — LO STESSO CARRELLO CON UN'ALTRA FASCIA NON È «LO STESSO INVIO».
 *
 * La chiave del tentativo nasce dall'impronta del carrello (negozi, prodotti, quantità): fascia e
 * indirizzo non ci sono. Se la risposta del primo «Ordina» si perde e il cliente, prima di
 * ritoccare, cambia la fascia (o l'indirizzo), il ritocco arriva con la stessa chiave: la rotta
 * restituiva l'ordine di prima e la cassa diceva «fatto». Il cliente credeva di aver scelto
 * «Domani 9-11» e l'ordine era rimasto «Oggi 18-20», o a un altro indirizzo.
 *
 * Fare un ordine nuovo vorrebbe dire il doppione (stessa merce, due ordini); dire «fatto» è falso.
 * Allora 409 col vero: l'ordine c'è già, con quella fascia e quell'indirizzo, e per cambiarli si
 * annulla (si può finché il negozio non l'ha accettato) e si ordina di nuovo. La chiave resta (niente
 * `chiaveLiberata`): un altro tocco ritrova lo stesso 409, mai un secondo ordine; con l'ordine di
 * prima annullato vale `ordineDiPrimaAnnullato`, e il tocco dopo ne fa uno nuovo.
 *
 * Si confronta solo quello che l'ordine scritto dice: un campo vuoto non conta come «diverso».
 * La fascia si confronta come giorno vero (`fasciaLeggibile`): «Domani 9-11» scelto alle 23:50 e
 * riportato a «In giornata 9-11» dopo mezzanotte è la stessa consegna.
 */
type ConsegnaScritta = {
  id?: unknown;
  created_at?: unknown;
  delivery_slot?: unknown;
  pickup_in_store?: unknown;
  delivery_address?: unknown;
  delivery_city?: unknown;
  delivery_zip?: unknown;
};

const COLONNE_DELLA_CONSEGNA = 'delivery_slot, pickup_in_store, delivery_address, delivery_city, delivery_zip, created_at';

function testoPulito(v: unknown): string {
  return String(v ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function fasciaNelCalendario(fascia: string, natoIl: string | number | Date): string {
  return fasciaLeggibile({ delivery_slot: fascia, created_at: new Date(natoIl).toISOString(), pickup_in_store: false }) ?? fascia;
}

function consegnaCambiata(
  ordini: ConsegnaScritta[] | null | undefined,
  chiesta: { ritiro: boolean; fascia: string | null | undefined; indirizzo: string; citta: string; cap: string },
  adesso: Date,
): ConsegnaScritta | null {
  for (const o of ordini ?? []) {
    if (typeof o.pickup_in_store === 'boolean' && o.pickup_in_store !== chiesta.ritiro) return o;
    if (chiesta.ritiro) continue;
    if (typeof o.delivery_slot === 'string' && o.delivery_slot && chiesta.fascia) {
      const nato = typeof o.created_at === 'string' && Number.isFinite(Date.parse(o.created_at)) ? o.created_at : adesso;
      if (fasciaNelCalendario(o.delivery_slot, nato) !== fasciaNelCalendario(chiesta.fascia, adesso)) return o;
    }
    const campi: Array<[unknown, string]> = [
      [o.delivery_address, chiesta.indirizzo],
      [o.delivery_city, chiesta.citta],
      [o.delivery_zip, chiesta.cap],
    ];
    if (campi.some(([scritto, nuovo]) => typeof scritto === 'string' && scritto.trim() !== '' && testoPulito(scritto) !== testoPulito(nuovo))) {
      return o;
    }
  }
  return null;
}

function giaOrdinatoConUnAltraConsegna(o: ConsegnaScritta, orderIds: string[]): NextResponse {
  const fascia = typeof o.delivery_slot === 'string' && o.delivery_slot
    ? fasciaLeggibile({
      delivery_slot: o.delivery_slot,
      created_at: typeof o.created_at === 'string' ? o.created_at : null,
      pickup_in_store: false,
    }) ?? o.delivery_slot
    : null;
  const come = o.pickup_in_store === true
    ? 'con il ritiro in negozio'
    : [fascia ? `con consegna «${fascia}»` : null, typeof o.delivery_address === 'string' && o.delivery_address.trim() ? `in ${o.delivery_address.trim()}` : null]
      .filter(Boolean)
      .join(' ');
  return apiError(
    409,
    `Questo carrello l’hai già ordinato poco fa${come ? ` ${come}` : ''}: l’ordine è in «I miei ordini» e non ne facciamo un secondo. ` +
      'Se vuoi un’altra fascia o un altro indirizzo, annullalo dalla pagina dell’ordine (si può finché il negozio non l’ha accettato) e ordina di nuovo.',
    'GIA_ORDINATO_CON_UN_ALTRA_CONSEGNA',
    { orderIds },
  );
}

function ordineDiPrimaAnnullato(): Promise<NextResponse> {
  return conLaChiaveLiberata(
    ApiErrors.conflict(
      'Il tuo ordine di prima con questo carrello è stato annullato. Tocca di nuovo «Ordina» per farne uno nuovo.',
    ),
  );
}

function tentativoScaduto(natoIl: unknown): boolean {
  if (typeof natoIl !== 'string') return false;
  const nato = new Date(natoIl).getTime();
  return Number.isFinite(nato) && Date.now() - nato > RIPETUTO_ENTRO_MS;
}

function ordineGiaInCorso(): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      // 5/11/2026 — L'attesa vera: un invio gemello si considera morto dopo ABBANDONATO_DOPO_MS
      // (un minuto), e fino ad allora ogni ritocco riceve questa risposta. «Qualche secondo» era falso.
      error: { code: 'CONFLICT', message: MESSAGGIO_ORDINE_IN_CORSO },
      inCorso: true,
    },
    { status: 409 },
  );
}

/**
 * 28/10/2026 — «NON VEDO SE IL TUO ORDINE C'E'» SI DICE TENENDO LA CHIAVE.
 *
 * Sulla chiave abbandonata la rotta guarda gli ordini veri prima di ricrearli.
 * Se quella lettura cade, ci si ferma con un 503: giusto. Ma un 503 senza
 * `inCorso`, per il browser, vuol dire «butta la chiave» (`laChiaveVaButtata`):
 * il carrello resta pieno, il tocco dopo parte con una chiave nuova che non
 * conosce gli ordini gia' nati, e nasce il SECONDO ordine in contanti.
 *
 * Qui gli ordini potrebbero esserci, e la chiave e' l'unico filo che li lega a
 * quel carrello: resta. Al tocco dopo, con la stessa chiave, la rotta rilegge:
 * se li trova li restituisce, se non ci sono li crea una volta sola.
 *
 * `inCorso` e' il nome che il browser sa leggere oggi per «tieni la chiave».
 * Un segnale col nome giusto («la chiave puo' avere ordini») chiede di toccare
 * anche lib/ordini/chiave-dopo-l-errore.ts: va fatto insieme, non da una parte.
 */
function nonVedoSeLOrdineCe(): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      error: {
        code: 'SERVICE_UNAVAILABLE',
        message: 'Non riusciamo a controllare il tuo ordine in questo momento. Riprova fra poco.',
      },
      inCorso: true,
    },
    { status: 503 },
  );
}

/**
 * 29/10/2026 — LA CHIAVE CHE NON SI RIESCE A REGISTRARE NON SI BUTTA.
 *
 * Se l'inserimento della chiave cade per un guasto (non per un duplicato), la
 * rotta non sa se quella chiave aveva gia' ordini: e' proprio il caso della
 * risposta persa sulla rete, col cliente che ritocca «Ordina» con la stessa
 * chiave. Un 503 senza `inCorso` faceva buttare la chiave al browser, col
 * carrello pieno: al tocco dopo una chiave nuova, e il SECONDO ordine.
 * Qui la chiave resta: al tocco dopo la rotta rilegge e decide.
 */
function nonRiescoARegistrare(): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      error: { code: 'SERVICE_UNAVAILABLE', message: "Impossibile registrare l'ordine, riprova fra poco." },
      inCorso: true,
    },
    { status: 503 },
  );
}

/**
 * 29/10/2026 — UNA PARTE DELL'ORDINE C'E', L'ALTRA NO: CI SI FERMA.
 *
 * Sulla chiave abbandonata si trovano gli ordini di quella chiave, ma non
 * tutti i negozi del carrello. Ricreare farebbe il doppione di quelli nati;
 * dire «fatto» perderebbe in silenzio quelli mancanti. Scelta di Nicola del
 * 26/10: coi soldi il sito si ferma, avvisa con la cifra, e la correzione la
 * fa lui a mano. La chiave resta (`inCorso`), cosi' nessun tocco successivo
 * crea niente.
 */
function ordineArrivatoInParte(): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      error: {
        code: 'CONFLICT',
        message: 'Una parte del tuo ordine è già arrivata ai negozi. Non riprovare: controlla «I miei ordini», ti aiutiamo noi a sistemare il resto.',
      },
      inCorso: true,
    },
    { status: 409 },
  );
}

/**
 * 31/10/2026 — L'ORDINE C'E' MA SENZA ARTICOLI: CI SI FERMA.
 *
 * La riga dell'ordine e' nata, i suoi articoli no (l'invio di allora e' morto
 * in mezzo). Al negozio non e' arrivato niente. Non si dice «fatto» e non si
 * ricrea: si avvisa e la chiave resta, come per l'ordine nato in parte.
 */
function ordineRimastoAMeta(): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      error: {
        code: 'CONFLICT',
        message: 'Il tuo ordine si è fermato a metà e il negozio non l’ha ricevuto. Non riprovare: ti aiutiamo noi a sistemarlo.',
      },
      inCorso: true,
    },
    { status: 409 },
  );
}

/**
 * 31/10/2026 — IL BROWSER BUTTA LA CHIAVE SOLO SE GLIELO DICIAMO NOI.
 *
 * La regola era «butta la chiave, a meno che il server dica `inCorso`». Ma
 * quando la funzione cade a meta' (tempo scaduto, 5xx della piattaforma) la
 * risposta non e' nemmeno JSON: il browser la leggeva come `{}`, buttava la
 * chiave col carrello pieno, e il tocco dopo — con una chiave nuova — creava il
 * SECONDO ordine in contanti accanto a quello gia' nato.
 *
 * Adesso il segnale e' al contrario: `chiaveLiberata` lo mette solo chi ha
 * davvero tolto la riga della chiave, cioe' `esciERilascia` quando nessun
 * ordine e' rimasto in piedi. Ogni altro errore, anche quello che non sappiamo
 * leggere, tiene la chiave: al tocco dopo la rotta rilegge e decide.
 */
async function conLaChiaveLiberata(risposta: NextResponse): Promise<NextResponse> {
  const corpo: unknown = await risposta.clone().json().catch(() => null);
  if (!corpo || typeof corpo !== 'object') return risposta;
  const intestazioni = new Headers(risposta.headers);
  intestazioni.delete('content-length');
  return NextResponse.json({ ...(corpo as Record<string, unknown>), chiaveLiberata: true }, {
    status: risposta.status,
    headers: intestazioni,
  });
}

/**
 * Crea ordini COD (pagamento alla consegna) SERVER-SIDE.
 *
 * SICUREZZA (H1 / COD): in passato il client inseriva direttamente gli ordini
 * via `supabase.from('orders').insert(...)` con `total_price`, `discount_amount`
 * e `payment_status` calcolati nel browser e RLS che controllava solo
 * `auth.uid() = user_id`. Un utente poteva quindi creare ordini con prezzi/sconti
 * arbitrari. Qui ricalcoliamo TUTTO dal DB (prezzi prodotto, spedizione, sconto
 * ritiro, coupon) e inseriamo con il client admin. La policy RLS di INSERT su
 * `orders`/`order_items` per il ruolo `authenticated` viene rimossa nella
 * migration di hardening: gli ordini si creano solo via questo endpoint o via
 * webhook Stripe.
 *
 * Rate limit: 30 ordini / 10 min per utente.
 */
// R09-006 — Una fila per richiesta per i lavori dopo la risposta (email, campanelle): vedi lib/api/fila-per-richiesta.ts.
export const POST = conFilaPerRichiesta(withAuthRateLimit(
  { name: 'orders-cod', max: 30, windowMs: 10 * 60_000 },
  async ({ user, profile, req }): Promise<NextResponse> => {
    const purchaseBlock = assertCanPurchase(profile);
    if (purchaseBlock) return purchaseBlock;
    if (!user.email) return ApiErrors.unauthorized();
    if (!user.email_confirmed_at) {
      return ApiErrors.forbidden('Conferma la tua email prima di ordinare.');
    }

    let body: z.infer<typeof Body>;
    try {
      body = Body.parse(await jsonRichiesta(req, TETTO_JSON));
    } catch (e) {
      return ApiErrors.invalidRequest('Dati ordine non validi', e instanceof Error ? e.message : undefined);
    }

    // Il ritiro in negozio passa dall'interruttore (RITIRO_IN_NEGOZIO_ATTIVO, acceso dal lancio, R12-009). Spento, il
    // browser potrebbe chiederlo lo stesso — una richiesta costruita a mano,
    // o una scheda aperta da prima del rilascio. Qui si spegne, una volta
    // sola, subito dopo la convalida: cosi' ogni uso piu' sotto lo vede gia'
    // falso e non c'e' un punto che possa sfuggire.
    body.pickupInStore = RITIRO_IN_NEGOZIO_ATTIVO && body.pickupInStore;

    // 17/11/2026 (R31-003) — Una consegna a domicilio ha sempre un orario: senza fascia l'ordine
    // nasceva con `delivery_slot` vuoto e il negozio non sapeva per quando prepararlo (la cassa
    // del sito ne manda sempre una). Qui, dopo lo spegnimento del ritiro: un ritiro spento è una consegna.
    if (!body.pickupInStore && !body.deliverySlot) return ApiErrors.invalidRequest('Scegli quando vuoi ricevere l’ordine.');

    // 22/11/2026 — «Domani» premuto alle 23:59 e arrivato dopo mezzanotte: la fascia si riporta al
    // giorno della richiesta, una volta sola e prima di ogni uso, come il ritiro qui sopra: il
    // controllo degli orari, l'ordine scritto e le email la vedono già giusta.
    if (!body.pickupInStore && body.deliverySlot && body.delivery_date) {
      const riportata = fasciaDelGiornoDellaRichiesta(body.deliverySlot, body.delivery_date, new Date());
      if (riportata === null) {
        return ApiErrors.conflict('La fascia che hai scelto è già passata. Scegline una ancora disponibile, oppure ordina per domani.');
      }
      body.deliverySlot = riportata;
    }

    const supa = await getServerSupabase();
    const admin = getAdminSupabase();

    // 17/11/2026 (R31-016) — I Termini in vigore anche qui, non solo nel portiere di /checkout: chi aveva
    // la cassa già aperta prima del cambio ordinava senza ripassarci. Stessa regola e stesso dubbio del portiere.
    const termini = await vaChiestaSenzaTrattenere(() => supa, user.id, TETTO_PORTIERE_MS);
    if (termini === 'chiedi') {
      return ApiErrors.forbidden('I Termini di MyCity sono cambiati: ricarica la pagina e accettali prima di ordinare.');
    }
    if (termini !== 'lascia-entrare') logger.warn('[contanti] Termini accettati non controllati prima dell’ordine', { esito: termini });

    /**
     * #172 — Doppio clic, un ordine solo.
     *
     * Il percorso in contanti non aveva nessuna protezione contro il doppio
     * invio. Un secondo tocco sul pulsante — la cosa piu' naturale del mondo
     * quando per due secondi non succede niente — creava DUE ordini, riservava
     * la merce due volte e addebitava il credito MyCity due volte. Il negozio
     * preparava due spese e il fattorino ne consegnava una: la differenza la
     * rimettevamo noi.
     *
     * Il browser manda una chiave per tentativo (intestazione
     * `Idempotency-Key`). Se quella chiave e' gia' passata di qui, si
     * restituiscono gli ordini di allora invece di crearne altri.
     */
    const chiaveDelBrowser = (req.headers.get('idempotency-key') ?? '').trim().slice(0, 100);
    let chiaveTentativo = chiaveDelBrowser;
    /**
     * Cosa tiene insieme gli ordini nati dallo stesso carrello, nei conti.
     * Se il browser manda la sua chiave si usa quella; altrimenti se ne fa una
     * qui — l'importante e' che sia UNA per invio, non una per ordine.
     */
    let chiaveCarrello = chiaveTentativo || `cod-${crypto.randomUUID()}`;
    // R19-006 — La consegna di questo invio, per riconoscere un ritocco con un'altra fascia o un altro indirizzo.
    const consegnaChiesta = {
      ritiro: body.pickupInStore,
      fascia: body.deliverySlot,
      indirizzo: body.delivery.address,
      citta: body.delivery.city,
      cap: body.delivery.zip,
    };
    if (chiaveTentativo) {
      /**
       * 21/8/2026 — LA CHIAVE SI RIVENDICA PRIMA, NON DOPO.
       *
       * Qui si LEGGEVA soltanto, e la riga veniva scritta in fondo alla rotta,
       * dopo aver creato gli ordini. Fra la lettura e la scrittura ci sono
       * centinaia di righe: due invii partiti nello stesso istante — il doppio
       * clic vero, quello che parte prima che il pulsante si spenga — leggevano
       * entrambi «nessuna chiave» e creavano entrambi gli ordini. La difesa
       * copriva il secondo clic lento, non quello veloce, che e' il caso comune.
       *
       * Adesso la chiave si prende all'inizio, con una INSERT: la chiave e'
       * chiave primaria, quindi il secondo invio prende un errore di duplicato
       * (23505) e non arriva mai a creare niente. Gli ordini veri si scrivono
       * dentro la stessa riga alla fine.
       */
      let { error: errRivendica } = await admin
        .from('cod_checkout_attempts')
        .insert({ chiave: chiaveTentativo, user_id: user.id, order_ids: [] });

      /**
       * 31/10/2026 — UNA CHIAVE VALE PER UN TENTATIVO, NON PER SEMPRE.
       *
       * Lunedi' la risposta del primo «Ordina» si perde: l'ordine nasce, ma il
       * browser non chiude il tentativo e la chiave resta nella scheda, con
       * l'impronta del carrello. Mercoledi', stessa scheda e stesso pane: stessa
       * chiave. Qui si trovava la riga di lunedi', si rispondeva «fatto» con
       * l'ordine di lunedi' e al forno non arrivava niente.
       *
       * Un invio ripetuto arriva entro minuti, non giorni. Una riga piu' vecchia
       * di `RIPETUTO_ENTRO_MS` non si riusa: si passa alla generazione dopo della
       * stessa chiave (`chiave~1`, `chiave~2`). E' calcolata, non casuale: il
       * ritocco di mercoledi' ricade sulla stessa generazione e ritrova gli
       * ordini di mercoledi', e gli identificativi degli ordini (che nascono
       * dalla chiave) non si scontrano con quelli di lunedi'. Se la riga non si
       * riesce a leggere si resta dove si e': meglio l'ordine di prima che il
       * doppione.
       */
      for (
        let generazione = 1;
        generazione <= GENERAZIONI_DELLA_CHIAVE && (errRivendica as { code?: string } | null)?.code === '23505';
        generazione++
      ) {
        const { data: vecchia } = await admin
          .from('cod_checkout_attempts')
          .select('created_at')
          .eq('chiave', chiaveTentativo)
          .eq('user_id', user.id)
          .maybeSingle();
        if (!tentativoScaduto(vecchia?.created_at)) break;
        chiaveTentativo = `${chiaveDelBrowser}~${generazione}`;
        chiaveCarrello = chiaveTentativo;
        ({ error: errRivendica } = await admin
          .from('cod_checkout_attempts')
          .insert({ chiave: chiaveTentativo, user_id: user.id, order_ids: [] }));
      }

      if (errRivendica) {
        if ((errRivendica as { code?: string }).code !== '23505') {
          logger.error('[cod] rivendicazione del tentativo fallita', {
            chiave: chiaveTentativo, message: errRivendica.message,
          });
          return nonRiescoARegistrare();
        }

        // Chiave gia' presa: o e' lo stesso invio ripetuto, o e' il gemello
        // partito un istante fa. In entrambi i casi qui NON si creano ordini.
        const { data: gia } = await admin
          .from('cod_checkout_attempts')
          .select('order_ids, created_at')
          .eq('chiave', chiaveTentativo)
          .eq('user_id', user.id)
          .maybeSingle();
        const ordiniGia = (gia?.order_ids as Array<{ id: string; sellerId: string; totalCents: number }> | null) ?? null;
        if (ordiniGia && ordiniGia.length > 0) {
          // 5/11/2026 — Prima di dire «fatto» si guarda se quegli ordini sono ancora vivi.
          const { data: statiGia, error: errStatiGia } = await admin
            .from('orders')
            .select(`id, delivery_status, ${COLONNE_DELLA_CONSEGNA}`)
            .eq('user_id', user.id)
            .in('id', ordiniGia.map((o) => o.id));
          if (!errStatiGia && tuttiAnnullati(statiGia as Array<{ delivery_status?: unknown }> | null)) {
            logger.info('[cod] tentativo ripetuto ma gli ordini di prima sono annullati: libero la chiave', { chiave: chiaveTentativo });
            return ordineDiPrimaAnnullato();
          }
          // R19-006 — Stesso carrello, ma un'altra fascia o un altro indirizzo: non è lo stesso invio.
          const cambiataGia = errStatiGia ? null : consegnaCambiata(statiGia as ConsegnaScritta[] | null, consegnaChiesta, new Date());
          if (cambiataGia) {
            logger.info('[cod] tentativo ripetuto con un’altra consegna: non dico «fatto» con l’ordine di prima', { chiave: chiaveTentativo });
            return giaOrdinatoConUnAltraConsegna(cambiataGia, ordiniGia.map((o) => o.id));
          }
          logger.info('[cod] tentativo ripetuto: restituisco gli ordini gia creati', { chiave: chiaveTentativo });
          return NextResponse.json(
            { orderIds: ordiniGia.map((o) => o.id), ordini: ordiniGia, ripetuto: true },
            { status: 200 },
          );
        }

        /**
         * Rivendicata ma senza ordini. Due casi diversi, e vanno distinti o la
         * cura diventa peggiore del male.
         *
         * Se la riga e' di POCHI SECONDI fa, il gemello sta ancora lavorando:
         * si dice «sto arrivando», e il doppione non nasce.
         *
         * Se invece e' VECCHIA, quell'invio e' morto per strada — la rotta e'
         * caduta, il server e' stato riavviato — e la chiave e' rimasta a
         * occupare il posto. Senza questa via d'uscita il cliente resterebbe
         * bloccato per sempre su quel carrello: ogni nuovo tentativo
         * riproverebbe la stessa chiave e prenderebbe lo stesso 409. La riga
         * abbandonata si toglie e si riprova.
         */
        const nataDa = gia?.created_at ? Date.now() - new Date(gia.created_at as string).getTime() : 0;
        const decisione = decisioneSuChiaveOccupata({ ordiniGia: null, natoDaMs: nataDa });
        if (decisione === 'chiave-abbandonata') {
          /**
           * 28/10/2026 — PRIMA DI RICREARE, SI GUARDA SE GLI ORDINI CI SONO GIA'.
           *
           * «Senza ordini» qui voleva dire «la riga della chiave non li elenca».
           * Ma quella riga si riempie in fondo alla rotta, DOPO che gli ordini
           * sono nati: se quella scrittura non passa (o la rotta cade fra le due
           * cose), la riga resta vuota e gli ordini esistono lo stesso. Il cliente
           * che dopo un minuto ritocca «Ordina» — la risposta persa sulla rete del
           * telefono — si vedeva cancellare la chiave e creare un SECONDO ordine:
           * merce scalata due volte, credito tolto due volte.
           *
           * Gli ordini veri sono la prova che conta. Se da quando la chiave e'
           * nata questa persona ha ordini in contanti, non si ricrea niente: ci
           * si ferma, lo si dice con la cifra, e la persona trova l'ordine fra i
           * suoi. Se la lettura stessa non riesce, ci si ferma lo stesso.
           *
           * 29/10/2026 — Ma «ordini di questa persona dopo l'ora della chiave»
           * prendeva anche quelli di un'altra scheda o di un altro telefono, e
           * quelli gia' annullati: la cassa diceva «fatto», svuotava il carrello
           * e l'ordine di adesso non nasceva. Si cercano solo gli ordini di
           * QUESTA chiave: il loro identificativo nasce dalla chiave
           * (`idOrdiniDelTentativo`). Nessuno → la chiave si libera e l'ordine
           * nasce, come prima del 28/10. Tutti i negozi del carrello → e' lo
           * stesso invio, si restituiscono. Una parte → ci si ferma.
           */
          const idDellaChiave = await idOrdiniDelTentativo(chiaveTentativo, user.id, NEGOZI_PER_CARRELLO);
          const { data: ordiniDopo, error: errOrdiniDopo } = await admin
            .from('orders')
            .select(`id, seller_id, total_price, delivery_status, ${COLONNE_DELLA_CONSEGNA}`)
            .eq('user_id', user.id)
            .in('id', idDellaChiave);
          if (errOrdiniDopo) {
            logger.error('[cod] chiave abbandonata: non riesco a vedere se gli ordini sono gia nati', {
              chiave: chiaveTentativo, message: errOrdiniDopo.message,
            });
            return nonVedoSeLOrdineCe();
          }
          if (tuttiAnnullati(ordiniDopo as Array<{ delivery_status?: unknown }> | null)) {
            // Revisione: un ordine annullato SENZA articoli è un invio morto fra la riserva della merce
            // e gli articoli: l'annullo non ha rimesso niente a scaffale. Si avvisano gli amministratori.
            const annullati = (ordiniDopo ?? []) as Array<{ id: string }>;
            const { data: conArticoliA } = await admin
              .from('order_items')
              .select('order_id')
              .in('order_id', annullati.map((o) => o.id));
            const conArt = new Set(((conArticoliA as Array<{ order_id: string }> | null) ?? []).map((a) => a.order_id));
            const senzaArticoli = annullati.filter((o) => !conArt.has(o.id));
            if (conArticoliA && senzaArticoli.length > 0) {
              await allarmeAgliAmministratori(
                'Ordine in contanti annullato senza articoli: la merce può essere rimasta scalata',
                `Gli ordini ${senzaArticoli.map((o) => o.id.slice(0, 8)).join(', ')} sono annullati ma non hanno articoli: la merce riservata per loro può non essere tornata a scaffale. Controlla le scorte.`,
              );
            }
            logger.info('[cod] chiave abbandonata con gli ordini gia annullati: libero la chiave', { chiave: chiaveTentativo });
            return ordineDiPrimaAnnullato();
          }
          if (ordiniDopo && ordiniDopo.length > 0) {
            /**
             * 28/10/2026 — SI RISPONDE «FATTO», NON «ERRORE».
             *
             * Qui c'era un 409 «gia' arrivato». Ma il browser, su ogni errore
             * che non dice `inCorso`, butta la chiave e lascia il carrello
             * pieno (app/checkout/page.tsx, `laChiaveVaButtata`): il tocco dopo
             * partiva con una chiave nuova e creava il SECONDO ordine — proprio
             * quello che il messaggio prometteva di evitare. Gli ordini esistono:
             * si restituiscono come un invio ripetuto, il browser svuota il
             * carrello e apre l'ordine. E la riga della chiave si riscrive con
             * loro, cosi' il prossimo invio li ritrova al primo colpo.
             */
            const ordiniTrovati = ordiniDopo.map((o) => ({
              id: o.id as string,
              sellerId: o.seller_id as string,
              totalCents: Math.round(Number(o.total_price ?? 0) * 100),
            }));
            const negoziDelCarrello = new Set(body.groups.map((g) => g.sellerId));
            const negoziTrovati = new Set(ordiniTrovati.map((o) => o.sellerId));
            // 5/11/2026 — «Una parte» solo se manca davvero un negozio del carrello. Se il cliente
            // ha tolto un negozio dopo un ordine arrivato per intero, gli ordini della chiave sono
            // tutti lì (anche quello del negozio tolto): è lo stesso invio, si restituiscono.
            const tuttiINegozi = [...negoziDelCarrello].every((s) => negoziTrovati.has(s));
            if (!tuttiINegozi) {
              logger.error('[cod] chiave abbandonata con l\'ordine nato solo in parte: fermo, serve una correzione a mano', {
                chiave: chiaveTentativo,
                userId: user.id,
                ordini: ordiniTrovati.map((o) => o.id),
                negoziDelCarrello: [...negoziDelCarrello],
                totaleCents: ordiniTrovati.reduce((s, o) => s + o.totalCents, 0),
              });
              await allarmeAgliAmministratori(
                'Ordine in contanti nato solo in parte',
                `Un cliente ha un carrello arrivato solo a una parte dei negozi (ordini ${ordiniTrovati.map((o) => o.id.slice(0, 8)).join(', ')}, ` +
                  `${formatPriceFromCents(ordiniTrovati.reduce((s, o) => s + o.totalCents, 0))}). Gli abbiamo detto «ti aiutiamo noi»: va sistemato a mano.`,
              );
              return ordineArrivatoInParte();
            }
            /**
             * 31/10/2026 — UN ORDINE SENZA ARTICOLI NON E' «FATTO».
             *
             * La riga dell'ordine nasce prima dei suoi articoli. Se l'invio di
             * allora e' morto fra le due cose — la funzione caduta, la rete giu'
             * dopo il salvataggio — qui si trovava l'ordine, si rispondeva
             * «fatto» e al negozio non arrivava niente: zero articoli, nessun
             * avviso. Un ordine della chiave senza articoli e' rimasto a meta':
             * ricrearlo darebbe il doppione (lo stesso identificativo), dirlo
             * fatto lo perde. Ci si ferma con la cifra, come per l'ordine nato
             * in parte, e la chiave resta.
             */
            const { data: articoliTrovati, error: errArticoli } = await admin
              .from('order_items')
              .select('order_id')
              .in('order_id', ordiniTrovati.map((o) => o.id));
            if (errArticoli) {
              logger.error('[cod] chiave abbandonata: non riesco a vedere gli articoli degli ordini', {
                chiave: chiaveTentativo, message: errArticoli.message,
              });
              return nonVedoSeLOrdineCe();
            }
            const conArticoli = new Set(
              ((articoliTrovati as Array<{ order_id: string }> | null) ?? []).map((a) => a.order_id),
            );
            const aMeta = ordiniTrovati.filter((o) => !conArticoli.has(o.id));
            if (aMeta.length > 0) {
              logger.error('[cod] chiave abbandonata con un ordine senza articoli: fermo, serve una correzione a mano', {
                chiave: chiaveTentativo,
                userId: user.id,
                ordini: aMeta.map((o) => o.id),
                totaleCents: aMeta.reduce((s, o) => s + o.totalCents, 0),
              });
              await allarmeAgliAmministratori(
                'Ordine in contanti fermo a metà',
                `Ordine senza articoli (${aMeta.map((o) => o.id.slice(0, 8)).join(', ')}, ${formatPriceFromCents(aMeta.reduce((s, o) => s + o.totalCents, 0))}): ` +
                  'il negozio non l’ha ricevuto e il cliente aspetta il nostro aiuto. Va sistemato a mano.',
              );
              return ordineRimastoAMeta();
            }
            logger.error('[cod] chiave abbandonata ma con ordini gia nati: NON ricreo, li restituisco', {
              chiave: chiaveTentativo,
              userId: user.id,
              ordini: ordiniTrovati.map((o) => o.id),
              totaleCents: ordiniTrovati.reduce((s, o) => s + o.totalCents, 0),
            });
            const { error: errRiscrivi } = await admin
              .from('cod_checkout_attempts')
              .update({ order_ids: ordiniTrovati })
              .eq('chiave', chiaveTentativo)
              .eq('user_id', user.id);
            if (errRiscrivi) {
              logger.warn('[cod] riga del tentativo non riscritta: il prossimo invio rilegge gli ordini', {
                chiave: chiaveTentativo, message: errRiscrivi.message,
              });
            }
            // R19-006 — Gli ordini della chiave ci sono, ma con un'altra fascia o un altro indirizzo:
            // la riga del tentativo li ricorda lo stesso (il prossimo tocco li ritrova), ma non si dice «fatto».
            const cambiataDopo = consegnaCambiata(ordiniDopo as ConsegnaScritta[], consegnaChiesta, new Date());
            if (cambiataDopo) return giaOrdinatoConUnAltraConsegna(cambiataDopo, ordiniTrovati.map((o) => o.id));
            return NextResponse.json(
              { orderIds: ordiniTrovati.map((o) => o.id), ordini: ordiniTrovati, ripetuto: true },
              { status: 200 },
            );
          }
          logger.warn('[cod] tentativo abbandonato: libero la chiave e riprovo', {
            chiave: chiaveTentativo, secondi: Math.round(nataDa / 1000),
          });
          await admin.from('cod_checkout_attempts').delete().eq('chiave', chiaveTentativo).eq('user_id', user.id);
          const { error: errRiprova } = await admin
            .from('cod_checkout_attempts')
            .insert({ chiave: chiaveTentativo, user_id: user.id, order_ids: [] });
          if (errRiprova) {
            return ordineGiaInCorso();
          }
        } else {
          logger.warn('[cod] invio gemello ancora in corso sulla stessa chiave', { chiave: chiaveTentativo });
          return ordineGiaInCorso();
        }
      }
    }

    // Gli ordini nati da questo invio. Sta qui in cima, e non piu' avanti,
    // perche' `esciERilascia` deve poter dire «non e' nato niente».
    const createdOrderIds: string[] = [];

    /**
     * 27/8/2026 (R133) — LA CHIAVE SI LIBERA SE L'ORDINE NON NASCE.
     *
     * La chiave si rivendica come prima cosa, ed e' giusto: e' quello che ferma
     * il doppio clic vero. Ma nessuna delle uscite di errore la restituiva, e il
     * browser la butta solo quando l'ordine riesce. Bastava un «negozio chiuso»
     * o un «articolo esaurito» — errori normalissimi, di cui la persona non ha
     * colpa — e il tentativo successivo si sentiva rispondere «Ordine già in
     * corso, attendi qualche secondo»: una frase falsa, davanti a chi sta
     * comprando, che nessuna attesa sbloccava prima di un minuto pieno.
     *
     * Ogni uscita che non lascia in piedi nemmeno un ordine passa di qui.
     */
    const esciERilascia = async (risposta: NextResponse): Promise<NextResponse> => {
      if (chiaveTentativo && createdOrderIds.length === 0) {
        const { error: errLibera } = await admin
          .from('cod_checkout_attempts')
          .delete()
          .eq('chiave', chiaveTentativo)
          .eq('user_id', user.id);
        if (errLibera) {
          logger.warn('[cod] chiave del tentativo non liberata dopo un errore', {
            chiave: chiaveTentativo, message: errLibera.message,
          });
          return risposta;
        }
        return conLaChiaveLiberata(risposta);
      }
      return risposta;
    };

    /**
     * 27/8/2026 (R085) — QUATTRO VIAGGI IN FILA DOVE NE BASTA UNO SOLO.
     *
     * Prodotti, sconti attivi, varianti e negozi si leggevano uno dopo l'altro.
     * Ma gli identificativi delle ultime tre arrivano dal corpo della
     * richiesta, non dal risultato della prima: non c'era niente da aspettare.
     * Due-tre giri di rete regalati mentre la persona guarda la rotellina.
     *
     * Partono insieme. L'ORDINE DEI CONTROLLI sotto resta identico.
     */
    const allProductIds = body.groups.flatMap((g) => g.items.map((i) => i.productId));
    const uniqueProductIds = [...new Set(allProductIds)];
    const allVariantIds = body.groups.flatMap((g) =>
      g.items.map((i) => i.variantId).filter(Boolean) as string[],
    );
    const sellerIds = Array.from(new Set(body.groups.map((g) => g.sellerId)));

    /**
     * 3/9/2026 — CHI PASSA AI CONTANTI NON DEVE TROVARE ESAURITA LA PROPRIA
     * MERCE.
     *
     * Chi ha premuto «Paga con carta», è tornato indietro e adesso sceglie i
     * contanti trova zero pezzi: quell'unico pezzo lo ha impegnato lui un minuto
     * fa, e la riserva vive due ore. Si libera qui, PRIMA di leggere le
     * disponibilità — dopo sarebbe inutile, il numero letto sarebbe già quello
     * vecchio. Si toccano solo i tentativi che impegnano i prodotti di questo
     * carrello.
     *
     * Insieme alla merce si chiude anche la scheda di pagamento con la carta
     * rimasta aperta in un'altra linguetta: le due cose le fa la stessa
     * funzione, perché una senza l'altra vuol dire farsi pagare e poi
     * rimborsare chi ha scelto i contanti.
     */
    const riserveLiberate = await liberaRiserveAbbandonate(admin, {
      buyerId: user.id,
      soloConProdotti: uniqueProductIds,
    });

    /**
     * 21/11/2026 (R01-006) — CARTA RIFIUTATA, POI «PAGO ALLA CONSEGNA»: IL BENVENUTO VALE SUBITO.
     *
     * La pulizia qui sopra chiude la cassa con la carta e restituisce il codice
     * (`release_coupon(p_code)`), ma la rivendicazione di quella cassa (`coupon_redemptions`,
     * migrazione 361) restava aperta: per due minuti la rivendicazione qui sotto rispondeva «Coupon
     * non disponibile». Come nella rotta della carta, ogni cassa con la carta ha scritto nella sua riga
     * di intento (`delivery.rivendicazione`) quale rivendicazione è sua: si chiudono solo quelle delle
     * casse appena liberate, mai il lucchetto di un'altra scheda. Se la lettura non riesce, la riga
     * resta aperta come prima e il lucchetto si spegne da solo in due minuti.
     *
     * 28/11/2026 (R08-007, onda 2) — Solo dove il codice è tornato davvero: se `release_coupon` è
     * caduto (`codiceNonTornato`) l'uso resta contato, e la rivendicazione resta aperta come fanno
     * l'avviso di Stripe (lib/stripe/webhook/carrello-scaduto.ts) e la cassa con la carta.
     */
    const rivendicazioniDaChiudere = riserveLiberate.liberati.filter(
      (id) => !(riserveLiberate.codiceNonTornato ?? []).includes(id),
    );
    if (rivendicazioniDaChiudere.length > 0) {
      try {
        const { data: liberate } = await admin
          .from('pending_checkouts')
          .select('id, delivery')
          .in('id', rivendicazioniDaChiudere);
        const sue = ((liberate ?? []) as Array<{ delivery?: { rivendicazione?: unknown } | null }>)
          .map((p) => p.delivery?.rivendicazione)
          .filter((r): r is string => typeof r === 'string' && r !== '');
        if (sue.length > 0) {
          const { error: errChiusa } = await admin
            .from('coupon_redemptions')
            .update({ released_at: new Date().toISOString() })
            .in('id', sue)
            .is('released_at', null);
          if (errChiusa) logger.warn('[cod] rivendicazione della cassa con la carta liberata non chiusa', { message: errChiusa.message });
        }
      } catch (e) {
        logger.warn('[cod] rivendicazione della cassa con la carta liberata non chiusa', { message: e instanceof Error ? e.message : String(e) });
      }
    }

    /**
     * 8/9/2026 — SE LA PAGINA CON LA CARTA È RIMASTA VIVA, L'ORDINE IN CONTANTI
     * NON NASCE.
     *
     * Chiudere la scheda di Stripe è un'azione, e un'azione può fallire: rete,
     * chiamata rifiutata, oppure la pagina è appena stata PAGATA e non si può
     * più chiudere. Finché quel fallimento restava un avviso nel registro,
     * l'ordine in contanti nasceva lo stesso e la persona si ritrovava con due
     * porte aperte sullo stesso acquisto: paga alla consegna E può ancora
     * pagare con la carta.
     *
     * La regola sta in una funzione a parte, che una prova può eseguire:
     * `lib/ordini/ordine-in-contanti-puo-nascere.ts`. Rifiutare qui non perde
     * l'ordine — la riserva vecchia è ancora in piedi, quindi il secondo
     * tentativo riprova da capo — mentre un addebito seguito da un rimborso che
     * si vede dopo giorni è una telefonata all'assistenza.
     */
    const cancelloContanti = ordineInContantiPuoNascere(riserveLiberate);
    if (!cancelloContanti.puoNascere) {
      // 5/11/2026 — Il guasto (tentativi o ordini non letti) è un 503 col suo motivo, non «chiudi la
      // pagina della carta»: chi legge il registro insegue il guasto vero.
      if (cancelloContanti.nonGuardato) {
        logger.error('[cod] ordine in contanti fermato: tentativi con la carta non letti', { userId: user.id });
        return esciERilascia(ApiErrors.unavailable(cancelloContanti.motivo));
      }
      logger.error('[cod] ordine in contanti rifiutato: pagamento con la carta ancora pagabile', {
        userId: user.id,
        sessioni: cancelloContanti.sessioni.length,
      });
      return esciERilascia(ApiErrors.conflict(cancelloContanti.motivo));
    }

    type RigaVariante = { id: string; product_id: string; label: string; stock: number };

    const [prodottiLetti, discountMap, variantiLette, venditoriLetti] = await Promise.all([
      // 27/11/2026 — Col `tipo` (999g) la cassa rifiuta un servizio. Prima della 999g la colonna
      // non c'è: si rilegge senza, e ogni riga vale «prodotto» (lib/products/servizio.ts).
      conColonneDelServizio(
        () => supa.from('products').select('id, name, price, seller_id, stock, status, has_variants, tipo').in('id', uniqueProductIds),
        () => supa.from('products').select('id, name, price, seller_id, stock, status, has_variants').in('id', uniqueProductIds),
      ),
      // Sconti promo attivi (per prodotto): il cliente paga il prezzo scontato che
      // vede, non il prezzo pieno. Stessa fonte del badge "In promo -X%".
      fetchActiveDiscounts(supa, allProductIds),
      // Le varianti richieste (stock/label/owner) per validarle.
      allVariantIds.length > 0
        ? supa.from('product_variants').select('id, product_id, label, stock').in('id', allVariantIds)
        : Promise.resolve({ data: [] as RigaVariante[], error: null }),
      // #16 — Si legge dalla VETRINA PUBBLICA, non dalla tabella dei profili.
      //
      // Da quando la 110 ha tolto la regola «chiunque puo' vedere i negozi
      // approvati», questa lettura fatta con la sessione del cliente tornava
      // VUOTA — senza errore, semplicemente zero righe. Due conseguenze silenziose:
      // il controllo «il negozio e' chiuso adesso» non scattava mai (si poteva
      // ordinare alle tre di notte, e il fattorino andava a vuoto), e le coordinate
      // del negozio mancavano, quindi la consegna veniva prezzata sempre a tariffa
      // fissa invece che sulla distanza. `seller_public_profiles` espone
      // esattamente queste colonne, ed e' leggibile da chi ha un account.
      supa
        .from('seller_public_profiles')
        .select('id, store_name, store_lat, store_lng, store_hours')
        .in('id', sellerIds),
    ]);

    const { data: products, error: prodErr } = prodottiLetti;
    // 5/11/2026 — Uno sconto non letto non e' «nessuno sconto»: niente prezzo pieno a sorpresa.
    if ((discountMap as MappaSconti).scontiNonLetti === true) {
      return esciERilascia(ApiErrors.unavailable('Non riusciamo a leggere le promozioni in questo momento. Riprova fra poco.'));
    }

    if (prodErr || !products || products.length === 0) {
      return esciERilascia(ApiErrors.notFound('Prodotti non trovati.'));
    }
    if (products.length !== uniqueProductIds.length) {
      return esciERilascia(ApiErrors.invalidRequest('Alcuni prodotti del carrello non sono più disponibili.'));
    }

    const variantMap = new Map<string, RigaVariante>();
    for (const v of (variantiLette.data ?? []) as RigaVariante[]) {
      variantMap.set(v.id as string, {
        id: v.id as string,
        product_id: v.product_id as string,
        label: (v.label as string) ?? '',
        stock: (v.stock as number) ?? 0,
      });
    }

    /**
     * 28/10/2026 — UNA LETTURA DEI NEGOZI CORTA FERMA L'ORDINE, NON LO LASCIA PASSARE.
     *
     * Qui si prendeva `venditoriLetti.data` e basta: l'errore si buttava, e
     * nessuno contava quanti negozi erano tornati. Con la lista vuota o
     * parziale «negozio chiuso» e «fuori zona» non avevano nessuno da
     * controllare, e il prezzo della consegna perdeva le coordinate del
     * negozio. La migrazione 110 lo aveva gia' fatto succedere una volta (zero
     * righe, nessun errore): allora si e' cambiata tabella, ma la porta e'
     * rimasta aperta per il prossimo motivo — un negozio uscito dalla vetrina
     * fra il carrello e la cassa, un permesso cambiato, la rete.
     *
     * Ogni negozio del carrello deve tornare. Se non torna, l'ordine si ferma
     * e resta scritto forte (scelta di Nicola del 26/10: coi soldi il sito si
     * ferma e avvisa, non indovina).
     */
    if (venditoriLetti.error || !venditoriLetti.data) {
      logger.error('[cod] lettura dei negozi fallita: ordine fermato', {
        userId: user.id,
        negozi: sellerIds.length,
        message: venditoriLetti.error?.message ?? 'nessun dato',
      });
      return esciERilascia(ApiErrors.unavailable('Non riusciamo a controllare il negozio in questo momento. Riprova fra poco.'));
    }
    const sellers = [...venditoriLetti.data];
    const negoziLetti = new Set(sellers.map((s) => s.id));
    const negoziMancanti = sellerIds.filter((id) => !negoziLetti.has(id));
    if (negoziMancanti.length > 0) {
      // La vetrina non restituisce un negozio approvato senza insegna: e' un
      // caso vero, e non deve perdere le vendite. I dati per i controlli si
      // prendono allora dal profilo, col client di servizio (le regole per riga
      // non lo svuotano). Chi non e' un negozio approvato non passa.
      const { data: profiliMancanti, error: errProfili } = await admin
        .from('profiles')
        .select('id, store_name, store_lat, store_lng, store_hours, role, is_approved')
        .in('id', negoziMancanti);
      const recuperati = (profiliMancanti ?? []).filter((p) => p.role === 'seller' && p.is_approved === true);
      if (errProfili || recuperati.length !== negoziMancanti.length) {
        logger.error('[cod] negozi del carrello non trovati: ordine fermato', {
          userId: user.id,
          negoziMancanti,
          trovatiNelProfilo: recuperati.length,
          message: errProfili?.message,
        });
        return esciERilascia(
          errProfili
            ? ApiErrors.unavailable('Non riusciamo a controllare il negozio in questo momento. Riprova fra poco.')
            : ApiErrors.conflict('Un negozio del carrello non accetta ordini in questo momento. Toglilo dal carrello e riprova.'),
        );
      }
      for (const p of recuperati) {
        sellers.push({
          id: p.id,
          store_name: p.store_name,
          store_lat: p.store_lat,
          store_lng: p.store_lng,
          store_hours: p.store_hours,
        });
      }
    }
    const sellerCoordMap = new Map<string, { lat: number | null; lng: number | null }>();
    for (const s of sellers) {
      sellerCoordMap.set(s.id, { lat: s.store_lat ?? null, lng: s.store_lng ?? null });
    }

    // --- 2b. Orari negozio: niente consegna a domicilio verso un negozio CHIUSO
    // adesso (il rider andrebbe a vuoto — lo scenario "ordine alle 3 di notte").
    // Solo se il venditore ha orari configurati (NULL-safe). Il ritiro in negozio
    // è esente: il cliente passa durante gli orari di apertura.
    //
    // 3/9/2026 — SI GUARDA LA FASCIA SCELTA, NON SOLO L'OROLOGIO. Dalle 20:00 la
    // cassa propone «Domani»: rifiutare quell'ordine perché il negozio è chiuso
    // adesso vuol dire perdere tutti gli ordini della sera per il giorno dopo.
    const consegnaVeloce = eConsegnaVeloce({ fascia: body.deliverySlot, ritiroInNegozio: body.pickupInStore });
    if (body.pickupInStore) {
      // R12-009 — Il ritiro non ha fascia, ma un negozio in ferie (settimana tutta chiusa) non si ritira.
      const noRitiro = motivoRitiroRifiutato((sellers ?? []).map((s) => ({ nome: s.store_name, orari: s.store_hours })));
      if (noRitiro) return esciERilascia(ApiErrors.conflict(noRitiro));
    } else {
      // 30/10/2026 (ondata 21) — Una fascia di oggi si sceglie fino a 60 minuti prima della fine
      // (scelta di Nicola). Alle 17:50 «In giornata · 15:00–18:00» vuol dire «arriva fra dieci
      // minuti»: il negozio la riceverebbe già in ritardo. La stessa regola della cassa.
      // 30/10/2026 (ondata 22) — Prima i 60 minuti, poi la regola del ritiro negozio per negozio:
      // la regola unica di lib/quando-arriva.ts, la stessa della cassa e della rotta della carta.
      const rifiutata = motivoFasciaRifiutata(
        body.deliverySlot,
        (sellers ?? []).map((s) => ({ nome: s.store_name, orari: s.store_hours })),
      );
      if (rifiutata) return esciERilascia(ApiErrors.conflict(rifiutata));
      // 28/11/2026 (R07-009) — Al massimo `ORDINI_PER_FASCIA` giri per fascia anche coi contanti: la
      // regola stava solo nella rotta della carta, spenta al lancio, e qui la fascia si riempiva senza
      // limite. La stessa regola (lib/ordini/giri-della-fascia.ts); due invii insieme li ferma il
      // database (migrazione 999s, `eLaFasciaPienaDelDatabase`).
      const piena = await rifiutoPerFasciaPiena(
        admin,
        { fascia: body.deliverySlot, ritiroInNegozio: body.pickupInStore },
        { cliente: user.id, indirizzo: body.delivery.address, cap: body.delivery.zip },
        'cod',
      );
      if (piena) return esciERilascia(ApiErrors.conflict(piena));
    }

    // 29/10/2026 — LA VELOCE SI VENDE SOLO SE SI PUÒ MANTENERE: 8-21, negozi aperti adesso (e
    // ancora per un quarto d'ora), almeno un fattorino approvato, con l'interruttore acceso e libero (non ha
    // già in mano tutte le veloci che può portare). La stessa decisione della cassa (`veloceSiPuo`).
    // 24/11/2026 (R03-012) — Due invii insieme leggono lo stesso fattorino libero: l'ultima parola è
    // del database all'inserimento (migrazione 840, `eLaVeloceSenzaFattorinoLibero`).
    if (consegnaVeloce) {
      const veloce = veloceSiPuo({
        adesso: romeNow(),
        negozi: (sellers ?? []).map((s) => ({ nome: s.store_name ?? 'Il negozio', orari: s.store_hours })),
        fattoriniOnline: await contaFattoriniOnline(admin),
      });
      if (!veloce.possibile) return esciERilascia(ApiErrors.conflict(veloce.perche));
    }

    // --- 3. Valida ogni gruppo + calcola subtotale per gruppo dal DB.
    const subtotalPerGroupCents: number[] = [];
    type CodItem = { productId: string; quantity: number; unitCents: number; variantId: string | null; variantLabel: string | null };
    const itemsPerGroupCents: Array<Array<CodItem>> = [];

    for (const g of body.groups) {
      let groupSubtotalCents = 0;
      const items: Array<CodItem> = [];
      for (const it of g.items) {
        /**
         * 6/9/2026 — LA REGOLA «QUESTO CARRELLO SI PUO' VENDERE?» STA IN UN
         * POSTO SOLO, CONDIVISO CON LA ROTTA DELLA CARTA.
         *
         * Qui c'erano trenta righe — prodotto esistente, del negozio giusto,
         * disponibile, variante valida e sua, scorte, prezzo scontato — copiate
         * parola per parola dentro app/api/stripe/checkout/route.ts. Due copie
         * della stessa regola sono due regole: la prossima da aggiungere
         * (prodotto sospeso, tetto per cliente, categoria non consegnabile)
         * sarebbe finita in una sola, e la stessa cosa si sarebbe potuta
         * comprare in contanti ma non con la carta.
         *
         * I messaggi e i codici di risposta sono rimasti identici.
         */
        const esito = validaRigaDelCarrello({
          riga: it,
          sellerId: g.sellerId,
          prodotti: products,
          varianti: variantMap,
          sconti: discountMap,
        });
        if (!esito.ok) return esciERilascia(rispostaPerCarrelloNonVendibile(esito.scarto));
        items.push(esito.riga);
        groupSubtotalCents += esito.riga.unitCents * esito.riga.quantity;
      }
      subtotalPerGroupCents.push(groupSubtotalCents);
      itemsPerGroupCents.push(items);
    }

    const grandSubtotalCents = subtotalPerGroupCents.reduce((s, x) => s + x, 0);
    if (grandSubtotalCents <= 0) return esciERilascia(ApiErrors.invalidRequest('Importo non valido.'));

    /**
     * 12/11/2026 (R03-011) — IL PREZZO CAMBIATO MENTRE IL CLIENTE ERA IN CASSA NON PASSA IN SILENZIO.
     *
     * Il browser mandava solo prodotti e quantità; qui si ricalcola coi prezzi e le promozioni
     * di adesso. L'avviso «prezzo cambiato» della cassa scatta solo all'apertura della pagina:
     * se la promozione scadeva mentre il cliente scriveva l'indirizzo, in cassa leggeva 14 €,
     * l'ordine nasceva a 20 € e alla porta gli chiedevano 20 €. Adesso, se il sottototale di un
     * negozio non è quello che la cassa ha mostrato, l'ordine non nasce: 409 con le cifre nuove,
     * e la cassa rilegge i prezzi e li mostra. Si confrontano i prodotti, non la consegna: la
     * consegna dipende da coordinate che il browser può non avere.
     */
    const visti = body.subtotaliVistiCents;
    if (visti && visti.length === subtotalPerGroupCents.length && visti.some((v, i) => v !== subtotalPerGroupCents[i])) {
      return esciERilascia(apiError(
        409,
        'I prezzi sono cambiati mentre eri in cassa: controlla il nuovo totale e conferma di nuovo.',
        'PREZZI_CAMBIATI',
        { visti, adesso: subtotalPerGroupCents },
      ));
    }

    // Coordinate della consegna prese dal database, non dal browser: il prezzo
    // della consegna dipende dalla distanza, e finora quel numero lo scriveva il
    // client. Se l'indirizzo non è fra quelli salvati dalla persona, si resta
    // senza coordinate (la spedizione oggi vale zero comunque).
    //
    // 28/11/2026 (onda 3, R19-004) — Le coordinate salvate valgono finché dicono «dentro la zona»:
    // quelle scritte dalla ricerca di prima del 26/11 possono dire «fuori» per chi abita in centro, e
    // allora decide la ricerca di oggi (lib/ordini/coordinate-della-consegna.ts), che corregge anche
    // la rubrica. Le due letture di sotto (rubrica, poi ricerca) stanno ora lì dentro.
    const { salvate: coordConsegna, perLaMappa: coordPerLaMappa } = await coordinateDellaConsegna(
      admin,
      user.id,
      { address: body.delivery.address, city: body.delivery.city, zip: body.delivery.zip },
      sellers ?? [],
      body.pickupInStore,
    );

    /**
     * 22/8/2026 — L'ORDINE NASCEVA SENZA DESTINAZIONE.
     *
     * Se l'indirizzo non e' fra quelli salvati dalla persona — cioe' la prima
     * volta che qualcuno ordina, che e' il caso piu' importante — qui non
     * c'erano coordinate, e l'ordine finiva nel database con
     * `delivery_lat/lng` a vuoto. Effetto: la mappa della consegna senza
     * destinazione, nessuna stima di quanto manca, e il fattorino che va a
     * naso su un indirizzo che il sistema conosce solo come testo.
     *
     * Il browser le calcolava e le mandava, ma il server le buttava — ed era
     * giusto: il prezzo dipende dalla distanza, e un numero che arriva dal
     * browser si puo' cambiare. Adesso se le calcola lui.
     *
     * ATTENZIONE, e' il punto: queste coordinate NON entrano nel prezzo. La
     * spedizione resta calcolata come oggi, sulle coordinate degli indirizzi
     * salvati (o senza coordinate). Servono a far vedere dove va la spesa.
     * (Calcolate qui sopra, in `coordinateDellaConsegna`: la rubrica, se no la ricerca.)
     */
    /**
     * 6/9/2026 — FIN DOVE ARRIVIAMO, DETTO PRIMA CHE L'ORDINE NASCA.
     *
     * Non esisteva nessun controllo della zona di consegna, in nessun punto del
     * progetto: una consegna a Milano passava, e sopra i 30 euro passava pure
     * gratis (la soglia della spedizione gratuita azzerava il prezzo prima di
     * guardare la distanza). La persona compilava tutto, riceveva la conferma,
     * e poi qualcuno doveva telefonarle e annullare: un rimborso, una
     * recensione arrabbiata e un negoziante che aveva gia' preparato la merce.
     *
     * Il controllo sta QUI, prima della rivendicazione del codice sconto: se
     * fosse dopo, un rifiuto per zona lascerebbe il buono bruciato senza che
     * nessuno abbia comprato niente.
     *
     * Se le coordinate non ci sono — negozio senza posizione, indirizzo che il
     * geocodificatore non riconosce — non si blocca: `fuoriZonaDiConsegna`
     * risponde «no» e l'ordine passa come prima.
     */
    // 17/11/2026 (R31-018) — Chi non si può misurare passa ancora, ma non più senza segno: si annota
    // qui e, a ordini nati, gli amministratori ricevono la campanella per guardare la distanza a mano.
    const nonMisurati = new Map<string, string>();
    if (!body.pickupInStore) {
      for (const s of sellers ?? []) {
        const fuori = fuoriZonaDiConsegna({
          storeLat: s.store_lat ?? null,
          storeLng: s.store_lng ?? null,
          deliveryLat: coordPerLaMappa?.lat ?? null,
          deliveryLng: coordPerLaMappa?.lng ?? null,
        });
        if (fuori) {
          logger.info('[cod] consegna fuori zona: ordine non creato', { sellerId: s.id });
          return esciERilascia(ApiErrors.invalidRequest(motivoFuoriZona(s.store_name)));
        }
        if (!s.store_lat || !s.store_lng) nonMisurati.set(s.id, 'il negozio non ha la posizione sulla mappa');
        else if (!coordPerLaMappa?.lat || !coordPerLaMappa?.lng) nonMisurati.set(s.id, 'l’indirizzo non si trova sulla mappa');
      }
    }

    // --- 4. Coupon / spedizione / ritiro: ricalcolati server-side.
    let couponDiscountCents = 0;
    let couponFreeShipping = false;
    let validatedCouponCode: string | null = null;
    let rivendicazioneDelTentativo: string | null = null;
    if (body.couponCode && body.couponCode.trim()) {
      // 31/10/2026 — I codici sconto in cassa sono spenti (CODICI_SCONTO_IN_CASSA):
      // un codice di MyCity oggi lo pagherebbe il negozio al 90%. Si rifiuta qui,
      // come un codice non valido, e la merce riservata si libera.
      if (!CODICI_SCONTO_IN_CASSA) {
        return esciERilascia(ApiErrors.invalidRequest('I codici sconto non sono attivi: togli il codice e riprova.'));
      }
      // 5/11/2026 — Dalla stessa porta della carta (lib/ordini/rivendica-il-codice-sconto.ts): il
      // codice si rivendica solo passando `riserveLiberate`, cioè dopo aver liberato i tentativi
      // abbandonati. Prima qui si rifacevano validateCoupon + claim_coupon a mano, e l'ordine giusto lo
      // teneva solo la posizione delle righe.
      const rivendicato = await rivendicaIlCodiceSconto(
        riserveLiberate,
        { admin, lettura: supa },
        // 5/11/2026 (unione) — col ritiro in negozio la «spedizione gratis» non si consuma (S07).
        { codice: body.couponCode, subtotaleCents: grandSubtotalCents, userId: user.id, ritiroInNegozio: body.pickupInStore },
      );
      if (!rivendicato.ok) {
        return esciERilascia(
          rivendicato.motivo === 'pagamento_ancora_aperto'
            ? ApiErrors.conflict(rivendicato.messaggio)
            : ApiErrors.invalidRequest(rivendicato.messaggio),
        );
      }
      couponDiscountCents = rivendicato.scontoCents;
      couponFreeShipping = rivendicato.spedizioneGratis;
      validatedCouponCode = rivendicato.codice;
      // 21/11/2026 (R03-008) — La riga di QUESTO tentativo, letta subito dopo la rivendicazione: è
      // l'ultima aperta del cliente su quel codice (claim_coupon mette in fila le rivendicazioni e,
      // finché questa è aperta e recente, un'altra non può nascere). Chiudere più avanti «tutte quelle
      // aperte» spegneva anche il lucchetto di un'altra scheda, e il benvenuto tornava doppio.
      if (validatedCouponCode) {
        const { data: buono } = await admin.from('coupons').select('id').eq('code', validatedCouponCode).maybeSingle();
        if (buono) {
          const { data: riga } = await admin
            .from('coupon_redemptions')
            .select('id')
            .eq('coupon_id', (buono as { id: string }).id)
            .eq('user_id', user.id)
            .is('released_at', null)
            .order('claimed_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          rivendicazioneDelTentativo = (riga as { id?: string } | null)?.id ?? null;
        }
      }
    }

    /**
     * 22/8/2026 — IL CONTO LO FA UNA FUNZIONE SOLA, LA STESSA DELLA CARTA.
     *
     * Qui sotto c'erano duecento righe di aritmetica identiche a quelle della
     * rotta con carta: spedizione per negozio, sconto del ritiro, fee di
     * consegna, tetto sugli sconti, ripartizione col resto piu' grande. La
     * storia scritta nei commenti dice che almeno tre volte una riparazione e'
     * stata fatta da una parte sola — e ogni volta il cliente pagava un
     * importo diverso a seconda di come sceglieva di pagare.
     */
    const prezzi = prezziDelCarrello({
      gruppi: body.groups.map((g, i) => ({
        sellerId: g.sellerId,
        subtotalCents: subtotalPerGroupCents[i],
      })),
      coordinateNegozio: (sellerId) => sellerCoordMap.get(sellerId) ?? { lat: null, lng: null },
      consegnaLat: coordConsegna?.lat ?? null,
      consegnaLng: coordConsegna?.lng ?? null,
      pickupInStore: body.pickupInStore,
      couponSpedizioneGratis: couponFreeShipping,
      couponScontoCents: couponDiscountCents,
      consegnaVeloce,
    });
    const shippingPerGroupCents = prezzi.gruppi.map((g) => g.shippingCents);

    /**
     * 20/11/2026 (R04-007) — IL BENVENUTO RESTITUITO SI RIUSA SUBITO.
     *
     * `release_coupon(p_code)` rimette l'uso nel contatore, ma non chiude la rivendicazione del
     * cliente (`coupon_redemptions`, migrazione 361): il lucchetto del codice «solo primo ordine»
     * restava acceso e il tentativo dopo il tetto dei contanti o dopo un annullamento leggeva
     * «Coupon non disponibile» senza che nessun ordine fosse nato. Si chiude qui, solo dopo un
     * rilascio riuscito: se il contatore non è tornato, la rivendicazione resta com'era.
     *
     * 21/11/2026 (R03-008) — Si chiude solo la riga di questo tentativo (letta dopo la
     * rivendicazione), non tutte quelle aperte del cliente. Se non è stata letta, resta aperta: il
     * lucchetto si spegne da solo in due minuti, mai quello di un'altra scheda.
     */
    const chiudiLaRivendicazione = async (codice: string) => {
      if (!rivendicazioneDelTentativo) {
        logger.warn('[cod] rivendicazione del codice non chiusa: la riga di questo tentativo non è stata letta', { code: codice });
        return;
      }
      const { error: errChiusa } = await admin
        .from('coupon_redemptions')
        .update({ released_at: new Date().toISOString() })
        .eq('id', rivendicazioneDelTentativo)
        .is('released_at', null);
      if (errChiusa) logger.warn('[cod] rivendicazione del codice non chiusa', { code: codice, message: errChiusa.message });
    };

    // 5/11/2026 — Il tetto della legge sui contanti (lib/ordini/tetto-dei-contanti.ts), sul lordo.
    if (sopraIlTettoDeiContanti(prezzi.grandTotalCents)) {
      // Il codice sconto è già stato rivendicato qui sopra: torna disponibile, nessun ordine è nato.
      if (validatedCouponCode) {
        const { error: relErr } = await admin.rpc('release_coupon', { p_code: validatedCouponCode });
        if (relErr) logger.warn('[cod] codice sconto non restituito (tetto dei contanti)', { code: validatedCouponCode, message: relErr.message });
        else await chiudiLaRivendicazione(validatedCouponCode);
      }
      return esciERilascia(ApiErrors.conflict(MOTIVO_SOPRA_IL_TETTO_DEI_CONTANTI));
    }

    // 058 / 165 — LA STESSA MATEMATICA DELLA CARTA, NON UNA SUA IMITAZIONE.
    //
    // Qui lo sconto veniva spalmato sui negozi con `Math.round(sconto * quota)`
    // fatto una volta per gruppo, e senza nessun tetto complessivo. Due guai:
    //  · gli arrotondamenti indipendenti non tornano — un buono da 10,01 € su
    //    tre negozi diventava 10,00 o 10,02, e i totali per negozio non
    //    quadravano con quello che il cliente paga in contanti al fattorino;
    //  · senza tetto, uno sconto piu' grande del carrello produceva un ordine
    //    con totale negativo, cioe' un negozio che paga il cliente.
    // La rotta della carta ha gia' risolto tutte e due le cose con due funzioni
    // scritte e provate. Non serviva una seconda versione: serviva usarle.
    const quoteCoupon = prezzi.gruppi.map((g) => g.couponPortionCents);
    const quoteRitiro = prezzi.gruppi.map((g) => g.pickupPortionCents);

    // --- 5. Inserisci N ordini (uno per gruppo) con il client admin.
    // #210 e #213 — Il browser non deve piu' indovinare quanto e' stato
    // ordinato. Qui c'e' l'importo che il cliente pagherà davvero, per ogni
    // ordine, col negozio vero: sono i numeri che tornano indietro e finiscono
    // nella misura. Prima ne partiva uno solo, con la stima del browser e la
    // parola «multi» al posto del negozio.
    const ordiniCreati: Array<{ id: string; sellerId: string; totalCents: number }> = [];
    const reservedStockPerGroup: Array<Array<{ product_id: string; variant_id: string | null; qty: number }>> = [];
    /**
     * 29/10/2026 — Il credito tolto a ogni negozio, con il riferimento della
     * SPESA che lo ha tolto. Lo storno usa quel riferimento, non l'id
     * dell'ordine: l'id ora nasce dalla chiave del tentativo
     * (`idOrdiniDelTentativo`), e due tentativi con la stessa chiave fanno
     * ordini con lo stesso id. Il diario del credito (migrazione 143) tiene
     * una riga sola per (motivo, riferimento): col riferimento dell'ordine
     * il secondo storno veniva scartato come doppione, e il credito tolto
     * dal secondo tentativo fallito non tornava piu'. La spesa invece e'
     * una per tentativo: il suo storno e' unico, e resta uno solo.
     */
    const walletAppliedPerGroup: Array<{ cents: number; ref: string }> = [];
    /**
     * 26/11/2026 — LA MERCE RISERVATA RESTA SCRITTA FINCHE' L'ORDINE NON LA PRENDE.
     *
     * La merce si scala e il credito si toglie PRIMA di scrivere l'ordine, e gli
     * articoli arrivano DOPO. Se la funzione moriva in mezzo, di quella riserva
     * restava traccia solo qui, in memoria: la merce restava scalata e il credito
     * tolto, e li rimetteva solo una persona. Adesso la riserva nasce scritta nel
     * database insieme alla merce scalata (`reserve_stock` con `p_riserva`,
     * migrazione 961), si toglie appena l'ordine ha i suoi articoli, e se resta
     * la libera il giro degli ordini fermi (`libera_riserve_orfane`).
     *
     * Qui, per ogni ordine nato, l'id della riga ancora aperta (null quando la
     * riga e' gia' chiusa, o quando la 961 non c'e'): chi rimette la merce lo fa
     * insieme alla riga, cosi' il giro non la rimette una seconda volta.
     */
    const riservePerGroup: Array<string | null> = [];
    /** La merce di un gruppo torna a scaffale: con la riga aperta, insieme a lei e una volta sola. */
    const rimettiLaMerce = (
      items: Array<{ product_id: string; variant_id: string | null; qty: number }>,
      riserva: string | null,
    ) =>
      riserva
        ? admin.rpc('restore_stock', { p_items: items, p_riserva: riserva })
        : admin.rpc('restore_stock', { p_items: items });
    // #159 — Gli avvisi da mandare a fine giro, non uno per volta dentro il
    // ciclo: se un negozio successivo fallisce non deve restare in giro la
    // posta di un ordine che poi viene cancellato.
    const comunicazioni: Array<{
      orderId: string;
      sellerId: string;
      totalCents: number;
      itemsCount: number;
      /** 5/11/2026 — L'ora di nascita scritta dal database: la scadenza dell'email si conta da lì. */
      creatoIl?: string | null;
    }> = [];

    /**
     * 1/11/2026 — SE L'ANNULLAMENTO CADE, L'ORDINE E LA CHIAVE RESTANO.
     *
     * Qui non si leggeva l'esito di nessuna cancellazione: si svuotava
     * `createdOrderIds` comunque, e `esciERilascia` liberava la chiave anche se
     * l'ordine del primo negozio era rimasto in piedi. Il browser buttava la
     * chiave e il tocco dopo creava un secondo ordine allo stesso negozio.
     *
     * Adesso un ordine che non si riesce a togliere resta in `createdOrderIds`
     * (cosi' la chiave non si libera), con la sua merce e il suo credito
     * legati a lui (non si rimettono: l'ordine c'e'), e parte un allarme per
     * il controllo a mano. Il codice sconto torna solo se non resta nessun ordine.
     */
    const rollbackCreatedCodOrders = async () => {
      const restano: number[] = [];
      for (let j = createdOrderIds.length - 1; j >= 0; j--) {
        const oid = createdOrderIds[j];
        /**
         * 28/11/2026 (onda 3, R03-009) — L'ORDINE SI TOGLIE CON I SUOI ARTICOLI, IN UN COLPO SOLO.
         * Prima si cancellavano gli articoli e poi l'ordine, con due scritture. Se la seconda cadeva
         * l'ordine restava in piedi senza articoli: la merce scalata restava legata a lui (qui sotto non
         * si rimette, l'ordine c'e'), ma `restore_stock_for_order` — quella che la rimette quando poi
         * l'ordine si annulla — la ricava proprio dagli articoli, e non la ritrovava piu'. Adesso si
         * cancella l'ordine e basta: `order_items.order_id` e' ON DELETE CASCADE (migrazione 001),
         * quindi gli articoli se ne vanno nella stessa istruzione, o restano tutti con lui.
         */
        const { error: errOrdine } = await admin.from('orders').delete().eq('id', oid);
        if (errOrdine) {
          restano.unshift(j);
          logger.error('[cod] annullamento non riuscito: l ordine resta in piedi, la chiave resta, serve un controllo a mano', {
            chiave: chiaveTentativo, userId: user.id, orderId: oid, message: errOrdine.message,
            merce: reservedStockPerGroup[j], creditoCents: walletAppliedPerGroup[j]?.cents ?? 0,
          });
          continue;
        }
        const { error: errMerce } = await rimettiLaMerce(reservedStockPerGroup[j], riservePerGroup[j] ?? null);
        if (errMerce) {
          logger.error('[cod] ordine annullato ma la merce non e tornata: va rimessa a mano', {
            userId: user.id, orderId: oid, merce: reservedStockPerGroup[j], message: errMerce.message,
          });
        }
        const speso = walletAppliedPerGroup[j];
        if (speso && speso.cents > 0) {
          const { error: errCredito } = await admin.rpc('wallet_credit', {
            p_user: user.id,
            p_cents: speso.cents,
            p_reason: 'order_cod_refund',
            p_ref: speso.ref,
          });
          if (errCredito) {
            logger.error('[cod] ordine annullato ma il credito non e tornato: va ridato a mano', {
              userId: user.id, orderId: oid, creditoCents: speso.cents, ref: speso.ref, message: errCredito.message,
            });
          }
        }
      }
      if (restano.length > 0) {
        // Restano solo gli ordini in piedi, con la loro merce e il loro credito:
        // `esciERilascia` vede che qualcosa e' nato e tiene la chiave.
        const ids = restano.map((j) => createdOrderIds[j]);
        const merce = restano.map((j) => reservedStockPerGroup[j]);
        const crediti = restano.map((j) => walletAppliedPerGroup[j]);
        const riserve = restano.map((j) => riservePerGroup[j] ?? null);
        createdOrderIds.splice(0, createdOrderIds.length, ...ids);
        reservedStockPerGroup.splice(0, reservedStockPerGroup.length, ...merce);
        walletAppliedPerGroup.splice(0, walletAppliedPerGroup.length, ...crediti);
        riservePerGroup.splice(0, riservePerGroup.length, ...riserve);
        ordiniCreati.length = 0;
        comunicazioni.length = 0;
        await allarmeAgliAmministratori(
          'Ordine in contanti rimasto in piedi dopo un errore',
          `L'annullamento non è riuscito: ${ids.map((id) => id.slice(0, 8)).join(', ')} resta al negozio senza che il cliente l'abbia ricevuto come fatto. Serve un controllo a mano.`,
        );
        return;
      }
      // #171 — Anche il codice sconto torna disponibile. Era «consumato» col
      // claim atomico prima di creare gli ordini: se gli ordini vengono
      // annullati e il codice resta usato, il cliente lo ha in mano e il
      // sistema lo considera bruciato, senza che nessuno abbia comprato niente.
      if (validatedCouponCode) {
        const { error: relErr } = await admin.rpc('release_coupon', { p_code: validatedCouponCode });
        if (relErr) logger.warn('[cod] codice sconto non restituito', { code: validatedCouponCode, message: relErr.message });
        else await chiudiLaRivendicazione(validatedCouponCode);
      }
      createdOrderIds.length = 0;
      ordiniCreati.length = 0;
      comunicazioni.length = 0;
      reservedStockPerGroup.length = 0;
      walletAppliedPerGroup.length = 0;
      riservePerGroup.length = 0;
    };

    // 29/10/2026 — L'identificativo di ogni ordine nasce dalla chiave del
    // tentativo: e' il legame che la chiave abbandonata rilegge (sopra), e la
    // chiave primaria di `orders` rifiuta da sola un secondo ordine uguale.
    const idDiQuestoInvio = chiaveTentativo
      ? await idOrdiniDelTentativo(chiaveTentativo, user.id, body.groups.length)
      : null;

    for (let i = 0; i < body.groups.length; i++) {
      const g = body.groups[i];
      const shipping = shippingPerGroupCents[i];
      const couponPortionCents = quoteCoupon[i];
      const pickupPortionCents = quoteRitiro[i];
      const discountCents = couponPortionCents + pickupPortionCents;
      // Fee di consegna piattaforma (€3): solo per consegna a domicilio, mai per
      // ritiro in negozio. Il cliente la paga in contanti insieme all'ordine.
      const deliveryFeeCents = prezzi.gruppi[i].deliveryFeeCents;
      const grossTotalCents = prezzi.gruppi[i].totalCents;

      // RISERVA ATOMICA DELLO STOCK del gruppo PRIMA di creare l'ordine (P0-4).
      // Con variante, la riserva scala lo stock della variante.
      const groupStockItems = itemsPerGroupCents[i].map((it) => ({
        product_id: it.productId,
        variant_id: it.variantId,
        qty: it.quantity,
      }));
      // 26/11/2026 — L'id dell'ordine si sa prima di riservare: la riga della
      // riserva dice quale ordine prendera' la merce, e il giro guarda quello.
      // Il riferimento della spesa del credito anche: se l'ordine non nasce, il
      // giro ridà il credito con lo stesso riferimento dello storno di qui sotto.
      const idOrdine = idDiQuestoInvio ? idDiQuestoInvio[i] : crypto.randomUUID();
      const walletRef = `${idDiQuestoInvio ? idDiQuestoInvio[i] : 'cod'}:${crypto.randomUUID()}`;
      let riservaAperta: string | null = crypto.randomUUID();
      let { error: resErr } = await admin.rpc('reserve_stock', {
        p_items: groupStockItems,
        p_riserva: { id: riservaAperta, order_id: idOrdine, user_id: user.id, wallet_ref: walletRef },
      });
      if (resErr && laRiservaScrittaNonCe(resErr)) {
        logger.warn('[cod] migrazione 961 non ancora applicata: riservo senza la riga della riserva', {
          codice: (resErr as { code?: string }).code,
        });
        riservaAperta = null;
        ({ error: resErr } = await admin.rpc('reserve_stock', { p_items: groupStockItems }));
      }
      if (resErr) {
        logger.warn('[cod] reserve_stock fallita', { sellerId: g.sellerId, message: resErr.message });
        // Annulla anche gli ordini dei negozi PRECEDENTI di questo carrello.
        //
        // Il difetto: qui si usciva con un 409 senza toccarli. Con la spesa da
        // due negozi e l'ultimo articolo finito nel secondo, il cliente vedeva
        // «non piu' disponibile» e credeva di non aver ordinato niente — mentre
        // al primo negozio l'ordine era stato creato davvero, con la merce
        // scalata. Le altre due uscite di errore, poche righe sotto, lo
        // facevano: mancava solo questa.
        await rollbackCreatedCodOrders();
        return esciERilascia(ApiErrors.conflict('Alcuni articoli non sono più disponibili nelle quantità richieste.'));
      }

      // Credito MyCity (opt-in): addebito atomico fino a coprire il totale del
      // gruppo. Speso greedy gruppo-per-gruppo; se l'ordine fallisce, si storna.
      // Il riferimento e' della spesa, uno per tentativo: lo storno lo riusa.
      // Davanti l'id dell'ordine (se c'e' la chiave), per chi legge il diario.
      let walletAppliedCents = 0;
      if (body.useCredit && grossTotalCents > 0) {
        const { data: applied, error: wErr } = await admin.rpc('wallet_debit', {
          p_user: user.id,
          p_max_cents: grossTotalCents,
          p_reason: 'order_cod',
          p_ref: walletRef,
        });
        if (wErr) {
          /**
           * 15/11/2026 (R26-020) — UN ERRORE SUL CREDITO NON VUOL DIRE «NON TOLTO».
           *
           * Un timeout puo' arrivare DOPO che il saldo e' sceso e la riga
           * `order_cod` e' nel diario: l'ordine nasceva a credito zero, il
           * cliente pagava tutto e il credito non tornava (gli storni usano
           * `walletAppliedCents`, che restava 0). Si rilegge il diario con lo
           * stesso riferimento: se la riga c'e' quel credito e' speso davvero;
           * se la rilettura cade non sappiamo niente e ci si ferma.
           */
          logger.warn('[cod] wallet_debit fallita: rileggo il diario del credito', {
            sellerId: g.sellerId, ref: walletRef, message: wErr.message,
          });
          const { data: rigaDiario, error: errDiario } = await admin
            .from('wallet_ledger')
            .select('delta_cents')
            .eq('user_id', user.id)
            .eq('reason', 'order_cod')
            .eq('ref', walletRef)
            .maybeSingle();
          if (errDiario) {
            await rollbackCreatedCodOrders();
            const { error: errMerceCredito } = await rimettiLaMerce(groupStockItems, riservaAperta);
            if (errMerceCredito) {
              logger.error('[cod] credito incerto e merce non tornata: va rimessa a mano', {
                userId: user.id, sellerId: g.sellerId, merce: groupStockItems, message: errMerceCredito.message,
              });
            }
            logger.error('[cod] non so se il credito e stato tolto: mi fermo, serve un controllo a mano', {
              userId: user.id, ref: walletRef, message: errDiario.message,
            });
            await allarmeAgliAmministratori(
              'Credito MyCity forse tolto senza ordine',
              `L'addebito del credito (riferimento ${walletRef}) ha risposto con un errore e il diario non si è potuto rileggere: se la riga c'è, il credito va ridato a mano.`,
            );
            return esciERilascia(ApiErrors.internal('Non riusciamo a verificare il tuo credito MyCity. Riprova tra poco.'));
          }
          const tolto = rigaDiario ? -Number((rigaDiario as { delta_cents: unknown }).delta_cents) : 0;
          walletAppliedCents = Number.isFinite(tolto) && tolto > 0 ? tolto : 0;
        } else {
          walletAppliedCents = typeof applied === 'number' ? applied : 0;
        }
      }
      const totalCents = Math.max(0, grossTotalCents - walletAppliedCents);

      // 🔴-1 settlement COD: registra commissione (10% del SUBTOTALE prodotti del
      // valore di vendita lordo, prima del wallet) e netto venditore (90% del
      // subtotale), come per gli ordini carta. La commissione NON grava su fee di
      // consegna né spedizione. Il pagamento al venditore — gated sulla rimessa
      // contanti del rider — avverrà a parte: qui si registrano solo gli importi.
      const { applicationFeeCents: codFeeCents, sellerPayoutCents: codSellerPayoutCents } = computeOrderSplit({
        totalCents: grossTotalCents,
        deliveryFeeCents,
        shippingCents: shipping,
      });

      // La riga dell'ordine, con dentro i campi che nascono con la migrazione
      // 124. Se quella non è ancora applicata al database, l'inserimento si
      // ripete senza — vedi lib/db/migrazione-124.ts: PostgreSQL non ignora
      // una colonna che non conosce, fa fallire l'istruzione intera, e senza
      // ripiego non nascerebbe nessun ordine fino alla firma sul database.
      const rigaOrdine = {
        id: idOrdine,
        user_id: user.id,
        seller_id: g.sellerId,
        total_price: totalCents / 100,
        // 055 — Il lordo di vendita, scritto accanto al netto.
        // `total_price` e' la cassa che il fattorino deve riportare: il
        // totale DOPO lo scomputo del credito MyCity. Ma la quota del
        // negozio (`seller_payout_cents`) nasce sul LORDO. Il rimborso
        // usava il primo come denominatore e la seconda come numeratore:
        // su un ordine da 50 euro pagato con 20 di credito recuperava dal
        // negozio il 67% in piu' del dovuto. Ora il lordo resta scritto.
        gross_total_cents: grossTotalCents,
        shipping_cost: shipping / 100,
        delivery_fee_cents: deliveryFeeCents,
        // Il compenso del fattorino, scritto alla creazione dell'ordine e
        // scollegato da quanto ha pagato il cliente. Prima questa colonna non
        // veniva popolata da nessuna parte, quindi al momento del pagamento si
        // ricadeva sul prezzo di spedizione — che sopra i 30 euro e' zero:
        // il fattorino consegnava gratis. Ora e' una cifra fissa e la distanza
        // non c'entra piu': la fee di consegna la copre da sola.
        // 27/8/2026 (R008) — Si legge dal conto condiviso, non si rifa qui.
        // Il campo c'era gia' (`prezzi.gruppi[i].riderFeeCents`) e non lo
        // leggeva nessuna delle due rotte: un valore calcolato e mai usato fa
        // credere che la regola sia governata in un posto solo mentre in
        // realta' vive in tre.
        rider_fee_cents: prezzi.gruppi[i].riderFeeCents,
        application_fee_cents: codFeeCents,
        seller_payout_cents: codSellerPayoutCents,
        // In attesa della rimessa contanti del rider (un admin la conferma →
        // confirm_cod_remittance → 'HELD' → payout venditore in slice 3).
        payout_status: 'AWAITING_REMITTANCE',
        discount_amount: discountCents / 100,
        wallet_applied_cents: walletAppliedCents,
        coupon_code: validatedCouponCode,
        pickup_in_store: body.pickupInStore,
        // Fascia di consegna scelta dal buyer (null per ritiro / non scelta).
        delivery_slot: body.pickupInStore ? null : (body.deliverySlot ?? null),
        payment_method: 'cod',
        payment_status: 'PENDING',
        delivery_status: 'NEW',
        delivery_full_name: body.delivery.fullName,
        delivery_phone: body.delivery.phone,
        delivery_address: body.delivery.address,
        delivery_city: body.delivery.city,
        delivery_zip: body.delivery.zip,
        delivery_notes: body.delivery.notes ?? null,
        // #162 — Mai le coordinate mandate dal browser come ripiego. Erano
        // quelle di un indirizzo salvato, che pero' la persona puo' aver
        // corretto a mano un attimo prima: il testo dice una via e il punto
        // sulla mappa ne indica un'altra, e il fattorino va dove dice il
        // punto. Meglio nessuna coordinata — si geocodifica dopo — che una
        // coordinata che contraddice l'indirizzo scritto.
        delivery_lat: coordPerLaMappa?.lat ?? null,
        delivery_lng: coordPerLaMappa?.lng ?? null,
        // 28/11/2026 (R06-009, R09-007; migrazione 999p) — La chiave del carrello, la stessa della
        // riga del tentativo, scritta CON l'ordine: se la riga del tentativo non si scrive (o non c'è),
        // l'annullo e il freno della veloce ritrovano lo stesso gli altri ordini del carrello.
        cod_cart_key: chiaveCarrello,
      };

      const inserisci = (riga: typeof rigaOrdine) => admin.from('orders').insert(riga).select('id, created_at').single();
      const conIRipieghiDella124 = (riga: typeof rigaOrdine, dove: string) =>
        conRipiegoSchema(dove, () => inserisci(riga), () => inserisci(senzaCampi(riga, CAMPI_124)));
      const { data: ordineInserito, error: orderErr } = await conLaChiaveDelCarrello(
        'orders.insert (cod)',
        () => conIRipieghiDella124(rigaOrdine, 'orders.insert (cod)'),
        () => conIRipieghiDella124(senzaCampi(rigaOrdine, [COLONNA_CHIAVE_DEL_CARRELLO]), 'orders.insert (cod, senza chiave del carrello)'),
      );
      let order = ordineInserito;
      let ripreso = false;

      /**
       * 31/10/2026 — UN ERRORE SULL'INSERIMENTO NON VUOL DIRE «NON E' NATO».
       *
       * Se la connessione cade DOPO il salvataggio, la riga c'e' e la risposta
       * dice errore. Qui si annullava tutto come se l'ordine non esistesse —
       * merce rimessa, credito ridato, chiave buttata — e l'ordine restava
       * senza articoli mentre il tocco dopo ne creava un secondo.
       *
       * L'identificativo nasce dalla chiave, quindi si puo' rileggere:
       *  · 23505 → quell'ordine l'ha gia' fatto un invio gemello della stessa
       *    chiave (il primo, lentissimo): si rende la nostra parte e si dice
       *    `inCorso`, la chiave resta e il tocco dopo ritrova gli ordini;
       *  · la riga c'e' → e' la nostra: si va avanti con quella;
       *  · la rilettura cade → si prova a togliere la riga; se nemmeno questo
       *    riesce non sappiamo niente, e la chiave resta (`inCorso`).
       */
      if (orderErr && idDiQuestoInvio) {
        const idAtteso = idDiQuestoInvio[i];
        const rendiLaNostraParte = async () => {
          await rollbackCreatedCodOrders();
          // 5/11/2026 — Gli esiti si leggono: merce o credito che non tornano vanno nel registro.
          const { error: errMerce } = await rimettiLaMerce(groupStockItems, riservaAperta);
          if (errMerce) {
            logger.error('[cod] merce del gemello non tornata: va rimessa a mano', {
              chiave: chiaveTentativo, merce: groupStockItems, message: errMerce.message,
            });
          }
          if (walletAppliedCents > 0) {
            const { error: errCredito } = await admin.rpc('wallet_credit', {
              p_user: user.id,
              p_cents: walletAppliedCents,
              p_reason: 'order_cod_refund',
              p_ref: walletRef,
            });
            if (errCredito) {
              logger.error('[cod] credito del gemello non tornato: va ridato a mano', {
                chiave: chiaveTentativo, creditoCents: walletAppliedCents, ref: walletRef, message: errCredito.message,
              });
            }
          }
        };
        if ((orderErr as { code?: string }).code === '23505') {
          await rendiLaNostraParte();
          logger.warn('[cod] ordine gia nato da un invio gemello della stessa chiave: tengo la chiave', {
            chiave: chiaveTentativo, orderId: idAtteso,
          });
          return ordineGiaInCorso();
        }
        const { data: giaNato, error: errRilettura } = await admin
          .from('orders')
          .select('id, created_at')
          .eq('id', idAtteso)
          .eq('user_id', user.id)
          .maybeSingle();
        if (!errRilettura && giaNato) {
          logger.warn('[cod] inserimento dell ordine tornato con errore ma la riga c e: vado avanti con quella', {
            chiave: chiaveTentativo, orderId: idAtteso, message: orderErr.message,
          });
          order = giaNato as { id: string; created_at: string | null };
          ripreso = true;
        } else if (errRilettura) {
          const { error: errTogli } = await admin.from('orders').delete().eq('id', idAtteso).eq('user_id', user.id);
          if (errTogli) {
            /**
             * 31/10/2026 — SE L'ORDINE PUO' ESSERCI, LA SUA MERCE NON SI RIMETTE.
             *
             * Qui si rendeva tutto (merce, credito) anche se la riga poteva
             * essere salvata: restava un ordine in piedi senza merce riservata,
             * e il tocco dopo lo ritrovava e diceva «fatto». Si tolgono solo
             * gli ordini dei negozi prima, che sappiamo nati per intero; la
             * merce e il credito di questo restano legati all'ordine che forse
             * c'e', e lo sistema chi legge questo errore.
             */
            await rollbackCreatedCodOrders();
            logger.error('[cod] non so se l ordine e nato: tengo la chiave, la merce e il credito, serve un controllo a mano', {
              chiave: chiaveTentativo, userId: user.id, orderId: idAtteso, message: errTogli.message,
              merce: groupStockItems, creditoCents: walletAppliedCents,
            });
            await allarmeAgliAmministratori(
              'Ordine in contanti forse rimasto a metà',
              `Non so se l'ordine ${idAtteso.slice(0, 8)} è nato e non sono riuscito a toglierlo: merce e credito restano legati a lui. Serve un controllo a mano.`,
            );
            return nonVedoSeLOrdineCe();
          }
        }
      }

      if ((orderErr && !ripreso) || !order) {
        await rollbackCreatedCodOrders();
        // 5/11/2026 — Anche qui l'esito si legge: merce o credito che non tornano vanno nel registro.
        const { error: errMerceGruppo } = await rimettiLaMerce(groupStockItems, riservaAperta);
        if (errMerceGruppo) {
          logger.error('[cod] ordine non nato ma la merce non e tornata: va rimessa a mano', {
            userId: user.id, sellerId: g.sellerId, merce: groupStockItems, message: errMerceGruppo.message,
          });
        }
        if (walletAppliedCents > 0) {
          const { error: errCreditoGruppo } = await admin.rpc('wallet_credit', {
            p_user: user.id,
            p_cents: walletAppliedCents,
            p_reason: 'order_cod_refund',
            p_ref: walletRef,
          });
          if (errCreditoGruppo) {
            logger.error('[cod] ordine non nato ma il credito non e tornato: va ridato a mano', {
              userId: user.id, creditoCents: walletAppliedCents, ref: walletRef, message: errCreditoGruppo.message,
            });
          }
        }
        // R03-012 — Il database ha fermato la veloce: il fattorino libero l'ha preso un altro invio.
        if (eLaVeloceSenzaFattorinoLibero(orderErr)) {
          logger.warn('[cod] veloce fermata dal database: nessun fattorino libero', { userId: user.id, sellerId: g.sellerId });
          return esciERilascia(ApiErrors.conflict(VELOCE_SENZA_FATTORINO_LIBERO));
        }
        // R07-009 — Il database ha fermato la fascia: l'ultimo posto l'ha preso un altro invio.
        if (eLaFasciaPienaDelDatabase(orderErr)) {
          logger.warn('[cod] fascia piena fermata dal database', { userId: user.id, sellerId: g.sellerId });
          return esciERilascia(ApiErrors.conflict(MOTIVO_FASCIA_PIENA));
        }
        logger.error(orderErr ?? new Error('cod-order-insert-null'), { context: 'cod-order-insert', sellerId: g.sellerId });
        return esciERilascia(ApiErrors.internal('Errore nella creazione ordine.'));
      }

      reservedStockPerGroup.push(groupStockItems);
      walletAppliedPerGroup.push({ cents: walletAppliedCents, ref: walletRef });
      riservePerGroup.push(riservaAperta);

      const itemsRows = itemsPerGroupCents[i].map((it) => ({
        order_id: order.id,
        product_id: it.productId,
        quantity: it.quantity,
        unit_price: it.unitCents / 100,
        variant_id: it.variantId,
        variant_label: it.variantLabel,
      }));
      const { error: itemsErr } = await admin.from('order_items').insert(itemsRows);
      if (itemsErr) {
        logger.error(itemsErr, { context: 'cod-order-items-insert', orderId: order.id });
        // 1/11/2026 — Questo ordine si annulla insieme agli altri, con lo stesso
        // controllo: se la sua cancellazione cade resta in `createdOrderIds`,
        // con la sua merce e il suo credito, e la chiave non si libera.
        createdOrderIds.push(order.id);
        await rollbackCreatedCodOrders();
        return esciERilascia(ApiErrors.internal('Errore nella creazione ordine.'));
      }

      // 26/11/2026 — Gli articoli ci sono: la merce adesso e' dell'ordine (la
      // rimette chi lo annulla), e la riga della riserva si chiude. Se la
      // chiusura non riesce la riga resta: il giro vede gli articoli e la chiude
      // senza rimettere niente, e un annullo qui sotto la rimette insieme a lei.
      if (riservaAperta) {
        const { error: errChiudi } = await admin.rpc('chiudi_riserva_contanti', { p_riserva: riservaAperta });
        if (errChiudi) {
          logger.warn('[cod] riga della riserva non chiusa: la chiude il giro', {
            orderId: order.id, riserva: riservaAperta, message: errChiudi.message,
          });
        } else {
          riservePerGroup[riservePerGroup.length - 1] = null;
        }
      }

      // 159 — GLI AVVISI PARTONO SOLO QUANDO L'ORDINE C'E' DAVVERO, TUTTO.
      //
      // Qui, dentro il ciclo, per ogni negozio partivano subito campanella ed
      // email al venditore e al cliente. Poi bastava che il negozio successivo
      // non avesse piu' la merce: `rollbackCreatedCodOrders` cancellava gli
      // ordini gia' nati, ma le email erano gia' uscite e le campanelle
      // restavano scritte. Il cliente leggeva «Alcuni articoli non sono piu'
      // disponibili» e credeva di non aver ordinato, ma aveva in casella
      // «Ordine ricevuto»; il negozio A aveva «Nuovo ordine» con un link a una
      // pagina che non esiste piu', e cominciava a preparare pane e fiori per
      // un ordine che non c'e'.
      //
      // La strada della carta lo faceva gia' bene: invia solo dopo aver
      // controllato che tutti i gruppi abbiano il loro ordine. Adesso si
      // accumula e si manda alla fine.
      comunicazioni.push({
        orderId: order.id,
        sellerId: g.sellerId,
        totalCents,
        itemsCount: g.items.reduce((sum, it) => sum + it.quantity, 0),
        creatoIl: (order as { created_at?: string | null }).created_at ?? null,
      });

      createdOrderIds.push(order.id);
      ordiniCreati.push({ id: order.id, sellerId: g.sellerId, totalCents });
    }

    // --- 6. Adesso che TUTTI gli ordini esistono, si avvisa. (#159)
    /**
     * 22/8/2026 — IL CLIENTE ASPETTAVA CHE PARTISSE TUTTA LA POSTA.
     *
     * Questo blocco stava DENTRO la risposta: per ogni negozio del carrello due
     * campanelle, due letture e due email, tutte in fila e tutte attese. Con
     * due negozi sono una decina di viaggi verso il servizio di posta prima che
     * la persona veda «Ordine effettuato» — su una rete lenta, secondi di
     * schermata ferma dopo che l'ordine c'e' gia'.
     *
     * La strada della carta lo fa gia' bene: prepara e lascia andare. Qui si
     * copia quello schema. Le campanelle diventano una scrittura sola per
     * tutte, e le email partono senza essere aspettate: se una fallisce si
     * annota, non blocca nessuno.
     *
     * NOTA onesta sull'ambiente: questo funziona perche' il processo resta vivo
     * dopo la risposta. In un ambiente che spegne il processo appena risponde
     * servirebbe una coda — la stessa che gia' esiste per le email di ciclo di
     * vita.
     */
    // 17/11/2026 (R31-025) — Per quando va consegnato, con le parole dell'email «Nuovo ordine»: la push
    // nasce dalla campanella, e il negozio non deve aprire l'email per saperlo.
    const quandoAlNegozio = body.pickupInStore ? ' — Ritiro in negozio' : body.deliverySlot?.trim() ? ` — Consegna: ${body.deliverySlot.trim()}` : '';
    const campanelle = comunicazioni.flatMap((c) => [
      {
        category: 'order',
        user_id: c.sellerId,
        title: 'Nuovo ordine!',
        // 6/9/2026 — Stessa cifra, stesso ordine: si scrive come la scrive
        // l'email, non a mano all'inglese. Vedi lib/format.ts.
        body: `Ordine #${c.orderId.slice(0, 6).toUpperCase()} · ${formatPriceFromCents(c.totalCents)} · pagamento alla consegna${quandoAlNegozio}`,
        link: `/seller/orders/${c.orderId}`,
      },
      {
        category: 'order',
        user_id: user.id,
        title: 'Ordine ricevuto',
        body: `Il tuo ordine #${c.orderId.slice(0, 6).toUpperCase()} è stato inviato al negozio. Ti avviseremo quando viene accettato.`,
        link: `/orders/${c.orderId}`,
      },
    ]);
    if (campanelle.length > 0) {
      const { error: errCampanelle } = await admin.from('notifications').insert(campanelle);
      if (errCampanelle) {
        logger.warn('[cod] campanelle non scritte', { message: errCampanelle.message });
      }
    }

    // 30/8/2026 (R164) — Il carrello di questa persona e' tornato: e' diventato
    // un ordine. Lo marca anche il browser, ma il browser puo' chiudersi. Qui il
    // fatto e' certo, e senza questa riga la colonna `recovered` resta a zero
    // per sempre: la campagna di recupero carrelli non si puo' misurare.
    if (comunicazioni.length > 0) {
      await marcaCarrelloRecuperato(admin, user.id);
      /**
       * 28/11/2026 (onda 3, R19-007) — LA SPESA ORDINATA ESCE ANCHE DAL CARRELLO SALVATO SUL SERVER.
       *
       * La copia del carrello sul server (`user_carts`) la svuotava solo il browser che ha ordinato,
       * dopo la risposta. Se la risposta si perde o la scheda si chiude, restava piena: l'altro
       * dispositivo (o lo stesso, al giro dopo) rimetteva nel carrello la spesa già ordinata, e un
       * tocco distratto su «Ordina» la ordinava due volte. Come il webhook della carta (R10-006,
       * lib/carrello-sul-server.ts): qui l'ordine è un fatto certo, e dalla copia si tolgono le righe
       * ordinate, della quantità ordinata. Una riga aggiunta intanto resta; non lancia mai.
       */
      await togliIlPagatoDalCarrelloSalvato(
        admin,
        user.id,
        body.groups.flatMap((g) => g.items.map((it) => ({ productId: it.productId, variantId: it.variantId ?? null, quantity: it.quantity }))),
      );
    }

    // Le email: preparate qui, spedite senza far aspettare chi ha ordinato.
    // L'indirizzo si prende ADESSO: dentro la funzione che parte per conto suo
    // TypeScript non sa piu' che era stato controllato.
    const emailCliente = user.email;
    // 28/8/2026 — Radiografia del 27/8, terzo bloccante: qui il lavoro partiva
    // «per conto suo» e su Vercel poteva non arrivare mai in fondo, perche' la
    // funzione si spegne appena ha risposto. `dopoLaRisposta` risponde subito e
    // tiene viva l'esecuzione finche' le email non sono partite.
    /**
     * 27/8/2026 (R086) — LA POSTA PARTIVA UNA ALLA VOLTA, IN FILA.
     *
     * Per ogni negozio del carrello: una lettura del suo utente, un'email al
     * negozio, una lettura del suo profilo, un'email al cliente — tutte in
     * sequenza. Con quattro negozi sono quattro letture piu' otto invii uno
     * dietro l'altro, e la funzione resta viva per tutto quel tempo.
     *
     * Adesso i nomi dei negozi si leggono in UNA volta sola per tutti (era un
     * viaggio per ordine, sempre sulla stessa tabella), e i giri partono
     * insieme con `allSettled`: se la posta verso un negozio fallisce, quella
     * agli altri parte lo stesso — che e' esattamente il comportamento che
     * serve quando il servizio di posta fa i capricci su un indirizzo.
     */
    dopoLaRisposta(async () => {
      const negoziCoinvolti = Array.from(new Set(comunicazioni.map((c) => c.sellerId)));
      const nomiNegozio = new Map<string, string>();
      // 30/10/2026 (ondata 24) — Gli orari del negozio, per dire nell'email l'ultimo ritiro e non
      // la fine della fascia («entro le 12:45», non «entro le 16:30»).
      const orariNegozio = new Map<string, unknown>();
      try {
        const { data: profiliNegozi } = await admin
          .from('profiles')
          .select('id, store_name, store_hours')
          .in('id', negoziCoinvolti);
        for (const p of profiliNegozi ?? []) {
          nomiNegozio.set(p.id as string, (p.store_name as string) ?? 'il negozio');
          orariNegozio.set(p.id as string, (p as { store_hours?: unknown }).store_hours);
        }
      } catch (e) {
        logger.warn('[cod] nomi dei negozi non letti per la posta', { e });
      }

      // 5/11/2026 — In fila, un negozio alla volta e un'email alla volta, come la strada della
      // carta: 2N chiamate a Resend nello stesso istante sforavano il limite di richieste al
      // secondo e un negozio poteva restare senza «nuovo ordine». Ogni invio ha il suo try:
      // se uno cade, gli altri partono lo stesso.
      for (const c of comunicazioni) {
        // Email al venditore (oltre alla notifica) — per la carta parte dal webhook,
        // per il COD va inviata qui. Best-effort.
        const alVenditore = async () => {
          try {
            // 2/12/2026 (ondata 2) — getUserById non lancia: un errore arriva in `error` con l'utente
            // vuoto, e il vecchio `if (!sellerEmail) return;` faceva saltare l'email senza dirlo.
            const indirizzo = await indirizzoDellAccount(() => admin.auth.admin.getUserById(c.sellerId));
            const t = newOrderSellerTemplate({
              sellerName: null,
              orderId: c.orderId,
              total: c.totalCents / 100,
              itemsCount: c.itemsCount,
              // 30/10/2026 — La fascia e la nascita dell'ordine: senza, l'email diceva sempre
              // «appena puoi» invece della scadenza vera (i 10 minuti della veloce, la fine della fascia).
              deliverySlot: body.pickupInStore ? null : (body.deliverySlot ?? null),
              // 5/11/2026 — Dal created_at del database, non dall'orologio della rotta: sul confine
              // dei secondi l'email e la pagina dicevano due scadenze diverse.
              createdAt: c.creatoIl ? new Date(c.creatoIl) : new Date(),
              storeHours: orariNegozio.get(c.sellerId),
            });
            if (!indirizzo.email) {
              await indirizzoNonLetto('Nuovo ordine', { orderId: c.orderId, sellerId: c.sellerId }, c.sellerId, t, indirizzo.errore);
              return;
            }
            const sellerEmail = indirizzo.email;
            // R03-003 — un rifiuto di Resend non lancia: si legge l'esito (lib/stripe/webhook/posta-non-partita.ts).
            // R03-002 — se Resend la rifiuta, l'email entra in coda e il giro send-emails la rimanda.
            const esito = await sendEmail({ to: sellerEmail, subject: t.subject, html: t.html, text: t.text, tipo: 'transazionale', rimandaA: c.sellerId });
            // 4/12/2026 — Con la posta spenta la campanella scrive già «l'email «…»» intorno al nome:
            // lì va solo «Nuovo ordine», o usciva «l'email «email «Nuovo ordine» al negozio»».
            const cosa = !esito.ok && 'skipped' in esito ? 'Nuovo ordine' : 'email «Nuovo ordine» al negozio';
            await avvisaSeLaPostaNonParte(cosa, { orderId: c.orderId, sellerId: c.sellerId }, segnaLaCodaSeLaPostaESpenta(esito, c.sellerId));
            await avvisaSeLaPostaESpenta(c.orderId, esito, 'il «Nuovo ordine» al negozio');
          } catch (e) {
            logger.warn('[cod] email nuovo ordine al venditore fallita', { orderId: c.orderId, e });
          }
        };

        // Conferma al cliente. Per gli ordini con carta parte dal webhook Stripe;
        // per il contrassegno va inviata qui.
        const alCliente = async () => {
          try {
            if (!emailCliente) return;
            const t = orderConfirmedBuyerTemplate({
              name: body.delivery.fullName,
              orderId: c.orderId,
              total: c.totalCents / 100,
              storeName: nomiNegozio.get(c.sellerId) ?? 'il negozio',
              deliverySlot: body.pickupInStore ? null : (body.deliverySlot ?? null),
              pickupInStore: body.pickupInStore,
              paymentMethod: 'cod',
              // 28/11/2026 (R13-009) — Il giorno della fascia si conta da quando è nato l'ordine (come
              // nell'email al negozio qui sopra), non da quando parte l'email.
              createdAt: c.creatoIl ? new Date(c.creatoIl) : new Date(),
            });
            // R24 — avviso di servizio: senza il tasto «annulla l'iscrizione».
            // R03-002 — emailCliente è l'indirizzo dell'account (user.email): se Resend la rifiuta, la coda la rimanda.
            const esito = await sendEmail({ to: emailCliente, subject: t.subject, html: t.html, text: t.text, tipo: 'transazionale', rimandaA: user.id });
            await avvisaSeLaPostaNonParte('conferma dell ordine al cliente', { orderId: c.orderId }, segnaLaCodaSeLaPostaESpenta(esito, user.id));
            await avvisaSeLaPostaESpenta(c.orderId, esito, 'la conferma al cliente');
          } catch (e) {
            logger.warn('[cod] email conferma ordine al buyer fallita', { orderId: c.orderId, e });
          }
        };

        await alVenditore();
        await alCliente();
      }
    }, 'email del nuovo ordine in contanti');

    // R31-018 — Il segno degli ordini nati senza la misura del confine (vedi il controllo della zona).
    const daMisurareAMano = comunicazioni.filter((c) => nonMisurati.has(c.sellerId));
    if (daMisurareAMano.length > 0) {
      dopoLaRisposta(async () => {
        for (const c of daMisurareAMano) {
          await allarmeAgliAmministratori(
            'Ordine in contanti con la distanza non misurata',
            `L'ordine ${c.orderId.slice(0, 8)} è passato senza il controllo della distanza dal negozio: ${nonMisurati.get(c.sellerId)}. Guarda a mano se l'indirizzo è dentro il confine.`,
            `/admin/orders/${c.orderId}`,
          );
        }
      }, 'campanella della distanza non misurata');
    }

    // #208 — L'acquisto si conta qui, dove il fatto è certo. Prima partiva
    // solo dal browser: chi chiudeva la scheda spariva dai conti, e il
    // fatturato in PostHog non riconciliava con la tabella degli ordini.
    //
    // 27/8/2026 (R159) — IL «SÌ» AI COOKIE DATO DA ANONIMO SI PERDEVA.
    //
    // Il consenso si cerca per persona, ma chi accetta il banner prima di
    // registrarsi — cioe' quasi tutti — finisce nel registro con il solo
    // identificativo del browser. Nessuno collegava i due, quindi l'acquisto
    // non partiva quasi mai. I cookie di questo browser ci sono ADESSO, nella
    // richiesta: si leggono qui e si ricuce prima di chiedere il consenso.
    // (Il webhook della carta i cookie non li ha: quella strada la ricuce la
    // rotta /api/stripe/checkout, che invece li riceve.)
    const anonimiDelBrowser = identificativiAnonimi(req.headers.get('cookie'));
    // 30/8/2026 (R166) — Anche Google vuole il SUO identificativo di browser, e
    // sta nello stesso posto: il cookie di questa richiesta. Prima gli si
    // mandava l'UUID della persona, e lui apriva un utente nuovo a ogni
    // acquisto mettendolo sotto «diretto».
    const clientIdGoogle = clientIdGaDalCookie(req.headers.get('cookie'));
    const variantiDelBrowser = variantiDaiCookie(req.headers.get('cookie'));
    // R163 — la chiave del checkout arrivata dal browser, ripulita: e' un dato
    // che viene da fuori e finisce come etichetta in un evento.
    const chiaveDeiConti = chiaveCheckoutValida(body.checkoutId);
    // Fuori dalla risposta: la persona non deve aspettare una misura.
    const misure = (async () => {
      await collegaConsensiAnonimi(admin, user.id, anonimiDelBrowser);
      // Il consenso si legge UNA volta, non una per ordine: e' la stessa persona.
      const consensoAnalytics = await analyticsConsentita(admin, user.id);
      await Promise.all(
        comunicazioni.map((c) =>
          contaAcquisto({
            consensoAnalytics,
            orderId: c.orderId,
            buyerId: user.id,
            totalCents: c.totalCents,
            paymentMethod: 'cod',
            sellerId: c.sellerId,
            gaClientId: clientIdGoogle,
          // 22/8/2026 — LO STESSO CARRELLO PRENDEVA IDENTIFICATIVI DIVERSI.
          //
          // Senza la chiave del tentativo qui si ripiegava sull'id DELL'ORDINE:
          // un carrello da due negozi genera due ordini, quindi due
          // identificativi diversi per la stessa spesa. Nei conti quella
          // diventava due persone che comprano una volta invece di una persona
          // che compra da due negozi — e lo scontrino medio ne usciva
          // dimezzato.
          //
          // `chiaveCarrello` e' una sola per richiesta: o quella mandata dal
          // browser, o una generata qui. Tutti gli ordini nati da questo invio
          // portano quella.
          //
          // 30/8/2026 (R163) — Se il browser manda la chiave del checkout, e'
          // quella che vince: e' la stessa che ha viaggiato con
          // `checkout_started`, e senza di lei i due capi del funnel non si
          // ricuciono. `chiaveCarrello` resta il ripiego (client vecchi).
            checkoutId: chiaveDeiConti ?? chiaveCarrello,
            // 27/8/2026 (R165) — Il gruppo dell'esperimento viaggia con
            // l'acquisto. Prima viveva solo nel browser (super-property di
            // PostHog) e l'evento che conta parte da qui: per sapere se la
            // variante B vendeva di piu' bisognava ricucire le persone a mano.
            varianti: variantiDelBrowser,
          }),
        ),
      );
    });
    dopoLaRisposta(misure, 'misura acquisto in contanti');

    // NB: il coupon è già stato claimato atomicamente sopra (claim_coupon, fix #36).
    // Non chiamiamo più increment_coupon_usage qui.

    // #172 — Si registra il tentativo: se la stessa chiave torna (doppio clic,
    // rete che ritenta), la prossima volta si esce subito con questi ordini.
    if (chiaveTentativo && createdOrderIds.length > 0) {
      // La riga esiste gia' dall'inizio (rivendicata): qui si riempie con gli
      // ordini veri, cosi' un invio ripetuto li ritrova invece di ricrearli.
      //
      // 28/10/2026 — Non piu' «se ci riesco». Questa riga e' la prova su cui si
      // regge il riconoscimento del secondo invio: si riprova, e se non passa
      // scatta l'allarme con gli ordini e la cifra. La risposta resta «fatto»
      // perche' gli ordini ESISTONO: dire «errore» farebbe ritoccare «Ordina».
      // Il doppione lo ferma comunque il controllo sugli ordini veri, sopra,
      // nel ramo della chiave abbandonata.
      let errChiave: { message: string } | null = null;
      for (let prova = 0; prova < SCRITTURE_DELLA_PROVA; prova++) {
        // 5/11/2026 — Un update che non trova la riga risponde senza errore: le righe si fanno
        // contare, e zero righe toccate valgono come una prova non scritta (scatta l'allarme).
        const { count: toccate, error } = await admin
          .from('cod_checkout_attempts')
          .update({ order_ids: ordiniCreati }, { count: 'exact' })
          .eq('chiave', chiaveTentativo)
          .eq('user_id', user.id);
        errChiave = error ?? (toccate === 0 ? { message: 'nessuna riga del tentativo toccata' } : null);
        if (!errChiave) break;
        if (prova < SCRITTURE_DELLA_PROVA - 1) await new Promise((r) => setTimeout(r, 150));
      }
      if (errChiave) {
        logger.error('[cod] prova del tentativo NON scritta: ordini nati senza la riga che ferma il doppione', {
          chiave: chiaveTentativo,
          userId: user.id,
          ordini: createdOrderIds,
          totaleCents: ordiniCreati.reduce((s, o) => s + o.totalCents, 0),
          message: errChiave.message,
        });
      }
    }

    // 5/11/2026 — Senza chiave del browser (app vecchie) nessuna riga legava gli ordini dello stesso
    // carrello: il freno della veloce (lib/ordini/veloce-non-confermata.ts, ordiniDelCarrello) li
    // trattava uno per uno, spostava solo il negozio che non aveva confermato e diceva al cliente un
    // «alla porta paghi» con una parte sola. Con due o più negozi si scrive la riga del carrello con la
    // chiave generata qui: serve solo a ritrovare il carrello, non a riconoscere un secondo invio.
    if (!chiaveTentativo && createdOrderIds.length > 1) {
      const { error: errCarrello } = await admin
        .from('cod_checkout_attempts')
        .insert({ chiave: chiaveCarrello, user_id: user.id, order_ids: ordiniCreati });
      if (errCarrello) {
        logger.warn('[cod] riga del carrello senza chiave non scritta: il freno vedrà gli ordini uno per uno', {
          chiave: chiaveCarrello, ordini: createdOrderIds, message: errCarrello.message,
        });
      }
    }

    // 22/8/2026 — al contratto: `{ ok: true, data: { … } }`, come ogni altra
    // rotta. Qui rispondeva un oggetto nudo, senza `ok` e senza `data`.
    return apiSuccess({ orderIds: createdOrderIds, ordini: ordiniCreati });
  },
));
