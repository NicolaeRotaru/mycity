import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sendEmail } from '@/lib/email/client';
import { getAdminSupabase } from '@/lib/supabase/server';
import { preparaEmailCicloDiVita, TEMPLATE_DI_SERVIZIO } from '@/lib/email/templates';
import { withCronAuth } from '@/lib/api/middleware';
import { chiamataDelCalendarioFerma, rispostaDelFermo } from '@/lib/cron/fermo-dei-lavori';
import { ApiErrors } from '@/lib/api/responses';
import { logger } from '@/lib/logger';
import { EMAIL_PER_GIRO } from '@/lib/email/ritmo-della-coda';
import { controllaPostaDegliOrdini } from '@/lib/email/sentinella-posta-ordini';

/**
 * Cron endpoint per inviare email lifecycle dalla queue.
 *
 * Esperti senior consultati:
 * - CRM Manager: "Lifecycle automatico = retention non-bruciante. Welcome /
 *   tutorial / re-engagement / win-back tutti via DB-driven queue."
 * - SRE: "Idempotent. Limit 50/run per evitare timeout serverless. Lock-free
 *   via UPDATE … RETURNING (atomic claim)."
 * - Trust & Safety: "Authorization via CRON_SECRET header. Service role only."
 *
 * Cadenza: ogni 10 minuti. Chi la fa partire sta in `vercel.json` → `crons`.
 * A mano si chiama così:
 *   curl -H "Authorization: Bearer $CRON_SECRET" https://yoursite/api/cron/send-emails
 */

export const runtime = 'nodejs';



/**
 * 27/8/2026 (R007) — I TEMPLATE NON VIVONO PIU' QUI DENTRO.
 *
 * Erano sei, scritti a mano in questo file: `<p>` nudi, senza intestazione col
 * marchio e senza piede, e il benvenuto ci interpolava dentro il nome
 * dell'utente senza nessun filtro. Erano un secondo elenco parallelo a
 * `lib/email/templates.ts`, che invece aveva gia' impaginazione comune e
 * filtro — e siccome e' questo giro a spedire il benvenuto, il messaggio che la
 * gente riceveva davvero era quello scritto peggio.
 *
 * Adesso li prepara `preparaEmailCicloDiVita`, che sta con tutti gli altri.
 */

// Quali messaggi sono di servizio e quali sono marketing lo dice il file dei
// template: e' li' che se ne aggiunge uno, quindi e' li' che ci si ricorda di
// dichiararne la natura. Qui c'era un elenco a mano con dentro due nomi, e i
// due messaggi d'ordine aggiunti il 30/8 (R007) sarebbero finiti fra le
// promozioni: chi ha detto no alle offerte avrebbe smesso di sapere quando la
// sua spesa e' pronta.

/**
 * Segna una riga come annullata e, se la scrittura non riesce, lo dice. Senza
 * questo, una riga che non si riesce ad annullare torna nel giro dopo e prova a
 * partire di nuovo — in silenzio.
 */
async function annullaRiga(
  // Onda 3 (R11-001, cucitura B) — I client di questo file erano `any` o `{ from: (t) => any }`:
  // adesso la parte del client di servizio che serve, coi tipi di Supabase.
  supa: Pick<SupabaseClient, 'from'>,
  id: unknown,
  motivo?: string,
): Promise<void> {
  const { error } = await supa
    .from('email_queue')
    .update(
      motivo
        ? { cancelled_at: new Date().toISOString(), claimed_at: null, last_error: motivo.slice(0, 500) }
        : { cancelled_at: new Date().toISOString() },
    )
    .eq('id', id);
  if (error) {
    logger.error('[cron] riga di posta non annullata: tornera nel prossimo giro', {
      id, message: error.message,
    });
  }
}

/**
 * 27/10/2026 — UN GUASTO DI CONFIGURAZIONE NON E' UN TENTATIVO.
 *
 * Quando manca la chiave di Resend o il mittente, `sendEmail` risponde
 * «saltata». Il giro la contava come un invio fallito: un tentativo in piu' e
 * un rinvio crescente, e al quinto (circa tredici ore) la riga veniva annullata
 * per sempre, col motivo vero perso («invio fallito»). Il giorno in cui si
 * accende il database prima della posta, si buttavano cosi' tutti i benvenuti.
 * Lo stesso per un errore di un attimo nel leggere l'indirizzo: la riga si
 * annullava subito.
 *
 * Adesso la riga si RILASCIA: niente tentativo, niente annullo, e il motivo
 * vero scritto in `last_error`. Riparte da sola quando la posta e' pronta.
 *
 * E SI METTE IN FONDO ALLA FILA (collaudo dell'ondata 3). La prima versione
 * lasciava `send_at` com'era, per farla vedere all'allarme della coda
 * arretrata. Ma `claim_pending_emails` prende le righe in ordine di `send_at`
 * (migrazione 150): una riga rilasciata col suo `send_at` vecchio tornava in
 * TESTA al giro dopo. Se a saltare e' solo il marketing (manca
 * UNSUBSCRIBE_SECRET: le promo saltano, le transazionali partono), quindici
 * promo scadute occupavano ogni giro tutti i posti, e il benvenuto, «ordine
 * pronto» e «consegnato» non partivano piu'. Lo stesso per un indirizzo che
 * non si riesce a leggere: una riga sola ferma davanti a tutte.
 *
 * Il rinvio e' fisso, non cresce: non e' un tentativo. Mezz'ora tiene la riga
 * dietro a tutta la posta gia' scaduta, e una volta messa a posto la chiave la
 * coda riparte entro tre giri. Chi deve accorgersi della chiave mancante la
 * vede dal semaforo /api/health (guarda RESEND_API_KEY, RESEND_FROM e
 * UNSUBSCRIBE_SECRET), dal `last_error` della riga e dal log qui sotto: non
 * dall'allarme della coda arretrata, che una riga rinviata non la conta.
 */
const RINVIO_SENZA_TENTATIVO_MIN = 30;

async function rilasciaRiga(
  supa: Parameters<typeof annullaRiga>[0],
  id: unknown,
  motivo: string,
): Promise<void> {
  const { error } = await supa
    .from('email_queue')
    .update({
      claimed_at: null,
      last_error: motivo.slice(0, 500),
      send_at: new Date(Date.now() + RINVIO_SENZA_TENTATIVO_MIN * 60_000).toISOString(),
    })
    .eq('id', id);
  if (error) {
    logger.error('[cron] riga di posta non rilasciata: tornera dopo la prenotazione di 15 minuti', {
      id, message: error.message,
    });
  }
}

/**
 * 31/10/2026 — UNA RIGA FERMA DA MESI NON PARTE IL GIORNO IN CUI SI ACCENDE LA POSTA.
 *
 * La coda non aveva un limite verso il passato: `claim_pending_emails` prende
 * ogni riga con `send_at` gia' passato, dalla piu' vecchia. Con la posta spenta
 * (chiave Resend o UNSUBSCRIBE_SECRET mancanti) le righe vengono rinviate di
 * mezz'ora a ogni giro, senza tetto: il giorno dell'accensione sarebbero partiti
 * insieme benvenuti di persone iscritte a giugno, «il tuo ordine e' pronto» per
 * spese ritirate da settimane, promozioni e «ci manchi» scaduti.
 *
 * La scadenza la scrive il database quando la riga nasce (`scade_at`,
 * migrazione 165: l'ora prevista piu' tre giorni) e non si sposta quando la
 * riga viene rinviata. Qui si guarda soltanto: passata la scadenza la riga si
 * chiude col motivo, senza spedire. Una riga senza `scade_at` (la funzione del
 * database non ancora aggiornata) ha la scadenza calcolata in `processBatch` (5/11/2026).
 */
/** Il ritardo con cui la migrazione 033 mette in coda i modelli programmati (gli altri partono subito). */
const RITARDO_PREVISTO_GIORNI: Record<string, number> = {
  tutorial_day2: 2,
  first_order_promo: 5,
  reengagement_14d: 14,
  winback_60d: 60,
};

/** Quanto vale una riga dopo l'ora prevista: la regola della 165, la stessa qui sotto senza la 165. */
const GIORNO_MS = 86_400_000;
const VALIDITA_MS = 3 * GIORNO_MS;

function scaduta(row: { scade_at?: string | null }): boolean {
  if (!row.scade_at) return false;
  const quando = Date.parse(row.scade_at);
  return Number.isFinite(quando) && quando <= Date.now();
}

const MOTIVO_SCADUTA = 'scaduta: non partita entro la scadenza (scade_at)';

/**
 * 13/11/2026 (R22-002) — LE SCADUTE SI CHIUDONO TUTTE INSIEME, PRIMA DI PRENDERE IL GIRO.
 *
 * `claim_pending_emails` (migrazione 165) prende le righe in ordine di `send_at` e non guarda
 * `scade_at`: le scadute si chiudevano solo dopo essere state prese, una per uno dei quindici
 * posti del giro. Il giorno della riaccensione, con cento scadute in coda, «il tuo ordine è
 * pronto» partiva al settimo giro, un'ora dopo. Qui si chiudono in blocco, col motivo, prima
 * della presa; quelle prenotate da un giro in corso le lascia a lui (le controlla `scaduta`).
 *
 * 14/11/2026 (R22-002, giro di correzione) — SENZA LA 165 SI CHIUDONO COL CALCOLO.
 *
 * Nel database vero la 165 non c'e': la chiusura su `scade_at` cadeva, e le scadute tornavano a
 * occupare i quindici posti del giro (collaudo: sent=0, scadute=15, la fresca ferma). Adesso, se la
 * chiusura su `scade_at` cade, le scadute si chiudono in blocco con la stessa regola che `processBatch`
 * usa riga per riga senza la 165: riga mai rinviata, `send_at` + 3 giorni; riga gia' rinviata (ha
 * `last_error`), nascita + ritardo previsto del modello + 3 giorni. Una riga che il giro riga per riga
 * terrebbe aperta qui non si chiude. Solo se cade anche questo si torna alla chiusura una per una.
 */
async function chiudiLeScaduteInBlocco(supa: Pick<SupabaseClient, 'from'>): Promise<number> {
  const adesso = new Date();
  const prenotazioneScaduta = new Date(adesso.getTime() - 15 * 60_000).toISOString();
  const valori = { cancelled_at: adesso.toISOString(), claimed_at: null, last_error: MOTIVO_SCADUTA };
  /** La chiusura in costruzione: le righe aperte (né spedite né annullate) della coda. */
  const aperte = () => supa.from('email_queue').update(valori).is('sent_at', null).is('cancelled_at', null);
  /** Un filtro aggiunto alla chiusura: i filtri di Supabase restituiscono la stessa richiesta. */
  type Filtro = (q: ReturnType<typeof aperte>) => ReturnType<typeof aperte>;
  const libere: Filtro[] = [
    (q) => q.is('claimed_at', null),
    (q) => q.lt('claimed_at', prenotazioneScaduta),
  ];
  let chiuse = 0;
  /** Chiude le righe aperte e libere che ognuna delle `scelte` riconosce scadute. Un errore cade a chi chiama. */
  const chiudi = async (scelte: Filtro[]): Promise<void> => {
    for (const scelta of scelte) {
      for (const libera of libere) {
        const { data, error } = await scelta(libera(aperte())).select('id');
        if (error) {
          throw Object.assign(new Error(String((error as { message?: unknown }).message ?? error)), {
            code: (error as { code?: unknown }).code,
          });
        }
        chiuse += Array.isArray(data) ? data.length : 0;
      }
    }
  };
  try {
    await chiudi([(q) => q.lte('scade_at', adesso.toISOString())]);
    return chiuse;
  } catch (e) {
    // Senza la 165 (colonna assente, 42703) e' lo stato atteso: basta una riga d'informazione. Ogni altro
    // errore (un timeout, un permesso) con la 165 al suo posto resta un avviso, come prima.
    const message = e instanceof Error ? e.message : String(e);
    const colonnaAssente = (e as { code?: unknown })?.code === '42703' || /scade_at.*does not exist/i.test(message);
    (colonnaAssente ? logger.info : logger.warn)('[cron] chiusura su scade_at non riuscita: le scadute si chiudono in blocco col calcolo', {
      message,
    });
  }
  // Senza la 165: la regola di `processBatch` («SENZA LA 165 LA SCADENZA SI CALCOLA QUI»).
  const natePrimaDi = (ritardoGiorni: number) =>
    new Date(adesso.getTime() - VALIDITA_MS - ritardoGiorni * GIORNO_MS).toISOString();
  const conRitardo = Object.keys(RITARDO_PREVISTO_GIORNI);
  // «Gia' rinviata» come in `processBatch`: `last_error` non vuoto. Nullo o vuoto vuol dire mai rinviata.
  const rinviata: Filtro = (q) => q.not('last_error', 'is', null).neq('last_error', '');
  try {
    await chiudi([
      (q) => q.is('last_error', null).lte('send_at', natePrimaDi(0)),
      (q) => q.eq('last_error', '').lte('send_at', natePrimaDi(0)),
      ...conRitardo.map((modello): Filtro => (q) =>
        rinviata(q).eq('template', modello).lte('created_at', natePrimaDi(RITARDO_PREVISTO_GIORNI[modello]))),
      (q) => rinviata(q).not('template', 'in', `(${conRitardo.join(',')})`).lte('created_at', natePrimaDi(0)),
    ]);
  } catch (e) {
    logger.warn('[cron] scadute non chiuse in blocco: si chiudono una per una quando il giro le prende', {
      message: e instanceof Error ? e.message : String(e),
    });
  }
  return chiuse;
}

/** Il modello delle righe messe in coda da lib/email/client.ts quando un invio diretto non parte (stesso nome). */
const POSTA_RIMANDATA = 'posta_rimandata';

/** Oggetto e corpo di un messaggio rimandato; senza tutti e due la riga non ha niente da spedire. */
function messaggioRimandato(dati: Record<string, unknown>): { subject: string; html: string; text?: string } | null {
  if (typeof dati.subject !== 'string' || !dati.subject || typeof dati.html !== 'string' || !dati.html) return null;
  return { subject: dati.subject, html: dati.html, ...(typeof dati.text === 'string' ? { text: dati.text } : {}) };
}

/**
 * 4/12/2026 — IL «NUOVO ORDINE» RIMESSO IN CODA NON PARTE PER UN ORDINE ANNULLATO.
 *
 * Una riga `posta_rimandata` vive fino a tre giorni (`scade_at`): se intanto l'ordine viene annullato,
 * il negozio riceveva lo stesso «Nuovo ordine» e preparava una spesa che nessuno ritira. Chi mette in
 * coda un messaggio che vale solo per un ordine vivo scrive l'id dell'ordine nella riga, sotto questa
 * chiave; il giro legge lo stato prima di spedire e, se l'ordine è CANCELED, chiude la riga col motivo,
 * come le altre righe che non hanno più niente da dire. Le righe senza la chiave (un rimborso, un reso,
 * che riguardano proprio un ordine annullato) partono come prima.
 */
const ORDINE_DELLA_RIGA = 'soloSeOrdineNonAnnullato';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** L'ordine a cui è legata una riga rimandata, se chi l'ha messa in coda l'ha scritto. */
function ordineDellaRiga(row: { template: string; metadata?: Record<string, unknown> | null }): string | null {
  if (row.template !== POSTA_RIMANDATA) return null;
  const dati = row.metadata ?? {};
  const id = dati[ORDINE_DELLA_RIGA];
  if (typeof id === 'string' && UUID.test(id)) return id;
  // R03-016 — Chi mette in coda (lib/email/client.ts, webhook di Stripe) non scrive la chiave: l'ordine si
  // riconosce da quello che la riga già contiene. Il «Nuovo ordine» al negozio (newOrderSellerTemplate) ha
  // l'oggetto «Nuovo ordine — …» e nel corpo il link /seller/orders/<id>: solo con tutti e due.
  if (typeof dati.subject === 'string' && dati.subject.startsWith('Nuovo ordine —') && typeof dati.html === 'string') {
    const m = /\/seller\/orders\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?![0-9a-z-])/i.exec(dati.html);
    if (m) return m[1];
  }
  return null;
}

/**
 * 31/10/2026 — UN ACCOUNT CHE NON ESISTE PIU' NON E' UN ERRORE DI UN ATTIMO.
 *
 * Quando un account si cancella (lib/account/cancellazione.ts) l'utente sparisce
 * dall'autenticazione ma il profilo resta, anonimizzato: le sue righe in coda
 * restano. L'autenticazione risponde 404 «user_not_found», e il giro lo trattava
 * come un guasto passeggero: rilasciava la riga e la riprendeva ogni mezz'ora,
 * per sempre. Qui la persona non c'e': la riga si chiude.
 */
function personaInesistente(errore: unknown): boolean {
  if (!errore || typeof errore !== 'object') return false;
  const e = errore as { status?: unknown; code?: unknown };
  return e.status === 404 || e.code === 'user_not_found';
}

const handler = withCronAuth(async (req): Promise<NextResponse> => {
  // 31/10/2026 — Il fermo dei lavori a orario: dopo il segreto, prima di tutto il resto (lib/cron/fermo-dei-lavori.ts).
  if (chiamataDelCalendarioFerma(req)) return rispostaDelFermo();
  // 28/11/2026 (onda 3, R06-007) — Il client di servizio è quello di tutti (`getAdminSupabase`): qui se ne
  // creava uno suo a ogni giro, coi suoi timer e la sua coda di connessioni (#245). Senza la chiave di
  // servizio la risposta resta 503 «non configurato», come prima.
  let supa: ReturnType<typeof getAdminSupabase>;
  try { supa = getAdminSupabase(); } catch (e) {
    return ApiErrors.unavailable(e instanceof Error ? e.message : 'config error');
  }

  // 0) R22-002 — Le scadute escono dalla fila prima della presa (vedi `chiudiLeScaduteInBlocco`).
  const scaduteInBlocco = await chiudiLeScaduteInBlocco(supa);

  // 1) Claim batch (atomic UPDATE … RETURNING per evitare double-send)
  /**
   * 22/8/2026 — CINQUANTA EMAIL IN QUINDICI MINUTI DI PRENOTAZIONE.
   *
   * La prenotazione di una riga scade dopo quindici minuti (migrazione 085).
   * Questo giro ne prendeva cinquanta e le lavorava in fila, ognuna con quattro
   * viaggi al database piu' la chiamata al servizio di posta: sulle ultime la
   * prenotazione poteva essere gia' scaduta, e un secondo giro partito nel
   * frattempo rimandava la stessa email. La stessa persona riceveva due volte
   * lo stesso messaggio, e il registro ne segnava uno.
   *
   * Quindici bastano per il volume di oggi e stanno larghe dentro la finestra.
   * Le altre non si perdono: restano in coda per il giro dopo.
   */
  const { data: batch, error: claimErr } = await supa.rpc('claim_pending_emails', { p_max: EMAIL_PER_GIRO });
  if (claimErr) {
    // 🟠-11: NIENTE fallback "select senza claim" — in multi-istanza due run
    // sovrapposti invierebbero la stessa email due volte. Meglio fallire e
    // ritentare al giro successivo (il claim atomico è l'unico path sicuro).
    logger.error('[cron] claim_pending_emails fallita', { message: claimErr.message });
    return ApiErrors.unavailable('Email queue claim non disponibile');
  }

  /**
   * 31/8/2026 (R193) — UN GIRO CHE TORNA PIENO E UNO CHE SVUOTA LA CODA
   * SCRIVEVANO LA STESSA IDENTICA RIGA.
   *
   * Quindici spedite con la coda vuota dietro e quindici spedite con
   * trecento ancora in attesa finivano tutte e due in «sent: 15». Chi apre i
   * log alle tre di notte vede lo stesso numero nei due casi, e il primo
   * segnale di ritardo arriva solo mezz'ora dopo, dall'allarme, e solo se i
   * messaggi in ritardo sono almeno cinquanta.
   *
   * Non e' un errore — dopo una punta di iscrizioni un giro pieno e' normale —
   * quindi resta un avviso. Ma e' il posto piu' presto in cui il ritardo si
   * vede, ed e' la riga che il runbook (§6-bis) dice di cercare.
   */
  if ((batch ?? []).length >= EMAIL_PER_GIRO) {
    logger.warn('[cron] coda email piena: presi tutti i messaggi che un giro puo prendere, altri restano in attesa', {
      presiInQuestoGiro: EMAIL_PER_GIRO,
    });
  }

  // 1/11/2026 — Con il trigger della migrazione 150 assente la coda resta vuota e
  // questo giro risponde «sent: 0» come in un giorno senza ordini. Il controllo
  // lo dice ad alta voce (lib/email/sentinella-posta-ordini.ts) e non ferma mai il giro.
  const postaOrdini = await controllaPostaDegliOrdini(supa);

  return await processBatch(supa, (batch ?? []) as RigaDellaCoda[], {
    postaOrdini: postaOrdini.stato,
    ...(scaduteInBlocco > 0 ? { scaduteInBlocco } : {}),
  });
});

export const GET = handler;
export const POST = handler;

/** Una riga della coda come la restituisce `claim_pending_emails`. */
type RigaDellaCoda = {
  id: string;
  user_id: string;
  template: string;
  attempts?: number;
  /**
   * 30/8/2026 (R007) — I dati della riga: numero d'ordine, totale, indirizzo e
   * codice di ritiro. La funzione del database non li restituiva (migrazione
   * 150), quindi «ordine pronto» e «ordine consegnato» non avrebbero avuto
   * niente da dire.
   */
  metadata?: Record<string, unknown> | null;
  /** 31/10/2026 — Quando la riga smette di valere (migrazione 165). */
  scade_at?: string | null;
};

// Onda 3 (R11-001, cucitura B) — Era `supa: any` («tipo Supabase troppo restrittivo senza Database
// type»): il client di servizio è un SupabaseClient senza schema, e qui serve solo la sua parte che
// legge le tabelle e gli utenti di Supabase Auth.
async function processBatch(
  supa: Pick<SupabaseClient, 'from' | 'auth'>,
  batch: RigaDellaCoda[],
  extra: Record<string, unknown> = {},
): Promise<NextResponse> {
  let sent = 0, skipped = 0, errors = 0, rinviate = 0, scadute = 0, tentativiNonScritti = 0;

  /**
   * 22/8/2026 — QUATTRO VIAGGI AL DATABASE PER OGNI EMAIL SPEDITA.
   *
   * Il ciclo faceva tutto in fila, riga per riga: leggi il profilo, leggi
   * l'indirizzo dall'autenticazione, spedisci, scrivi l'esito. Con quindici
   * email sono sessanta viaggi in sequenza, ognuno con la sua attesa — e la
   * prenotazione delle righe scade dopo quindici minuti.
   *
   * I profili si leggono tutti insieme, una volta. Non tocco il turno atomico
   * di `claim_pending_emails`: e' quello che impedisce il doppio invio quando
   * due istanze girano insieme, ed e' l'unica strada sicura.
   */
  const profili = new Map<string, { full_name?: string | null; email_marketing?: boolean | null }>();
  const idPersone = [...new Set(batch.map((r) => r.user_id))];
  /**
   * 31/10/2026 — SE I PROFILI NON SI LEGGONO, IL CONSENSO NON SI SA.
   *
   * L'errore della lettura non si guardava: con un timeout la mappa restava
   * vuota, ogni riga di marketing risultava «senza consenso» e veniva annullata
   * per sempre. Un consenso che non si e' riusciti a leggere non e' un no: le
   * righe di marketing si rilasciano e si riprovano, quelle di servizio partono.
   */
  let consensoIgnoto: string | null = null;
  if (idPersone.length > 0) {
    const { data: righeProfilo, error: errProfili } = await supa
      .from('profiles')
      .select('id, full_name, email_marketing')
      .in('id', idPersone);
    if (errProfili) {
      consensoIgnoto = String((errProfili as { message?: unknown }).message ?? errProfili);
      logger.error('[cron] profili non letti: il marketing di questo giro si rimanda', { message: consensoIgnoto });
    }
    for (const p of (righeProfilo ?? []) as Array<{ id: string; full_name: string | null; email_marketing: boolean | null }>) {
      profili.set(p.id, p);
    }
  }

  /**
   * 5/11/2026 — SENZA LA 165 LA SCADENZA SI CALCOLA QUI.
   *
   * Nel database vero la colonna `scade_at` non c'e' ancora (la migrazione 165 non e' applicata) e
   * `claim_pending_emails` e' quella vecchia: ogni riga arrivava senza scadenza e «si comportava
   * come prima», cioe' partiva. Il giorno dell'accensione della posta sarebbero partite insieme le
   * email ferme da mesi. Per le righe senza `scade_at` la scadenza si ricava con la stessa regola
   * della 165 (riga mai rinviata: send_at + 3 giorni; riga gia' rinviata: created_at + 3 giorni).
   * Se nemmeno questo si legge, la riga si comporta come prima (e il registro lo dice).
   */
  const senzaScadenza = batch.filter((r) => !r.scade_at).map((r) => r.id);
  if (senzaScadenza.length > 0) {
    try {
      const { data: righeCoda, error: errCoda } = await supa
        .from('email_queue')
        .select('id, created_at, send_at, last_error')
        .in('id', senzaScadenza);
      if (errCoda) throw new Error(String((errCoda as { message?: unknown }).message ?? errCoda));
      const perId = new Map<string, { created_at?: string | null; send_at?: string | null; last_error?: string | null }>();
      for (const r of (righeCoda ?? []) as Array<{ id: string; created_at?: string | null; send_at?: string | null; last_error?: string | null }>) {
        perId.set(r.id, r);
      }
      for (const row of batch) {
        const r = row.scade_at ? undefined : perId.get(row.id);
        // Riga già rinviata: send_at si è spostato, quindi si parte dalla nascita PIÙ il ritardo
        // previsto per quel modello (migrazione 033: la guida a 2 giorni, il «ci manchi» a 60…), non
        // dalla nascita nuda, che chiuderebbe le email programmate più avanti al primo intoppo.
        const quando = r
          ? r.last_error
            ? Date.parse(String(r.created_at)) + (RITARDO_PREVISTO_GIORNI[row.template] ?? 0) * GIORNO_MS
            : Date.parse(String(r.send_at))
          : NaN;
        if (Number.isFinite(quando)) row.scade_at = new Date(quando + VALIDITA_MS).toISOString();
      }
    } catch (e) {
      logger.warn('[cron] scadenza delle righe non calcolata: si comportano come prima', {
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }

  // 4/12/2026 — Lo stato degli ordini a cui sono legate le righe rimandate, letto una volta (vedi
  // `ORDINE_DELLA_RIGA`). Se la lettura cade, quelle righe si rilasciano e si riprovano: un ordine di
  // cui non si sa lo stato non è un ordine vivo.
  const ordiniDelleRighe = [...new Set(batch.map(ordineDellaRiga).filter((id): id is string => id !== null))];
  const ordiniAnnullati = new Set<string>();
  let statoOrdiniIgnoto: string | null = null;
  if (ordiniDelleRighe.length > 0) {
    const { data: righeOrdine, error: errOrdini } = await supa
      .from('orders')
      .select('id, delivery_status')
      .in('id', ordiniDelleRighe);
    if (errOrdini) {
      statoOrdiniIgnoto = String((errOrdini as { message?: unknown }).message ?? errOrdini);
      logger.error('[cron] stato degli ordini non letto: la posta rimandata legata a un ordine si rimanda', { message: statoOrdiniIgnoto });
    }
    for (const o of (righeOrdine ?? []) as Array<{ id: string; delivery_status: string | null }>) {
      if (o.delivery_status === 'CANCELED') ordiniAnnullati.add(o.id);
    }
  }

  for (const row of batch) {
    if (scaduta(row)) {
      skipped++;
      scadute++;
      await annullaRiga(supa, row.id, MOTIVO_SCADUTA);
      continue;
    }
    const userProfile = profili.get(row.user_id) ?? null;
    // Il nome di battesimo: lo scrive la persona nel proprio profilo, quindi e'
    // testo di un altro, e il template lo filtra prima di metterlo nell'HTML.
    const dati = (row.metadata ?? {}) as Record<string, unknown>;
    // 27/11/2026 (R03-002) — Un messaggio di servizio già pronto che l'invio diretto non è riuscito a
    // spedire («Nuovo ordine» al negozio, il rimborso che chiede l'IBAN): lo mette qui
    // lib/email/client.ts (`rimandaA`), con oggetto e corpo nella riga.
    const rimandata = row.template === POSTA_RIMANDATA;
    const messaggio = rimandata ? messaggioRimandato(dati) : preparaEmailCicloDiVita(row.template, {
      name: userProfile?.full_name?.split(' ')[0],
      // R007 — I dati della riga arrivano al template. Prima passava solo il
      // nome: bastava per il benvenuto, e lasciava muti i due messaggi d'ordine.
      orderId: typeof dati.orderId === 'string' ? dati.orderId : null,
      pickupInStore: dati.pickupInStore === true,
      storeName: typeof dati.storeName === 'string' ? dati.storeName : null,
      storeAddress: typeof dati.storeAddress === 'string' ? dati.storeAddress : null,
      pickupCode: typeof dati.pickupCode === 'string' ? dati.pickupCode : null,
      totalEuro: typeof dati.totalEuro === 'number' ? dati.totalEuro : Number(dati.totalEuro ?? 0),
    });
    if (!messaggio) {
      skipped++;
      if (rimandata) {
        // R03-002 (giro 2) — Una riga rimandata senza oggetto o corpo (metadata non letto: un
        // claim_pending_emails vecchio, senza la colonna) si annulla, ma dicendolo: era un'email persa.
        const motivo = 'posta rimandata senza oggetto o corpo nella riga (metadata non letto: claim_pending_emails senza la colonna?)';
        logger.error('[cron] posta rimandata annullata: la riga non porta il messaggio', { id: row.id, userId: row.user_id, motivo });
        await annullaRiga(supa, row.id, motivo);
      } else {
        await annullaRiga(supa, row.id);
      }
      continue;
    }
    const ordine = ordineDellaRiga(row);
    if (ordine && statoOrdiniIgnoto !== null) {
      rinviate++;
      await rilasciaRiga(supa, row.id, `stato dell'ordine non letto: ${statoOrdiniIgnoto}`);
      continue;
    }
    if (ordine && ordiniAnnullati.has(ordine)) {
      skipped++;
      await annullaRiga(supa, row.id, `ordine annullato prima dell'invio: messaggio non piu valido (ordine ${ordine})`);
      continue;
    }
    // Benvenuto, tutorial e i due messaggi d'ordine partono sempre: sono
    // servizio. Gli altri (promo / re-engagement / win-back) sono marketing →
    // solo con consenso.
    const isMarketing = !rimandata && !TEMPLATE_DI_SERVIZIO.has(row.template);
    if (isMarketing && consensoIgnoto !== null) {
      rinviate++;
      await rilasciaRiga(supa, row.id, `consenso non letto: ${consensoIgnoto}`);
      continue;
    }
    if (isMarketing && !userProfile?.email_marketing) {
      skipped++;
      await annullaRiga(supa, row.id);
      continue;
    }
    // 27/10/2026 — Un errore nel leggere l'indirizzo non e' «persona senza
    // indirizzo»: la riga si rilascia e si riprova, non si butta.
    let lettura: { data: { user?: { email?: string | null } | null } | null; error: unknown };
    try {
      lettura = await supa.auth.admin.getUserById(row.user_id);
    } catch (e) {
      lettura = { data: null, error: e };
    }
    if (lettura.error && personaInesistente(lettura.error)) {
      skipped++;
      await annullaRiga(supa, row.id, 'account non piu esistente: niente da spedire');
      continue;
    }
    if (lettura.error) {
      rinviate++;
      const perche = lettura.error instanceof Error
        ? lettura.error.message
        : String((lettura.error as { message?: unknown }).message ?? lettura.error);
      await rilasciaRiga(supa, row.id, `indirizzo non letto: ${perche}`);
      continue;
    }
    const email = lettura.data?.user?.email;
    if (!email) {
      skipped++;
      await annullaRiga(supa, row.id);
      continue;
    }
    const res = await sendEmail({
      to: email,
      subject: messaggio.subject,
      html: messaggio.html,
      text: messaggio.text,
      ...(rimandata && typeof dati.replyTo === 'string' ? { replyTo: dati.replyTo } : {}),
      /**
       * 6/9/2026 — CHI SPEDISCE DEVE DIRE CHE MESSAGGIO STA SPEDENDO.
       *
       * `sendEmail` sa gia' tenere il piede «annulla l'iscrizione» fuori dalle
       * email di servizio (27/8, R067), ma solo se glielo si dichiara: chi non
       * dichiara niente viene trattato come commerciale, di proposito. Questo
       * giro non lo dichiarava, e allora «ordine pronto» e «ordine consegnato»
       * — che sono avvisi sull'ordine di una persona — uscivano con il piede di
       * disiscrizione e con le due intestazioni che accendono il pulsante
       * «Annulla iscrizione» dentro Gmail.
       *
       * Chi lo premeva li' credeva di spegnere gli avvisi del suo ordine.
       * Invece spegneva `email_marketing` e `notif_promos` (migrazione 118): le
       * promozioni sparivano senza che le avesse rifiutate, e gli avvisi
       * dell'ordine continuavano ad arrivare lo stesso. Poi ci segnalava come
       * spam, e da li' in poi finiva nello spam la posta di tutti.
       *
       * La distinzione non la invento qui: e' la stessa riga sopra. Chi sta in
       * `TEMPLATE_DI_SERVIZIO` parte senza consenso commerciale ED e' di
       * servizio anche per il piede — un template nuovo dichiarato li' eredita
       * le due cose insieme, e non si puo' piu' sbagliarne una sola.
       */
      tipo: isMarketing ? 'marketing' : 'transazionale',
      tags: [{ name: 'template', value: row.template }],
      // 13/11/2026 (R22-001, R22-011) — Dopo un timeout la riga torna fra cinque minuti, ma la
      // prima email può essere già uscita: la chiave è la stessa a ogni tentativo della riga, e
      // Resend non spedisce due volte. Righe diverse hanno chiavi diverse.
      idempotencyKey: `email-queue/${row.id}`,
    });
    if ('ok' in res && res.ok) {
      sent++;
      // 22/8/2026 — L'ESITO DI QUESTA SCRITTURA NON SI GUARDAVA.
      // L'email e' USCITA. Se il registro non riesce a scriverlo, la riga resta
      // «da inviare» e il giro dopo la manda un'altra volta: la persona la
      // riceve due volte e noi non sappiamo nemmeno perche'. Non si ripara da
      // qui — il messaggio e' partito — ma va visto, non ingoiato.
      const { error: errSegno } = await supa
        .from('email_queue')
        .update({ sent_at: new Date().toISOString() }).eq('id', row.id);
      if (errSegno) {
        logger.error('[cron] EMAIL USCITA E NON REGISTRATA: il prossimo giro la rimanda', {
          id: row.id, template: row.template, message: errSegno.message,
        });
      }
    } else if ('skipped' in res && res.skipped) {
      // 27/10/2026 — Posta non configurata: si aspetta, non si consuma (vedi `rilasciaRiga`).
      rinviate++;
      logger.warn('[cron] posta non pronta: riga rimessa in attesa senza consumare tentativi', {
        id: row.id, template: row.template, motivo: res.reason,
      });
      await rilasciaRiga(supa, row.id, `posta non pronta: ${res.reason}`);
    } else {
      errors++;
      // 182 — Prima si rilasciava il claim e basta: nessun contatore, nessuna
      // resa. Un indirizzo che rimbalza veniva ritentato per sempre, e ogni
      // rimbalzo abbassa la reputazione del mittente — cioè fa finire nello
      // spam anche le conferme d'ordine di tutti gli altri.
      // Ora: si conta il tentativo, si scrive il motivo, si rimanda in avanti
      // con attesa crescente, e al quinto si smette e si dichiara annullata.
      const tentativi = (typeof row.attempts === 'number' ? row.attempts : 0) + 1;
      const motivo = 'error' in res && res.error ? String(res.error).slice(0, 500) : 'invio fallito';
      const MASSIMO = 5;
      // 5/11/2026 — L'esito della scrittura si legge: se cade, il tentativo non è contato e la
      // riga torna fra 15 minuti (prenotazione) senza attesa crescente. Lo si dice.
      const { error: errTentativo } = tentativi >= MASSIMO
        ? await supa.from('email_queue').update({
          claimed_at: null,
          attempts: tentativi,
          last_error: motivo,
          cancelled_at: new Date().toISOString(),
        }).eq('id', row.id)
        // Attesa crescente: 5, 25, 125, 625 minuti.
        : await supa.from('email_queue').update({
          claimed_at: null,
          attempts: tentativi,
          last_error: motivo,
          send_at: new Date(Date.now() + 5 ** tentativi * 60_000).toISOString(),
        }).eq('id', row.id);
      if (errTentativo) {
        tentativiNonScritti++;
        logger.error('[cron] tentativo di invio non registrato: la riga non conta il tentativo', {
          id: row.id, message: String((errTentativo as { message?: unknown }).message ?? errTentativo),
        });
      }
    }
  }
  return NextResponse.json({
    ok: true, sent, skipped, errors, rinviate, scadute, total: batch.length,
    ...(tentativiNonScritti > 0 ? { tentativiNonScritti } : {}),
    ...extra,
  });
}
