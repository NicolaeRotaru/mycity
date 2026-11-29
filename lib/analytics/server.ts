import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';

/**
 * #208 — L'ACQUISTO VENIVA CONTATO SOLO SE IL CLIENTE TORNAVA SULLA PAGINA
 * ORDINI.
 *
 * `order_placed` partiva unicamente dal browser: dal checkout in contanti e
 * dal rientro su /orders?stripe=success. Tre modi di perderlo, tutti normali:
 *  ① il cliente chiude la scheda dopo aver pagato — l'ordine esiste nel
 *    database e non esiste in PostHog;
 *  ② il valore veniva letto da `sessionStorage`, che è vuoto se il pagamento
 *    si conclude in un browser dentro un'app o in una scheda diversa;
 *  ③ il segno «già contato» si scriveva prima che la lettura dell'ordine
 *    finisse: una ricarica in quel mezzo secondo perdeva l'evento e lo
 *    marcava come mandato.
 *
 * Risultato: il numero di acquisti era più basso di quello vero di una
 * quantità che nessuno conosce, e non riconciliava con la tabella `orders`.
 * Ogni tasso di conversione e ogni ritorno di campagna poggiava su un
 * fatturato sotto-contato — e diventa un bloccante il giorno in cui parte
 * spesa pubblicitaria vera, perché si deciderebbe il budget su un numero
 * falso.
 *
 * Qui l'evento parte dal server, dove il fatto è certo: l'ordine è appena
 * stato scritto. Nessuna libreria nuova — PostHog accetta una POST semplice
 * sul suo endpoint di raccolta — e `$insert_id` costruito sull'id dell'ordine
 * rende innocuo il doppio invio: se lo manda anche il browser, PostHog ne
 * conta uno solo.
 *
 * Best-effort per costruzione: una misura non deve mai far fallire un ordine.
 */

import { clientIdGaValido } from '@/lib/analytics/ga-client-id';
import { POSTHOG_ACCESO } from '@/lib/funzioni-al-lancio';
import { CONSENT_MAX_AGE_DAYS, CONSENT_VERSION } from '@/lib/consent';
import { strutturaSenzaIndirizzi } from '@/lib/analytics/filmato-senza-dati-personali';

const CHIAVE = process.env.NEXT_PUBLIC_POSTHOG_KEY;
const HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com';

/**
 * 22/8/2026 — GOOGLE ANALYTICS NON HA MAI RICEVUTO LA RIPARAZIONE FATTA PER
 * POSTHOG.
 *
 * Ad agosto l'acquisto e' stato spostato sul server, perche' dal browser si
 * perdeva ogni volta che il cliente chiudeva la scheda dopo aver pagato.
 * Quella riparazione ha riguardato un raccoglitore solo. Su Google Analytics
 * l'acquisto continua a partire dal browser, e continua a perdersi negli
 * stessi casi: il fatturato li' e' piu' basso del vero di una quantita' che
 * nessuno conosce.
 *
 * Non e' un dettaglio di simmetria: e' il cruscotto su cui si guarda il
 * ritorno delle campagne. Decidere il budget su un numero sotto-contato vuol
 * dire spegnere una campagna che funziona.
 *
 * Il Measurement Protocol di GA4 accetta l'acquisto dal server, e usa
 * `transaction_id` per non contare due volte lo stesso ordine: quindi la
 * versione del browser e questa non si sommano. Serve un segreto d'API che
 * oggi puo' non esserci: senza, questa strada resta spenta e nel referto sta
 * scritto che il fatturato su GA4 e' una sotto-stima.
 */
const GA_MISURA = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;
const GA_SEGRETO = process.env.GA_API_SECRET;

/** Google Analytics puo' ricevere l'acquisto dal server? */
export function misuraGoogleAttiva(): boolean {
  return !!GA_MISURA && !!GA_SEGRETO;
}

async function contaAcquistoSuGoogle(a: AcquistoDaContare): Promise<void> {
  if (!misuraGoogleAttiva()) return;

  /**
   * 30/8/2026 (R166) — QUI PARTIVA L'IDENTIFICATIVO DELLA PERSONA AL POSTO DI
   * QUELLO DEL BROWSER.
   *
   * C'era `client_id: a.buyerId`, cioe' l'UUID di Supabase, con accanto un
   * commento che diceva «senza il cookie del browser l'unico identificativo
   * stabile che abbiamo e' la persona». Il commento sbagliava su due cose: il
   * cookie ce l'abbiamo (viaggia con la richiesta che crea l'ordine, e adesso
   * si legge di li'), e un UUID come `client_id` GA4 non lo attacca a nessuna
   * sessione — apre un utente nuovo, senza sorgente di traffico, e mette
   * l'acquisto sotto «(direct)/(none)». La campagna che ha portato la vendita
   * non se la vede attribuita: e' il numero su cui si decide il budget.
   *
   * Senza il cookie NON si manda niente a Google. Inventare un identificativo
   * vorrebbe dire creare un utente fantasma e un acquisto non attribuito — cioe'
   * sporcare il cruscotto invece di riempirlo. In quel caso resta la versione
   * del browser, che l'identificativo giusto ce l'ha per costruzione.
   */
  const clientId = clientIdGaValido(a.gaClientId);
  if (!clientId) {
    logger.warn('[analytics] acquisto non mandato a Google: manca il cookie del browser', {
      orderId: a.orderId,
    });
    return;
  }

  try {
    const risposta = await fetch(
      `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(GA_MISURA as string)}&api_secret=${encodeURIComponent(GA_SEGRETO as string)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          client_id: clientId,
          user_id: a.buyerId,
          non_personalized_ads: true,
          events: [
            {
              name: 'purchase',
              params: {
                // GA4 usa questo per NON contare due volte lo stesso acquisto:
                // e' quello che rende innocua la versione del browser. Vale
                // davvero solo adesso che i due eventi portano lo STESSO
                // `client_id`: fra due browser diversi la deduplica non c'e'.
                transaction_id: a.orderId,
                currency: 'EUR',
                value: a.totalCents / 100,
                payment_type: a.paymentMethod,
                // Senza questo GA4 non apre nessuna sessione e l'evento non
                // entra nei rapporti di acquisizione. Un secondo dichiarato:
                // l'interazione vera e' avvenuta nel browser, non qui.
                engagement_time_msec: 1000,
                origine: 'server',
              },
            },
          ],
        }),
        signal: AbortSignal.timeout(3000),
      },
    );
    if (!risposta.ok) {
      logger.warn('[analytics] acquisto non registrato su Google', {
        orderId: a.orderId, stato: risposta.status,
      });
    }
  } catch (e) {
    logger.warn('[analytics] acquisto non registrato su Google', { orderId: a.orderId, e });
  }
}

export type AcquistoDaContare = {
  orderId: string;
  buyerId: string;
  totalCents: number;
  paymentMethod: 'card' | 'cod';
  sellerId: string;
  /** Tiene insieme gli ordini nati dallo stesso carrello. */
  checkoutId?: string | null;
  /**
   * 30/8/2026 (R166) — L'identificativo del BROWSER per Google, letto dal
   * cookie `_ga` della richiesta che crea l'ordine (o rimesso dentro
   * l'etichetta di Stripe, per la carta, perche' il webhook i cookie non li ha).
   * Senza, verso Google non parte niente: vedi `contaAcquistoSuGoogle`.
   */
  gaClientId?: string | null;
  /**
   * Ha detto sì all'analitica? Obbligatorio, e non ha valore di scorta: chi
   * chiama deve dichiararlo, così dimenticarselo diventa un errore di
   * compilazione invece di un dato che parte in silenzio.
   */
  consensoAnalytics: boolean;
  /**
   * 27/8/2026 (R165) — In che gruppo dell'esperimento sta questa persona
   * (`{ home_hero: 'b' }`). Obbligatorio per lo stesso motivo del consenso: la
   * variante viveva solo nel browser, e l'acquisto parte dal server. Senza,
   * l'unico evento che dice se un esperimento fa vendere di più non porta con
   * sé il gruppo, e il test si può analizzare solo persona per persona.
   * Vuoto `{}` è una risposta legittima: nessun esperimento in corso.
   */
  varianti: Record<string, string>;
};

/** L'evento è configurato? Serve a non riempire i log quando PostHog non c'è. */
export function misuraAttiva(): boolean {
  return !!CHIAVE;
}

/**
 * IL CONSENSO ALL'ANALITICA, LETTO DAL SERVER (21/8/2026).
 *
 * Il browser il consenso lo rispettava; il server no. Su ogni ordine — carta e
 * contanti — partiva verso gli Stati Uniti un dato d'acquisto legato
 * all'identificativo della persona, anche da chi aveva risposto NO al banner.
 * È la contraddizione più facile da dimostrare che avessimo: due pagine
 * pubbliche promettono che quel no viene rispettato.
 *
 * Si legge dal registro dei consensi, che è la prova che teniamo apposta. Se
 * per quella persona non c'è nessuna riga, la risposta è NO: un consenso che
 * non risulta non è un consenso dato. Vale anche quando il registro è
 * illeggibile — meglio perdere una misura che mandare un dato che non potevamo
 * mandare.
 */
type RigaDelConsenso = { valore?: boolean | null; versione_testo?: string | null; created_at?: string | null };

/**
 * 28/11/2026 (R13-024, onda 3) — IL SÌ ALLE STATISTICHE VALE SEI MESI, E PER L'INFORMATIVA DI OGGI.
 *
 * Il server guardava solo `valore === true` dell'ultima riga: un sì di più di sei mesi fa, o dato
 * per un'informativa vecchia, mandava ancora l'acquisto a Google e a PostHog col codice del cliente.
 * Il browser invece lo dà per scaduto dopo CONSENT_MAX_AGE_DAYS e scarta una versione diversa da
 * CONSENT_VERSION (lib/consent.ts, linee guida del Garante: il consenso si richiede dopo sei mesi).
 * Qui la stessa regola: l'ultima scelta conta solo se è un sì, della versione di oggi, e recente.
 * Una data che non si legge non è un sì.
 */
export function consensoAncoraValido(riga: RigaDelConsenso | null | undefined, adesso: number = Date.now()): boolean {
  if (riga?.valore !== true) return false;
  if (String(riga.versione_testo ?? '').trim() !== String(CONSENT_VERSION)) return false;
  const quando = typeof riga.created_at === 'string' ? Date.parse(riga.created_at) : NaN;
  if (!Number.isFinite(quando)) return false;
  return adesso - quando <= CONSENT_MAX_AGE_DAYS * 86_400_000;
}

// Onda 3 (CUC-R11-001) — Il client era `{ from: (t: string) => any }`: qualunque oggetto passava
// e la catena della lettura non era controllata. Adesso è il client vero, ristretto a `from`.
export async function analyticsConsentita(
  admin: Pick<SupabaseClient, 'from'>,
  userId: string | null | undefined,
): Promise<boolean> {
  if (!userId) return false;
  try {
    const { data, error } = await admin
      .from('consent_log')
      .select('valore, versione_testo, created_at')
      .eq('user_id', userId)
      .eq('categoria', 'analytics')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) {
      logger.warn('[analytics] consenso non leggibile: non conto', { userId, message: error.message });
      return false;
    }
    return consensoAncoraValido(data as RigaDelConsenso | null);
  } catch (e) {
    logger.warn('[analytics] consenso non leggibile: non conto', { userId, e });
    return false;
  }
}

export async function contaAcquisto(a: AcquistoDaContare): Promise<void> {
  // Il cancello sta qui, non nei chiamanti: un chiamante nuovo che se lo
  // dimentica non deve poter far partire il dato lo stesso.
  if (a.consensoAnalytics !== true) return;

  // I due raccoglitori sono due strade diverse: se una non e' configurata,
  // l'altra deve partire lo stesso. Prima il `return` in cima le spegneva
  // tutte e due.
  await contaAcquistoSuGoogle(a);

  // S10 (5/11/2026) — L'interruttore POSTHOG_ACCESO fermava solo il browser:
  // con la chiave su Vercel l'acquisto partiva lo stesso da qui.
  if (!POSTHOG_ACCESO || !CHIAVE) return;
  try {
    const risposta = await fetch(`${HOST.replace(/\/$/, '')}/capture/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        api_key: CHIAVE,
        event: 'order_placed',
        distinct_id: a.buyerId,
        // 12/11/2026 (R06-020) — Questa e' una seconda porta verso PostHog, e
        // `before_send` qui non c'e' (e' un cancello del browser). Le proprieta'
        // passano dalla stessa rete pura del browser: indirizzi ripuliti, email e
        // telefoni nascosti. Oggi partono solo identificativi e importi; il giorno
        // che qualcuno aggiunge l'indirizzo di consegna, la rete lo ferma qui.
        properties: strutturaSenzaIndirizzi({
          order_id: a.orderId,
          total_cents: a.totalCents,
          payment_method: a.paymentMethod,
          seller_id: a.sellerId,
          checkout_id: a.checkoutId ?? a.orderId,
          // 21/8/2026 — Questo commento diceva il falso, e il falso costava il
          // doppio. `$insert_id` toglie i doppioni solo a parità di istante:
          // browser e server mandano lo stesso evento in due momenti diversi,
          // quindi PostHog li contava tutti e due. Fatturato e numero di
          // acquisti risultavano doppi, e ogni tasso di conversione poggiava su
          // quel numero. Adesso l'evento parte SOLO da qui: il browser non lo
          // manda più, perché il server è il posto dove il fatto è certo — chi
          // chiude la scheda dopo aver pagato ha comunque un ordine.
          // La chiave resta, e serve ancora: protegge dal ritentativo del server.
          $insert_id: `order_placed:${a.orderId}`,
          // Da dove arriva: serve a capire quanto pesava il buco del browser.
          origine: 'server',
          // Il gruppo dell'esperimento, con lo stesso nome che il browser
          // attacca a tutti gli altri eventi (`<esperimento>_variant`): così in
          // PostHog l'acquisto si filtra come qualunque altro evento, invece di
          // dover ricucire le persone a mano.
          ...Object.fromEntries(
            Object.entries(a.varianti ?? {}).map(([esperimento, variante]) => [
              `${esperimento}_variant`,
              variante,
            ]),
          ),
        }),
      }),
      // La misura non tiene in ostaggio la risposta a Stripe: se PostHog è
      // lento si molla, l'ordine è già fatto.
      signal: AbortSignal.timeout(3000),
    });
    if (!risposta.ok) {
      logger.warn('[analytics] acquisto non registrato', { orderId: a.orderId, stato: risposta.status });
    }
  } catch (e) {
    logger.warn('[analytics] acquisto non registrato', { orderId: a.orderId, e });
  }
}
