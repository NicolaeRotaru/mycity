import { logger } from '@/lib/logger';
import type * as Comune from './comune';

/**
 * 28/11/2026 (onda 3, CUC-R14-005) — `comune.ts` importa questo file (`provaAMandare`), e questo
 * file importava `notifyAdmins` da `comune.ts`: i due file si importavano a giro. Reggeva perché
 * `notifyAdmins` si usava solo dentro le funzioni; una costante letta al caricamento spostata qui
 * sarebbe potuta arrivare `undefined` secondo l'ordine di import. Adesso `comune.ts` si prende
 * quando serve (solo quando una email non è partita), a modulo già caricato: stesso avviso, stessa
 * funzione, nessun giro al caricamento (prova onda3-r14-005-nessun-giro-di-import).
 */
async function notifyAdmins(...argomenti: Parameters<typeof Comune.notifyAdmins>): ReturnType<typeof Comune.notifyAdmins> {
  const comune = await import('./comune');
  return comune.notifyAdmins(...argomenti);
}

/**
 * 12/11/2026 (R03-003) — UN'EMAIL RIFIUTATA NON E' UN'EMAIL PARTITA.
 *
 * `sendEmail` non lancia mai: quando Resend rifiuta (quota superata, chiave revocata, dominio
 * non più verificato) o la rete cade risponde `{ ok: false, error }`. I ripari intorno agli
 * invii (`provaAMandare` qui, il `try` della cassa in contanti) guardavano solo le eccezioni:
 * nessun negozio riceveva «Nuovo ordine», il sito diceva «ordine fatto» e nei log restava una
 * riga senza numero d'ordine. Adesso l'esito si legge: su `ok:false` (non `skipped`, cioè la
 * posta spenta per configurazione, che guarda già /api/health) si scrive l'errore con l'ordine
 * e parte un avviso agli amministratori, una volta per invio. Non lancia mai.
 *
 * 27/11/2026 — LA POSTA SPENTA AVVISA ANCHE SULLA STRADA DELLA CARTA.
 *
 * Il `skipped` per chiave o mittente mancanti (RESEND_API_KEY, RESEND_FROM) saltava qui ogni
 * avviso: la strada dei contanti suonava la campanella «la posta del sito è spenta», quella della
 * carta (webhook di Stripe: conferma al cliente, «Nuovo ordine» al negozio, rimborsi, buoni) no.
 * Adesso, sul sito vero, parte la stessa campanella, una volta per ordine: con la stessa chiave
 * della strada dei contanti (`posta-spenta:<ordine>`), così lo stesso ordine non suona due volte.
 * In anteprima e in locale la posta può mancare apposta: nessuna campanella.
 */
export async function avvisaSeLaPostaNonParte(
  cosa: string,
  dati: Record<string, unknown>,
  esito: unknown,
): Promise<void> {
  const e = esito as { ok?: unknown; skipped?: unknown; error?: unknown; reason?: unknown; inCoda?: unknown; avvisoDellaCoda?: unknown } | null | undefined;
  if (!e || typeof e !== 'object' || e.ok !== false) return;
  // R04 — La coda ha rifiutato la riga e lib/email/client.ts ha già suonato «Email persa» con questa chiave:
  // l'avviso di qui usa la stessa, e la stessa email persa non arriva due volte agli amministratori.
  const giaAvvisata = typeof e.avvisoDellaCoda === 'string' && e.avvisoDellaCoda ? e.avvisoDellaCoda : null;
  if (e.skipped === true) {
    await avvisaSeLaPostaESpenta(cosa, dati, typeof e.reason === 'string' ? e.reason : '', e.inCoda === true, giaAvvisata);
    return;
  }
  const errore = typeof e.error === 'string' ? e.error : 'errore';
  logger.error(`[email] ${cosa} non partita: destinatario non avvisato`, { ...dati, errore });
  const riferimento = riferimentoDi(dati);
  try {
    await notifyAdmins(
      'Email non partita',
      `${cosa[0].toUpperCase()}${cosa.slice(1)} non è partita` +
        (dati.orderId ? ` (ordine #${String(dati.orderId).slice(0, 8)})` : '') +
        `: il servizio di posta ha risposto «${errore.slice(0, 120)}». ` +
        // 2/12/2026 (ondata 2) — Se l'esito dice che è in coda, non si chiede un avviso a mano: il
        // negozio lo riceverebbe due volte. Sui rifiuti di Resend lib/email/client.ts mette `inCoda`
        // solo dopo aver scritto davvero la riga in email_queue; senza, resta la richiesta di avvisare.
        (e.inCoda === true ? IN_CODA : 'Avvisa tu il destinatario.'),
      dati.orderId ? `/admin/orders` : '/admin',
      { unaVoltaPer: giaAvvisata ?? `posta-non-partita:${cosa}:${riferimento}` },
    );
  } catch (err) {
    logger.error('[email] avviso della posta non partita non inviato', { ...dati, cosa, err });
  }
}

function riferimentoDi(dati: Record<string, unknown>): string {
  return String(dati.orderId ?? dati.ordine ?? dati.pendingCheckoutId ?? dati.payoutId ?? dati.sessionId ?? 'senza-riferimento');
}

/**
 * Cosa dice l'avviso quando l'email è in coda. La scadenza dei 3 giorni è quella del giro
 * app/api/cron/send-emails (`scade_at`, l'ora prevista più tre giorni), che non guarda lo stato
 * dell'ordine: un ordine annullato nel frattempo riceve l'email lo stesso.
 */
const IN_CODA = 'È in coda: il sito la rimanda da solo, entro 3 giorni.';
const IN_CODA_FINCHE_LA_POSTA_TORNA =
  'È in coda: parte da sola appena la posta torna, entro 3 giorni. Se intanto l\'ordine viene annullato, parte lo stesso.';

/**
 * 2/12/2026 (ondata 2) — L'esito di `sendEmail` con `inCoda: true` quando è certo che il messaggio
 * è entrato in coda: posta spenta (chiave o mittente mancanti) e un destinatario a cui rimandarlo.
 * È la condizione di `rimandaQuandoLaPostaTorna` in lib/email/client.ts; la campanella qui sotto
 * la legge solo sul sito vero e con RESEND_API_KEY o RESEND_FROM nel motivo, cioè proprio quando
 * quella funzione mette il messaggio in coda. Sui rifiuti di Resend non si dice niente: lì la
 * coda dipende dall'esito del timeout, che conosce solo lib/email/client.ts.
 *
 * Quando l'esito porta già `inCoda` (vero o falso) lo scrive lib/email/client.ts dopo aver provato
 * a scrivere la riga in email_queue: comanda quello, e una scrittura fallita non diventa «È in coda».
 */
export function segnaLaCodaSeLaPostaESpenta<T>(esito: T, rimandaA: string | null | undefined): T {
  const e = esito as { ok?: unknown; skipped?: unknown; inCoda?: unknown } | null | undefined;
  if (!rimandaA || !e || typeof e !== 'object' || e.ok !== false || e.skipped !== true) return esito;
  // Un `skipped` senza `inCoda` è un messaggio che lib/email/client.ts non ha nemmeno tentato di mettere in
  // coda (email non transazionale, o fuori dal sito vero): nessuna riga in email_queue, quindi niente «È in coda».
  // `inCoda` lo scrive sempre il client, vero o falso, quando la riga è stata tentata.
  return esito;
}

/**
 * La campanella della posta spenta (chiave o mittente mancanti), solo sul sito vero. Non lancia mai.
 *
 * 3/12/2026 (collaudo dell'ondata 2) — UNA CAMPANELLA PER CIÒ CHE È IN CODA, UNA PER OGNI EMAIL PERSA.
 * Con una chiave sola per ordine vinceva la prima email: sulla carta è la conferma al cliente, che non
 * va in coda se l'indirizzo non è quello dell'account. Diceva «Avvisa tu il negozio e il cliente» e
 * zittiva la campanella del «Nuovo ordine», che invece era in coda: il negozio riceveva due avvisi.
 * Adesso le email in coda tengono `posta-spenta:<ordine>` (la stessa della cassa in contanti, dove le
 * due email vanno sempre in coda), e ogni email che non può andare in coda ha la sua campanella, che
 * dice quale email avvisare a mano. Un ordine continua a non suonare due volte per la stessa cosa.
 */
async function avvisaSeLaPostaESpenta(
  cosa: string,
  dati: Record<string, unknown>,
  motivo: string,
  inCoda = false,
  giaAvvisata: string | null = null,
): Promise<void> {
  if (process.env.VERCEL_ENV !== 'production') return;
  if (!/RESEND_(API_KEY|FROM)/.test(motivo)) return;
  const ordine = dati.orderId ? String(dati.orderId) : null;
  const Cosa = `${cosa[0].toUpperCase()}${cosa.slice(1)}`;
  try {
    await notifyAdmins(
      'Email non partita: la posta del sito è spenta',
      ordine && inCoda
        ? `L'ordine #${ordine.slice(0, 8)} è nato, ma la posta del sito è spenta (${motivo}): l'email «${cosa}» non è partita. ` +
            `${IN_CODA_FINCHE_LA_POSTA_TORNA} La posta si riaccende mettendo la variabile su Vercel (Production).`
        : ordine
        ? `L'ordine #${ordine.slice(0, 8)} è nato, ma la posta del sito è spenta (${motivo}): l'email «${cosa}» non è partita e non può andare in coda. ` +
            'Avvisa tu chi doveva riceverla; la posta si riaccende mettendo la variabile su Vercel (Production).'
        : `${Cosa} non è partita: la posta del sito è spenta (${motivo}). ` +
            'Avvisa tu il destinatario; la posta si riaccende mettendo la variabile su Vercel (Production).',
      ordine ? `/admin/orders/${ordine}` : '/admin',
      {
        unaVoltaPer: !inCoda && giaAvvisata
          ? giaAvvisata
          : !ordine
          ? `posta-spenta:${cosa}:${riferimentoDi(dati)}`
          : inCoda
          ? `posta-spenta:${ordine}`
          : `posta-spenta-a-mano:${ordine}:${cosa}`,
      },
    );
  } catch (err) {
    logger.error('[email] campanella della posta spenta non partita', { ...dati, cosa, err });
  }
}

type LetturaDellAccount = { data?: { user?: { email?: string | null } | null } | null; error?: unknown };

/**
 * 2/12/2026 (ondata 2) — L'INDIRIZZO DEL NEGOZIO NON LETTO NON FA SALTARE IL «NUOVO ORDINE».
 *
 * `auth.admin.getUserById` non lancia: quando la lettura va storta risponde
 * `{ data: { user: null }, error }`. Il webhook della carta e la cassa in contanti leggevano solo
 * `user.email`, e con l'indirizzo vuoto uscivano con un `return`: nessuna email, nessuna coda,
 * nessun avviso (l'avviso della posta non partita guarda solo `ok: false`). L'ordine c'era e il
 * negozio non lo sapeva. Qui l'esito della lettura si legge tutto, eccezioni comprese.
 */
export async function indirizzoDellAccount(leggi: () => Promise<LetturaDellAccount>): Promise<{ email: string | null; errore: unknown }> {
  try {
    const { data, error } = await leggi();
    return { email: data?.user?.email || null, errore: error ?? null };
  } catch (err) {
    return { email: null, errore: err ?? new Error('lettura non riuscita') };
  }
}

/**
 * Quando l'indirizzo non c'è: se la lettura è fallita, il messaggio già pronto entra in
 * `email_queue` (la coda legge l'indirizzo quando spedisce, e ci riprova); se l'account non ha
 * un indirizzo, la coda non servirebbe. In tutti i casi parte un avviso agli amministratori, una
 * volta per invio, che dice se l'email è in coda o se va avvisato il destinatario. Non lancia mai.
 */
export async function indirizzoNonLetto(
  cosa: string,
  dati: Record<string, unknown>,
  destinatario: string,
  messaggio: { subject: string; html: string; text?: string },
  errore: unknown,
): Promise<void> {
  const motivo = errore ? messaggioDellErrore(errore) : null;
  const inCoda = motivo !== null && (await mettiInCoda(destinatario, messaggio, `indirizzo non letto: ${motivo}`));
  logger.error(`[email] ${cosa}: indirizzo del destinatario non letto`, { ...dati, motivo, inCoda });
  const ordine = dati.orderId ? String(dati.orderId) : null;
  const dellOrdine = ordine ? ` dell'ordine #${ordine.slice(0, 8)}` : '';
  const perche = motivo
    ? `la lettura dell'indirizzo non è riuscita («${motivo.slice(0, 120)}»)`
    : 'l\'account del destinatario non ha un indirizzo email';
  try {
    await notifyAdmins(
      inCoda ? 'Email in coda: indirizzo non letto' : 'Email non partita: indirizzo non letto',
      `L'email «${cosa}»${dellOrdine} non è partita: ${perche}. ` + (inCoda ? IN_CODA : 'Avvisa tu il destinatario.'),
      ordine ? `/admin/orders/${ordine}` : '/admin',
      { unaVoltaPer: `indirizzo-non-letto:${cosa}:${riferimentoDi(dati)}` },
    );
  } catch (err) {
    logger.error('[email] avviso dell indirizzo non letto non inviato', { ...dati, cosa, err });
  }
}

function messaggioDellErrore(errore: unknown): string {
  const m = (errore as { message?: unknown } | null)?.message;
  return typeof m === 'string' && m ? m : String(errore);
}

/**
 * La stessa riga che lib/email/client.ts scrive quando un invio non parte (`rimettiInCoda`, modello
 * `posta_rimandata`, letto da app/api/cron/send-emails): lì non è esportata. Dice se è entrata.
 */
async function mettiInCoda(userId: string, m: { subject: string; html: string; text?: string }, motivo: string): Promise<boolean> {
  try {
    const { getAdminSupabase } = await import('@/lib/supabase/server');
    const { error } = await getAdminSupabase().from('email_queue').insert({
      user_id: userId,
      template: 'posta_rimandata',
      send_at: new Date().toISOString(),
      metadata: { subject: m.subject, html: m.html, ...(m.text ? { text: m.text } : {}), motivo: motivo.slice(0, 500) },
    });
    if (error) throw new Error(error.message);
    return true;
  } catch (err) {
    logger.error('[email] messaggio NON messo in coda', { subject: m.subject, message: err instanceof Error ? err.message : String(err) });
    return false;
  }
}
