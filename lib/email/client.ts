import { createHash } from 'node:crypto';
import { Resend } from 'resend';
import { env } from '@/lib/env';
import { linkDisiscrizione, type AmbitoDisiscrizione } from '@/lib/email/unsubscribe';
import { logger } from '@/lib/logger';

let _resend: Resend | null = null;

function getResend(): Resend | null {
  if (_resend) return _resend;
  const key = env.resendKey();
  if (!key) return null;
  _resend = new Resend(key);
  return _resend;
}

/**
 * 27/8/2026 (R067) — A cosa serve il messaggio, in una parola.
 *
 * `transazionale` = qualcosa che la persona ha chiesto e sta aspettando:
 * conferma d'ordine, rimborso, gift card comprata, avviso al negozio, avviso
 * interno all'assistenza. Non porta il piede «annulla l'iscrizione».
 * `marketing` = comunicazione commerciale: porta sempre il modo di smettere, e
 * va DICHIARATA da chi la spedisce (vedi il ripiego qui sotto).
 */
export type TipoEmail = 'transazionale' | 'marketing';

export type SendEmailInput = {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  tags?: { name: string; value: string }[];
  /**
   * Ripiego: `transazionale`. Una email commerciale si dichiara con
   * `tipo: 'marketing'`; chi non dichiara niente spedisce un messaggio di
   * servizio, senza il piede «annulla l'iscrizione» e senza le intestazioni
   * che accendono il pulsante di Gmail.
   *
   * 15/10/2026 (R24) — Fino a ieri il ripiego era `marketing`, «per prudenza».
   * In pratica nessuna delle email d'ordine lo dichiarava: conferma al cliente
   * (carta e contanti), «nuovo ordine» al negozio, i due rimborsi, il buono
   * regalo a chi lo riceve e a chi lo compra. Uscivano tutte col tasto per
   * disiscriversi, e chi lo premeva sulla ricevuta spegneva le promozioni
   * (`email_marketing` e `notif_promos`, migrazione 118) credendo di spegnere
   * gli avvisi dell'ordine — poi gli avvisi arrivavano lo stesso, e ci segnava
   * come spam. Le email commerciali invece si contano sulle dita, e sono tutte
   * scritte apposta: chi ne scrive una sa di scriverla.
   */
  tipo?: TipoEmail;
  /**
   * 28/11/2026 (onda 3, R14-014) — DA COSA TOGLIE IL LINK «ANNULLA L'ISCRIZIONE» (solo `marketing`).
   *
   * Il link era firmato sempre con l'ambito 'marketing', e la funzione del database `disiscrivi`
   * (migrazione 118) con 'marketing' spegne solo le preferenze di un ACCOUNT: chi è iscritto alla
   * newsletter senza account cliccava, restava in lista e finiva su «non trovato». Il ripiego adesso è
   * 'newsletter', che toglie l'indirizzo dalla lista E spegne le promozioni dell'account se c'è: chi
   * chiede di smettere smette, da qualunque email commerciale arrivi. 'marketing' resta per chi vuole
   * spegnere solo le preferenze dell'account (oggi nessuno).
   */
  ambitoDisiscrizione?: AmbitoDisiscrizione;
  /**
   * 13/11/2026 (R22-001, R22-011) — LO STESSO MESSAGGIO PORTA SEMPRE LA STESSA CHIAVE.
   *
   * Dopo il tetto dei dieci secondi l'esito è ignoto: Resend può averla già spedita. Qui dentro
   * non si ritenta, ma la coda (app/api/cron/send-emails) riprendeva la riga cinque minuti dopo
   * e la mandava di nuovo. Con la chiave Resend riconosce il secondo invio dello stesso messaggio
   * (entro 24 ore) e non lo rispedisce. Chi la passa deve darla stabile: una per riga di coda.
   */
  idempotencyKey?: string;
  /**
   * 27/11/2026 (R03-002) — SE NON PARTE, LA RIMANDA LA CODA.
   *
   * L'id (profiles.id) di chi riceve il messaggio, quando l'indirizzo è quello del suo account. Se
   * Resend rifiuta l'invio (quota superata, chiave revocata, dominio non più verificato) o la rete
   * cade, i tentativi qui sotto finiscono in pochi secondi: prima il messaggio spariva, e lo diceva
   * solo un avviso agli amministratori. Adesso il messaggio già pronto entra in `email_queue` e il
   * giro app/api/cron/send-emails lo riprova, con attesa crescente e l'allarme della coda arretrata.
   * Solo per i messaggi di servizio, e non per la posta spenta per configurazione (`skipped`).
   */
  rimandaA?: string | null;
};

export type SendEmailResult =
  | { ok: true; id: string }
  | { ok: false; skipped: true; reason: string; inCoda?: boolean; avvisoDellaCoda?: string }
  | { ok: false; error: string; inCoda?: boolean; avvisoDellaCoda?: string };

/**
 * Wrapper Resend tollerante: se RESEND_API_KEY non e' configurata, NON
 * lancia errore ma logga tramite logger e ritorna `skipped`. Cosi' l'app
 * resta funzionante in dev anche senza chiavi reali.
 *
 * In produzione servono DUE cose, non una: la chiave (RESEND_API_KEY) e il
 * mittente (RESEND_FROM). Se manca una delle due si esce subito con
 * `skipped` e una riga di errore nei log, senza chiamare Resend. Sul sito vero
 * le righe da sorvegliare sono `[email] posta spenta` (chiave mancante) e
 * `[email] mittente non configurato` (mittente mancante); `[email] skipped`
 * esce solo in anteprima e in locale. Il semaforo /api/health guarda tutte e
 * due le variabili e passa a «degradato» se ne manca una.
 */
export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const resend = getResend();
  if (!resend) {
    // 🟡-12: niente PII (indirizzo destinatario) nei log; via logger, non console.
    // 4/12/2026 — Sul sito vero la chiave mancante vuol dire posta spenta: è un errore, come il
    // mittente mancante qui sotto (conta per l'allarme ERRORI_DEL_SITO e va a Sentry se c'è), non un
    // avviso che non guarda nessuno. In anteprima e in locale la posta può mancare apposta.
    if (process.env.VERCEL_ENV === 'production') {
      logger.error('[email] posta spenta: RESEND_API_KEY non configurata, nessuna email parte. Impostarla su Vercel (Production)', {
        subject: input.subject,
      });
    } else {
      logger.warn('[email] skipped: RESEND_API_KEY non configurata', { subject: input.subject });
    }
    const inCoda = await rimandaQuandoLaPostaTorna(input, 'RESEND_API_KEY non configurata');
    if (inCoda === 'gia-spedita') return GIA_SPEDITA_DALLA_CODA;
    return { ok: false, skipped: true, reason: 'RESEND_API_KEY non configurata', ...(inCoda === undefined ? {} : { inCoda }), ...seLaCodaLHaRifiutata(input, inCoda) };
  }

  // 6/9/2026 — SENZA MITTENTE NON SI SPEDISCE, E LO SI SA SUBITO.
  //
  // In produzione `env.resendFrom()` non ripiega piu' su un indirizzo che
  // nessuno ha configurato: se RESEND_FROM manca, torna vuoto. Prima quel
  // ripiego finiva dritto in `from:` e Resend rifiutava una busta alla volta —
  // conferma d'ordine al cliente, avviso di nuovo ordine al negozio, rimborso —
  // mentre il sito continuava a incassare. Un guasto di configurazione si deve
  // scoprire una volta sola: qui non si chiama nemmeno Resend, si scrive
  // l'errore, e /api/health dice quale variabile manca.
  //
  // Perche' `skipped` e non un'eccezione: e' la stessa regola gia' scelta due
  // volte in questo file (chiave mancante, link di disiscrizione non
  // firmabile). Chi chiama e' il webhook di Stripe o la creazione di un ordine:
  // far cadere l'ordine perche' non parte l'email sarebbe un danno piu' grande
  // del guasto.
  const mittente = env.resendFrom();
  if (!mittente) {
    logger.error('[email] mittente non configurato: nessuna email parte. Impostare RESEND_FROM', {
      subject: input.subject,
    });
    const inCoda = await rimandaQuandoLaPostaTorna(input, 'RESEND_FROM non configurata');
    if (inCoda === 'gia-spedita') return GIA_SPEDITA_DALLA_CODA;
    return { ok: false, skipped: true, reason: 'RESEND_FROM non configurata', ...(inCoda === undefined ? {} : { inCoda }), ...seLaCodaLHaRifiutata(input, inCoda) };
  }

  // 🟠-9: un retry su errore transitorio (rete/5xx/429) riduce la perdita di
  // email critiche su blip momentanei di Resend. Gli errori non vengono più
  // silenziati (vanno a Sentry via logger) e operational-alerts vigila il
  // backlog della coda lifecycle. (Outbox durevole per le email transazionali =
  // enhancement futuro: la coda attuale è template-based per user_id.)
  // Link di disiscrizione sulle email commerciali, aggiunto qui e non nei
  // singoli template: il footer di templates.ts non conosce il destinatario, e i
  // messaggi costruiti altrove (carrelli abbandonati, ciclo di vita) non
  // passavano dal footer comune. Prima l'unico link era «Gestisci preferenze»,
  // che porta a una pagina con il login: inutile per chi vuole solo smettere.
  //
  // 27/8/2026 (R067) — ma NON su tutte. Il link disiscrive dall'ambito
  // «marketing», e la funzione del database spegne promozioni e notifiche
  // commerciali (migrazione 118). In fondo alla conferma di un ordine e' una
  // trappola: chi lo preme crede di spegnere gli avvisi dell'ordine, e invece
  // spegne le promozioni — poi gli avvisi arrivano lo stesso e ci segnala come
  // spam. Sulle transazionali resta il «Gestisci preferenze» del piede comune.
  //
  // 15/10/2026 (R24) — e il ripiego e' di servizio: il link compare solo dove
  // chi spedisce ha scritto `tipo: 'marketing'`.
  const tipo: TipoEmail = input.tipo ?? 'transazionale';
  const destinatario = Array.isArray(input.to) ? input.to[0] : input.to;

  // 27/8/2026 (R054) — Questa riga stava FUORI dal try, e la firma del link
  // lancia in produzione quando UNSUBSCRIBE_SECRET non e' configurata: una
  // variabile dimenticata su Vercel e non usciva piu' NIENTE, nemmeno le
  // conferme d'ordine, mentre il sito continuava a incassare. Adesso il caso
  // limite degrada invece di essere fatale, e in modo diverso nei due casi:
  // l'ordine che una persona ha pagato le arriva comunque; una email
  // commerciale senza il modo di smettere di riceverla non parte.
  let linkStop: string | null = null;
  if (destinatario) {
    try {
      // Onda 3, R14-014 — 'newsletter' toglie dalla lista anche chi non ha un account (vedi `ambitoDisiscrizione`).
      linkStop = linkDisiscrizione(destinatario, input.ambitoDisiscrizione ?? 'newsletter');
    } catch (err) {
      logger.error('[email] link di disiscrizione non firmabile: controllare UNSUBSCRIBE_SECRET', {
        subject: input.subject,
        tipo,
        message: err instanceof Error ? err.message : 'unknown',
      });
      if (tipo === 'marketing') {
        return { ok: false, skipped: true, reason: 'link di disiscrizione non firmabile: email di marketing non inviata' };
      }
    }
  }

  const piede = tipo === 'marketing' ? linkStop : null;

  const payload = {
    from: mittente,
    to: input.to,
    subject: input.subject,
    html: piede ? conPiedeDisiscrizione(input.html, piede) : input.html,
    text: input.text,
    reply_to: input.replyTo ?? env.resendReplyTo(),
    tags: input.tags,
    // Il pulsante «Annulla iscrizione» dei client di posta usa queste due.
    headers: piede
      ? {
          'List-Unsubscribe': `<${piede}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        }
      : undefined,
  };
  const opzioni = input.idempotencyKey ? conChiaveDiIdempotenza(resend, input.idempotencyKey) : undefined;
  let lastErr = 'unknown';
  // R03-002 — Dopo il tetto dei dieci secondi l'esito è ignoto: Resend può averla già spedita.
  let esitoIgnoto = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    /**
     * 5/11/2026 — SI RITENTA SOLO QUANDO RESEND HA DETTO «NON L'HO PRESA».
     *
     * Dopo il tetto dei dieci secondi la chiamata a Resend non si annulla e può ancora riuscire:
     * il secondo tentativo, con lo stesso messaggio e senza chiave di idempotenza (resend 3.5 non
     * la ha), faceva arrivare la stessa email due volte. Ora dopo un timeout non si ritenta, e su
     * una risposta d'errore si ritenta solo se è passeggera (429 o 5xx): un 422 non cambia al
     * secondo giro.
     */
    let ritentabile = false;
    try {
      // #176 — Un tetto di dieci secondi per tentativo. Senza, una chiamata
      // appesa teneva ferma la risposta di chi la stava aspettando — nel caso
      // peggiore il webhook di Stripe, che se non riceve risposta ritenta e poi
      // disattiva l'endpoint.
      const { data, error } = await Promise.race([
        resend.emails.send(payload, opzioni),
        new Promise<never>((_, rifiuta) =>
          setTimeout(() => rifiuta(new Error(TIMEOUT_INVIO)), 10_000)),
      ]);
      // R04-019 — Senza errore ma anche senza id di invio (una risposta d'errore conservata e
      // riproposta dal servizio): non è una spedizione, non si conta come partita.
      if (!error && data?.id) return { ok: true, id: data.id };
      if (!error) {
        lastErr = 'risposta senza id di invio';
        break;
      }
      // 13/11/2026 (R22-001, R22-011) — Il 409 «stessa chiave, corpo diverso» si contava come
      // spedita: sulle promozioni il link di disiscrizione cambiava a ogni giro.
      // 28/11/2026 (onda 3, R14-002) — NON SI SA SE È PARTITA: NON È UNA SPEDIZIONE.
      // Il 409 dice solo che sotto questa chiave Resend conserva una richiesta di prima con un altro
      // corpo, non com'era andata: se aveva conservato una risposta d'errore (un 5xx, un 422), la
      // promozione mai partita risultava spedita. Il link adesso è lo stesso a ogni giro
      // (lib/email/unsubscribe.ts): lo stesso messaggio porta lo stesso corpo, e Resend risponde
      // quello che aveva risposto la prima volta (l'id se è partita, l'errore se no). Un 409 qui
      // vuol dire che il messaggio è cambiato davvero fra due tentativi: esito ignoto, non si rimette
      // in coda (una chiave nuova potrebbe spedirlo due volte) e non si dice «spedita».
      if (opzioni && String(error.name) === 'invalid_idempotent_request') {
        logger.warn('[email] Resend conserva sotto questa chiave un messaggio diverso: esito del primo invio ignoto, non si conta come spedita');
        lastErr = 'stessa chiave di un messaggio diverso: esito del primo invio ignoto';
        esitoIgnoto = true;
        break;
      }
      lastErr = error.message ?? 'resend error';
      ritentabile = ['rate_limit_exceeded', 'internal_server_error', 'application_error'].includes(String(error.name));
    } catch (err) {
      lastErr = err instanceof Error ? err.message : 'unknown';
      // Il nostro tetto dei dieci secondi: la richiesta può essere arrivata, non si rimanda.
      esitoIgnoto = err instanceof Error && err.message === TIMEOUT_INVIO;
      ritentabile = !esitoIgnoto;
    }
    if (!ritentabile) break;
    if (attempt === 0) await new Promise((r) => setTimeout(r, 300)); // breve backoff
  }
  logger.error('[email] invio fallito dopo retry', { message: lastErr });
  // R03-002 (giro 2) — In coda solo un rifiuto certo o una rete caduta prima dell'invio. Dopo un
  // timeout no: il giro la rispedirebbe con una chiave nuova, e la stessa email arriverebbe due volte.
  // Chi legge l'esito (l'avviso agli amministratori) deve sapere se il messaggio è davvero in coda:
  // `inCoda` vale solo quando la riga in email_queue è stata scritta.
  let inCoda: boolean | 'gia-spedita' | undefined;
  if (input.rimandaA && tipo === 'transazionale' && !esitoIgnoto) inCoda = await rimettiInCoda(input, input.rimandaA, lastErr);
  else if (input.rimandaA && esitoIgnoto) logger.warn('[email] esito ignoto dopo il timeout: non si rimette in coda', { subject: input.subject });
  // R04-008 — Con la stessa chiave la coda l'ha già spedito: è partito, non «in coda» e non «da avvisare a mano».
  if (inCoda === 'gia-spedita') return GIA_SPEDITA_DALLA_CODA;
  return inCoda ? { ok: false, error: lastErr, inCoda: true } : { ok: false, error: lastErr, ...seLaCodaLHaRifiutata(input, inCoda) };
}

/**
 * R04 — UNA CAMPANELLA PER OGNI EMAIL PERSA, ANCHE QUANDO STRIPE RIPETE IL WEBHOOK.
 *
 * Quando la coda rifiuta la riga, `avvisaCheLaCodaNonLHaPreso` suona già la campanella. L'esito porta la
 * sua chiave (`avvisoDellaCoda`): chi legge l'esito e avvisa a sua volta (lib/stripe/webhook/posta-non-partita.ts)
 * usa la stessa, e la stessa email persa non suona due volte. Solo quando la scrittura è stata tentata ed è
 * fallita (`false`): con la riga in coda, o senza niente da mettere in coda, nessuna campanella è partita.
 */
function seLaCodaLHaRifiutata(input: SendEmailInput, inCoda: boolean | 'gia-spedita' | undefined): { avvisoDellaCoda?: string } {
  return inCoda === false && input.rimandaA ? { avvisoDellaCoda: chiaveDellAvvisoDellaCoda(input, input.rimandaA) } : {};
}

/**
 * La chiave dell'avviso «la coda non l'ha presa»: quella dell'invio, se c'è; se no un'impronta del messaggio
 * (account, giorno UTC, oggetto, corpo), che resta la stessa quando il webhook di Stripe ripete lo stesso
 * invio nello stesso giorno e cambia per un'email diversa o per la stessa email persa un altro giorno. Prima, senza la chiave dell'invio, l'avviso non ne aveva nessuna: uno in più a ogni
 * ripetizione, per ogni amministratore.
 */
function chiaveDellAvvisoDellaCoda(input: SendEmailInput, userId: string): string {
  if (input.idempotencyKey) return `coda-della-posta:${input.idempotencyKey}`;
  // Il giorno (UTC) dentro l'impronta: le ripetizioni dello stesso giorno restano un avviso solo, ma la
  // stessa email (stesso testo, stesso account) persa un altro giorno avvisa di nuovo. Senza, la chiave
  // era la stessa per sempre e notifyAdmins scartava ogni avviso dopo il primo.
  const giorno = new Date().toISOString().slice(0, 10);
  const impronta = createHash('sha256')
    .update([userId, giorno, input.subject, input.html, input.text ?? ''].join('\u0000'))
    .digest('hex')
    .slice(0, 32);
  return `coda-della-posta:${userId}:${giorno}:${impronta}`;
}

/** L'esito di un messaggio che la coda ha già spedito con la stessa chiave: nessun avviso, niente da rimandare. */
const GIA_SPEDITA_DALLA_CODA: SendEmailResult = { ok: true, id: 'gia-spedito-dalla-coda' };

const TIMEOUT_INVIO = 'invio email oltre i 10 secondi';

/**
 * 2/12/2026 (ondata 1) — LA POSTA SPENTA NON PERDE IL «NUOVO ORDINE».
 *
 * Con RESEND_API_KEY o RESEND_FROM mancanti `sendEmail` esce con `skipped` senza chiamare Resend,
 * e fino a ieri senza mettere niente in coda: `rimandaA` valeva solo per un rifiuto di Resend. Una
 * variabile dimenticata su Vercel, e ogni «Nuovo ordine» al negozio di quelle ore era perso — anche
 * dopo aver rimesso la variabile, nessuno lo rimandava. Adesso il messaggio di servizio entra in
 * `email_queue`: il giro send-emails, finché la posta è spenta, lo tiene in attesa senza consumare
 * tentativi (`rilasciaRiga`), e lo spedisce appena la variabile torna. Doppio invio impossibile:
 * Resend qui non è mai stato chiamato. Solo sul sito vero: in anteprima e in locale la posta può
 * mancare apposta, e nessuno deve trovarsi in coda le email delle prove.
 *
 * Risponde se la riga è entrata (vero o falso), o niente quando non c'era niente da mettere in coda:
 * l'esito `skipped` porta `inCoda` solo così, e un `false` dice che la scrittura è fallita.
 */
async function rimandaQuandoLaPostaTorna(input: SendEmailInput, motivo: string): Promise<boolean | 'gia-spedita' | undefined> {
  if (!input.rimandaA || (input.tipo ?? 'transazionale') !== 'transazionale') return undefined;
  if (process.env.VERCEL_ENV !== 'production') return undefined;
  return rimettiInCoda(input, input.rimandaA, `posta spenta: ${motivo}`);
}

/** Il modello della coda per un messaggio già pronto: lo stesso nome lo legge app/api/cron/send-emails/route.ts. */
const POSTA_RIMANDATA = 'posta_rimandata';

/**
 * 27/11/2026 (R03-002) — Mette in `email_queue` un messaggio di servizio che non è partito (vedi
 * `rimandaA`). Il destinatario è l'account: la coda legge l'indirizzo al momento di spedire, come per
 * le altre righe. Non lancia mai: chi spedisce è il webhook di Stripe o la creazione di un ordine.
 * Risponde se la riga è entrata davvero.
 */
async function rimettiInCoda(input: SendEmailInput, userId: string, motivo: string): Promise<boolean | 'gia-spedita'> {
  try {
    const { getAdminSupabase } = await import('@/lib/supabase/server');
    // 5/12/2026 — LO STESSO AVVISO ENTRA IN CODA UNA VOLTA. La riga porta la chiave di idempotenza
    // dell'invio; un secondo invio con la stessa chiave (la ripresa di un rimborso interrotto, con la
    // posta spenta) trova la riga di prima, ancora da spedire o già spedita, e non ne scrive un'altra.
    const prima = input.idempotencyKey ? await giaInCoda(userId, input.idempotencyKey) : null;
    if (prima === 'spedita') {
      // R04-008 — La riga di prima l'ha già spedita il giro send-emails: il messaggio è partito, non è «in coda».
      logger.info('[email] messaggio con la stessa chiave già spedito dalla coda: non si rimette', { subject: input.subject });
      return 'gia-spedita';
    }
    if (prima === 'da-spedire') {
      logger.info('[email] messaggio con la stessa chiave già in coda: non si rimette', { subject: input.subject });
      return true;
    }
    const { error } = await getAdminSupabase().from('email_queue').insert({
      user_id: userId,
      template: POSTA_RIMANDATA,
      send_at: new Date().toISOString(),
      metadata: {
        subject: input.subject,
        html: input.html,
        ...(input.text ? { text: input.text } : {}),
        ...(input.replyTo ? { replyTo: input.replyTo } : {}),
        ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
        motivo: motivo.slice(0, 500),
      },
    });
    // Un indice unico sulla chiave (se c'è) ferma il secondo invio arrivato nello stesso istante: è già in coda.
    if (error && input.idempotencyKey && (error as { code?: string }).code === '23505') return true;
    if (error) throw new Error(error.message);
    logger.warn('[email] invio fallito: messaggio rimesso in coda, lo riprova il giro send-emails', { subject: input.subject });
    return true;
  } catch (err) {
    logger.error('[email] invio fallito e messaggio NON rimesso in coda', {
      subject: input.subject,
      message: err instanceof Error ? err.message : String(err),
    });
    await avvisaCheLaCodaNonLHaPreso(input, userId, motivo, err instanceof Error ? err.message : String(err));
    return false;
  }
}

/**
 * C'è già in `email_queue` una riga rimandata con questa chiave, non annullata? `da-spedire` se aspetta il giro,
 * `spedita` se il giro l'ha già mandata (`sent_at`), `null` se non c'è. R04-008: prima le due cose erano una sola,
 * e chi leggeva l'esito diceva «è in coda» per un messaggio già partito.
 * Se la lettura non riesce risponde `null`: meglio una riga in più (che il giro manda con una chiave per riga)
 * che un messaggio perso. Non lancia mai.
 */
async function giaInCoda(userId: string, chiave: string): Promise<'da-spedire' | 'spedita' | null> {
  try {
    const { getAdminSupabase } = await import('@/lib/supabase/server');
    const { data, error } = await getAdminSupabase()
      .from('email_queue')
      .select('id, sent_at')
      .eq('user_id', userId)
      .eq('template', POSTA_RIMANDATA)
      .eq('metadata->>idempotencyKey', chiave)
      .is('cancelled_at', null)
      .limit(1);
    if (error) throw new Error(error.message);
    const righe = (data ?? []) as Array<{ sent_at?: string | null }>;
    if (righe.length === 0) return null;
    return righe.some((r) => !r.sent_at) ? 'da-spedire' : 'spedita';
  } catch (err) {
    logger.warn('[email] coda non letta prima di rimettere il messaggio: si scrive la riga', {
      message: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * 5/12/2026 — SE LA CODA NON PRENDE LA RIGA, LO SA UN AMMINISTRATORE.
 *
 * Un messaggio di servizio non partito e rifiutato anche da `email_queue` è perso: nessun giro lo
 * rimanda, e lo diceva solo una riga nel log. Chi chiama `sendEmail` da un rimborso o da un reso non
 * avvisa nessuno da sé. Qui parte l'avviso agli amministratori, nella campanella del pannello
 * (`notifyAdmins`, tabella notifications): non per email, che con la posta che non parte tornerebbe
 * qui. Non lancia mai.
 */
async function avvisaCheLaCodaNonLHaPreso(input: SendEmailInput, userId: string, motivo: string, errore: string): Promise<void> {
  try {
    const { notifyAdmins } = await import('@/lib/stripe/webhook/comune');
    await notifyAdmins(
      'Email persa: la coda della posta non l\'ha presa',
      `L'email «${input.subject.slice(0, 120)}» per l'account ${userId} non è partita (${motivo.slice(0, 160)}) ` +
        `e la coda della posta non l'ha accettata («${errore.slice(0, 120)}»): nessuno la rimanda. Avvisa tu il destinatario.`,
      '/admin/users',
      { unaVoltaPer: chiaveDellAvvisoDellaCoda(input, userId) },
    );
  } catch (err) {
    logger.error('[email] avviso agli amministratori della coda rifiutata non partito', {
      subject: input.subject,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

type OpzioniInvio = Parameters<Resend['emails']['send']>[1];

/**
 * L'intestazione `Idempotency-Key` di Resend. resend 3.5 non ha l'opzione, ma sparge le opzioni
 * sopra la richiesta (`{ method, headers, body, ...opzioni }`): si passano le sue intestazioni,
 * chiave d'accesso compresa, più la nostra. Le versioni nuove leggono `idempotencyKey` da sole.
 * Se le intestazioni dell'SDK non si trovano non si rischia di togliere la chiave d'accesso.
 */
function conChiaveDiIdempotenza(resend: Resend, chiave: string): OpzioniInvio {
  const base = (resend as unknown as { headers?: unknown }).headers;
  if (!(base instanceof Headers) || !base.has('Authorization')) {
    // resend 3.5 ignora `idempotencyKey`: qui la chiave non arriva a Resend, e va detto.
    logger.warn('[email] intestazioni di Resend non trovate: la chiave di idempotenza potrebbe non arrivare');
    return { idempotencyKey: chiave } as unknown as OpzioniInvio;
  }
  const headers = new Headers(base);
  headers.set('Idempotency-Key', chiave);
  return { idempotencyKey: chiave, headers } as unknown as OpzioniInvio;
}

/**
 * Aggiunge la riga di disiscrizione in fondo al corpo HTML, una volta sola.
 * Se il messaggio ha un </body> la mette prima, altrimenti in coda.
 */
function conPiedeDisiscrizione(html: string, link: string): string {
  if (html.includes(link)) return html;
  const riga =
    `<div style="margin-top:24px;padding-top:16px;border-top:1px solid #e2e8f0;` +
    `font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:12px;color:#64748b">` +
    `Non vuoi più ricevere queste email? ` +
    `<a href="${link}" style="color:#64748b">Annulla l'iscrizione con un clic</a>.` +
    `</div>`;
  return html.includes('</body>')
    ? html.replace('</body>', `${riga}</body>`)
    : `${html}${riga}`;
}
