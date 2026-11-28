/**
 * Le impostazioni del registratore degli errori, in un posto solo.
 *
 * #236 — L'accensione stava dentro un `useEffect` di un componente React
 * (SentryProvider), cioè partiva DOPO il primo disegno della pagina. Il guasto
 * peggiore — quello che rompe l'applicazione mentre si carica, prima che React
 * arrivi a montare qualcosa — succedeva sempre prima, e non veniva registrato
 * da nessuno. Il registratore era acceso per tutti gli errori tranne il tipo
 * che conta di più.
 *
 * Ora l'accensione vive in `instrumentation-client.ts`, che Next esegue prima
 * del primo disegno. Le impostazioni sono qui perché le usano tutti e due.
 */

import { hasConsent } from '@/lib/consent';
import { ambienteSentry } from './ambiente';
import { indirizzoSenzaDatiPersonali } from './indirizzo-senza-dati-personali';
import { testoSenzaRecapiti } from './filmato-senza-dati-personali';

export const SENTRY_DSN = process.env.NEXT_PUBLIC_SENTRY_DSN;

/** La quota delle misure di velocità adesso: 10% col consenso statistico, altrimenti niente. */
export function quotaDelleMisure(): number {
  return typeof window !== 'undefined' && hasConsent('analytics') ? 0.1 : 0;
}

export function opzioniSentry() {
  // La registrazione dello schermo (session replay) resta legata al consenso:
  // è l'unica parte che riprende quello che la persona fa. Il resto — gli
  // errori — è interesse legittimo e non aspetta il banner.
  const analyticsOk = typeof window !== 'undefined' && hasConsent('analytics');
  return {
    dsn: SENTRY_DSN,
    // S10 (5/11/2026) — Le misure di velocità partivano dal 10% delle pagine
    // anche senza consenso, con l'indirizzo intero. Adesso solo col consenso
    // statistico, e passano dalla stessa pulizia degli errori.
    //
    // 12/11/2026 (R08-023) — Il consenso si chiede A OGNI MISURA, non una volta all'avvio.
    // Prima qui c'era `tracesSampleRate: analyticsOk ? 0.1 : 0`: un numero calcolato quando
    // la pagina partiva. Chi toglieva il consenso dal banner continuava a essere misurato
    // su una pagina su dieci finché non ricaricava — e il sito è a pagina singola, si
    // naviga a lungo senza ricaricare. La revoca deve valere subito (art. 7.3 GDPR).
    // Sentry chiama `tracesSampler` all'inizio di ogni misura.
    tracesSampler: () => quotaDelleMisure(),
    replaysSessionSampleRate: analyticsOk ? 0.05 : 0,
    replaysOnErrorSampleRate: analyticsOk ? 1.0 : 0,
    // R187 — `NODE_ENV` su Vercel dice `production` anche per le anteprime.
    environment: ambienteSentry(),
    // 🟡-11: non inviare PII di default (IP/cookie/header). Esplicito anche se è
    // il default dell'SDK, così non regredisce se cambia in futuro.
    sendDefaultPii: false,
    ignoreErrors: [
      'ResizeObserver loop limit exceeded',
      'Non-Error promise rejection captured',
      'AbortError',
      'NetworkError when attempting to fetch resource',
    ],
    // Onda 3 (R11-001, cucitura B) — Erano `(event: any): any`. L'evento esce com'è entrato, ripulito:
    // un metodo generico va bene sia per gli errori sia per le misure, coi tipi di Sentry.
    beforeSendTransaction<E>(event: E): E {
      return ripulisciEvento(event);
    },
    beforeSend<E>(event: E): E {
      return ripulisciEvento(event);
    },
  };
}

/**
 * La pulizia dei dati personali, una sola per errori e misure (S10, 5/11/2026):
 * prima valeva solo per gli errori (beforeSend), e le misure di velocità
 * mandavano l'indirizzo intero della pagina.
 */
/** Un pezzo dell'evento letto come oggetto, o `null` se non lo è. */
type Campi = Record<string, unknown>;
const campi = (v: unknown): Campi | null => (v && typeof v === 'object' ? (v as Campi) : null);

/**
 * Onda 3 (R11-001, cucitura B) — Era `(event: any): any`. L'evento esce com'è entrato (lo stesso
 * oggetto, ripulito sul posto); dentro, ogni pezzo si legge come oggetto solo dopo averlo
 * controllato (`campi`), invece di fidarsi di un tipo «qualunque». Le regole sono le stesse di prima.
 */
export function ripulisciEvento<E>(evento: E): E {
  const event = campi(evento);
  if (!event) return evento;
  // 🟡-11: scrub difensivo di PII — cookie, header (Authorization), body e
  // identità utente (teniamo solo l'id per correlare, mai email/ip).
  const request = campi(event.request);
  if (request) {
    delete request.cookies;
    delete request.headers;
    delete request.data;
    /**
     * 27/8/2026 (R161) — L'INDIRIZZO DELLA PAGINA USCIVA INTERO.
     *
     * Questa pulizia cancellava cookie, intestazioni e corpo, e lasciava
     * `request.url`. Ma l'errore che si vuole di più è proprio quello che
     * scoppia mentre qualcuno cerca, e l'indirizzo di quella pagina è
     * `/search?q=…`: cioè il testo che la persona aveva appena scritto,
     * allegato all'errore e mandato fuori. Stessa cosa per
     * `query_string`, che è la stessa informazione nel campo accanto.
     */
    if (typeof request.url === 'string') {
      const pulito = indirizzoSenzaDatiPersonali(request.url);
      if (pulito) request.url = pulito;
      else delete request.url;
    }
    delete request.query_string;
  }
  /**
   * 27/8/2026 (R161) — Le briciole raccontano da quale pagina a quale
   * pagina si è passati: sono indirizzi anche loro, e portavano dentro la
   * stessa ricerca.
   */
  if (Array.isArray(event.breadcrumbs)) {
    for (const briciola of event.breadcrumbs) {
      const dati = campi(campi(briciola)?.data);
      if (!dati) continue;
      for (const campo of ['url', 'from', 'to'] as const) {
        const valore = dati[campo];
        if (typeof valore !== 'string') continue;
        const pulito = indirizzoSenzaDatiPersonali(valore);
        if (pulito) dati[campo] = pulito;
        else delete dati[campo];
      }
    }
  }
  // Revisione S10 — Le misure portano anche gli span (chiamate di rete della
  // pagina): descrizione e dati possono contenere l'indirizzo con la ricerca.
  if (Array.isArray(event.spans)) {
    for (const elemento of event.spans) {
      const span = campi(elemento);
      if (span && typeof span.description === 'string' && /[/?]/.test(span.description)) {
        const [metodo, ...resto] = span.description.split(' ');
        const indirizzo = resto.length ? resto.join(' ') : metodo;
        const pulito = indirizzoSenzaDatiPersonali(indirizzo);
        span.description = pulito ? (resto.length ? `${metodo} ${pulito}` : pulito) : '[nascosto]';
      }
      ripulisciDatiDelloSpan(span?.data);
    }
  }
  /**
   * 17/11/2026 (R32-025) — LA MISURA STESSA PORTAVA L'INDIRIZZO INTERO.
   *
   * Gli span figli erano ripuliti, la misura no: l'SDK scrive l'indirizzo della pagina
   * (`url.full`, con la ricerca e il pezzo dopo il cancelletto) nei dati della misura,
   * `contexts.trace.data`, e sul server anche `http.target`, `http.url` e il `referer`.
   * Gli errori del server lo allegano in `contexts.nextjs.request_path`.
   */
  const contexts = campi(event.contexts);
  ripulisciDatiDelloSpan(campi(contexts?.trace)?.data);
  const nextjs = campi(contexts?.nextjs);
  if (nextjs && typeof nextjs.request_path === 'string') {
    const pulito = indirizzoSenzaDatiPersonali(nextjs.request_path);
    if (pulito) nextjs.request_path = pulito;
    else delete nextjs.request_path;
  }
  const user = campi(event.user);
  if (user) {
    delete user.email;
    delete user.ip_address;
    delete user.username;
  }
  /**
   * 28/11/2026 (R10-008, onda 2) — IL TESTO DELL'ERRORE USCIVA COM'ERA.
   *
   * Il logger oscura email e telefoni prima di passare a Sentry, ma gli errori che dal logger non
   * passano arrivavano qui in chiaro: `onRequestError` del server (instrumentation.ts), le pagine
   * di errore (gli error.tsx sotto app/ e app/global-error.tsx), le promesse rifiutate del browser
   * (lib/analytics/sentry.tsx), l'edge. «Nessun ordine per mario.rossi@gmail.com» o «telefono
   * 333 1234567 non valido» finivano nel titolo dell'errore. Qui passa ogni evento (beforeSend del
   * server, dell'edge e del browser): il testo dell'eccezione, il messaggio e le briciole della
   * console si ripuliscono con la stessa rete del filmato dello schermo.
   */
  const eccezioni = campi(event.exception)?.values;
  if (Array.isArray(eccezioni)) {
    for (const elemento of eccezioni) {
      const ex = campi(elemento);
      if (ex && typeof ex.value === 'string') ex.value = testoSenzaRecapiti(ex.value);
    }
  }
  if (typeof event.message === 'string') event.message = testoSenzaRecapiti(event.message);
  const logentry = campi(event.logentry);
  if (logentry && typeof logentry.message === 'string') logentry.message = testoSenzaRecapiti(logentry.message);
  if (Array.isArray(event.breadcrumbs)) {
    for (const elemento of event.breadcrumbs) {
      const briciola = campi(elemento);
      if (!briciola) continue;
      if (typeof briciola.message === 'string') briciola.message = testoSenzaRecapiti(briciola.message);
      // R10-008 (collaudo) — La briciola della console porta anche gli argomenti com'erano
      // (`data.arguments`, integrazione console dell'SDK): il messaggio qui sopra è la loro copia
      // unita e oscurata, quindi gli argomenti grezzi non partono.
      const dati = campi(briciola.data);
      if (dati && 'arguments' in dati) {
        delete dati.arguments;
      }
    }
  }
  return evento;
}

/**
 * 17/11/2026 (R32-025) — I campi in cui l'SDK (browser, server, edge) scrive un indirizzo
 * intero: della strada si tiene tutto, dei parametri solo il nome.
 */
const CAMPI_CON_INDIRIZZO = ['url', 'http.url', 'url.full', 'http.target', 'http.request.header.referer'] as const;
/** I campi che portano solo la ricerca, il pezzo dopo il cancelletto o l'indirizzo IP: via. */
const CAMPI_DA_TOGLIERE = ['http.query', 'url.query', 'http.fragment', 'url.fragment', 'http.client_ip', 'client.address'] as const;

function ripulisciDatiDelloSpan(grezzi: unknown): void {
  if (!grezzi || typeof grezzi !== 'object') return;
  const dati = grezzi as Record<string, unknown>;
  for (const campo of CAMPI_CON_INDIRIZZO) {
    if (typeof dati[campo] !== 'string') continue;
    const pulito = indirizzoSenzaDatiPersonali(dati[campo]);
    if (pulito) dati[campo] = pulito;
    else delete dati[campo];
  }
  for (const campo of CAMPI_DA_TOGLIERE) delete dati[campo];
}
