/**
 * «SCRIVI ALL'AD» — IL NEGOZIO SCRIVE ALL'AD DAL SUO PANNELLO (Nicola, 9/12/2026: «collega l'ai del pannello del
 * venditore all'AD, l'ai deve essere quella di AD»; poi, fra le strade possibili, «Arriva a te nell'Ufficio»).
 *
 * Il giro: il negozio scrive qui → il sito manda il messaggio alla porta del Pannello dell'AD
 * (POST <AD_PANNELLO_URL>/api/ufficio/dal-negozio, col segreto NEGOZI_AD_SEGRETO) → nell'Ufficio del Pannello
 * nasce un compito per l'AD, che sul piano Max prepara la bozza della risposta → Nicola la legge e la manda lui al
 * negozio su WhatsApp. Il sito non chiama nessuna intelligenza artificiale e non paga nessuna API.
 *
 * Perché la risposta non arriva da sola, in un minuto: le regole di Anthropic vietano di far passare dal piano Max
 * le richieste fatte per conto dei propri utenti (Claude Code, «Legal and compliance», riletto il 9/12/2026), e
 * Nicola il 9/12 ha escluso l'API a pagamento. L'AD lavora per Nicola, Nicola risponde al negozio.
 *
 * Qui le regole pure (provate da tests/unit/scrivi-all-ad.test.ts) e l'invio, che non ritenta mai da solo:
 * un secondo invio sarebbe un secondo lavoro dell'AD.
 */

export const MIN_MESSAGGIO = 3;
export const MAX_MESSAGGIO = 2000;
export const MAX_TELEFONO = 30;
/** Il segreto più corto che si accetta: lo stesso minimo della porta del Pannello. */
export const SEGRETO_MINIMO = 24;
/** Il Pannello dell'AD, se AD_PANNELLO_URL non dice altro. */
export const PANNELLO_DI_SERIE = 'https://ad-mycity.vercel.app';
export const PERCORSO_PORTA = '/api/ufficio/dal-negozio';
/** Il Pannello scrive nella coda e chiama n8n (fino a ~25 s): la rotta del sito ne ha 30. */
export const ATTESA_MS = 27_000;

export type MessaggioDelNegozio = { testo: string; telefono: string };

/** Il corpo mandato dalla pagina: { testo, telefono? }. Il telefono, se c'è, sostituisce quello del profilo. */
export function leggiMessaggio(corpo: unknown): { ok: true; messaggio: MessaggioDelNegozio } | { ok: false; errore: string } {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return { ok: false, errore: 'Richiesta non leggibile.' };
  const b = corpo as { testo?: unknown; telefono?: unknown };
  const testo = typeof b.testo === 'string' ? b.testo.replace(/\r\n?/g, '\n').trim() : '';
  if (testo.length < MIN_MESSAGGIO) return { ok: false, errore: 'Scrivi cosa ti serve: bastano poche parole.' };
  if (testo.length > MAX_MESSAGGIO) return { ok: false, errore: `Il messaggio è troppo lungo: al massimo ${MAX_MESSAGGIO} caratteri.` };
  const telefono = typeof b.telefono === 'string' ? b.telefono.replace(/\s+/g, ' ').trim() : '';
  if (telefono.length > MAX_TELEFONO) return { ok: false, errore: 'Il numero di telefono è troppo lungo.' };
  if (telefono && (telefono.replace(/\D/g, '').length < 6 || /[^\d\s+().-]/.test(telefono))) {
    return { ok: false, errore: 'Il numero di telefono non sembra giusto: scrivi solo cifre, spazi e il + davanti.' };
  }
  return { ok: true, messaggio: { testo, telefono } };
}

export type ProfiloDelNegozio = {
  id: string;
  store_name?: string | null;
  full_name?: string | null;
  email?: string | null;
  store_phone?: string | null;
  phone?: string | null;
};

/** Il numero a cui rispondere: quello scritto nel modulo, poi il telefono del negozio, poi quello del titolare. */
export function telefonoPerLaRisposta(m: Pick<MessaggioDelNegozio, 'telefono'>, p: ProfiloDelNegozio): string {
  return (m.telefono || p.store_phone || p.phone || '').trim();
}

/** Il corpo per la porta del Pannello: chi è il negozio (dal profilo, letto dal server) e cosa ha scritto. */
export function corpoPerIlPannello(m: MessaggioDelNegozio, p: ProfiloDelNegozio) {
  return {
    negozio: {
      id: p.id,
      nome: (p.store_name || p.full_name || '').trim(),
      telefono: telefonoPerLaRisposta(m, p),
      email: (p.email || '').trim(),
    },
    testo: m.testo,
  };
}

export type Collegamento = { acceso: true; url: string; segreto: string } | { acceso: false; motivo: string };

/** Il collegamento col Pannello dell'AD, secondo le variabili di Vercel. */
export function collegamento(env: { url?: string | null; segreto?: string | null }): Collegamento {
  const segreto = (env.segreto ?? '').trim();
  if (segreto.length < SEGRETO_MINIMO) return { acceso: false, motivo: segreto ? 'NEGOZI_AD_SEGRETO è troppo corto' : 'manca NEGOZI_AD_SEGRETO' };
  const base = ((env.url ?? '').trim() || PANNELLO_DI_SERIE).replace(/\/+$/, '');
  if (!/^https:\/\/[^/\s?#@]+$/.test(base)) return { acceso: false, motivo: 'AD_PANNELLO_URL non è un indirizzo https' };
  return { acceso: true, url: `${base}${PERCORSO_PORTA}`, segreto };
}

export const collegamentoDaAmbiente = (): Collegamento =>
  collegamento({ url: process.env.AD_PANNELLO_URL, segreto: process.env.NEGOZI_AD_SEGRETO });

/**
 * Com'è andato l'invio, in parole per il negozio.
 * arrivato: il Pannello ha preso il messaggio · tetto: troppi messaggi oggi · non_partito: di sicuro non è arrivato
 * · incerto: non si sa (il Pannello può averlo preso), e allora non si invita a rimandarlo.
 */
export type EsitoInvio =
  | { stato: 'arrivato' }
  | { stato: 'tetto'; messaggio: string }
  | { stato: 'non_partito'; messaggio: string }
  | { stato: 'incerto'; messaggio: string };

export const NON_PARTITO = 'Il messaggio non è partito. Riprova fra qualche minuto, o scrivici su WhatsApp.';
export const INCERTO = 'Non sono sicuro che il messaggio sia arrivato. Non rimandarlo subito: se entro domani non ti abbiamo scritto, scrivici su WhatsApp.';

/** Dalla risposta del Pannello all'esito. Solo un 2xx con `ok: true` vale «arrivato». */
export function leggiRispostaPannello(status: number, corpo: unknown): EsitoInvio {
  const c = corpo && typeof corpo === 'object' && !Array.isArray(corpo) ? (corpo as { ok?: unknown; error?: unknown }) : null;
  if (status >= 200 && status < 300 && c?.ok === true) return { stato: 'arrivato' };
  if (status === 429) {
    const detto = typeof c?.error === 'string' && c.error.trim() ? c.error.trim().slice(0, 300) : 'Oggi l’AD ha già ricevuto troppi messaggi: riprova domani, o scrivici su WhatsApp.';
    return { stato: 'tetto', messaggio: detto };
  }
  if (status >= 200 && status < 300) return { stato: 'incerto', messaggio: INCERTO };
  // 400 = messaggio rifiutato · 401/503 = segreto o porta non pronti · 502 = la memoria non l'ha preso: in tutti questi casi non è arrivato.
  if (status >= 400 && status !== 504) return { stato: 'non_partito', messaggio: NON_PARTITO };
  return { stato: 'incerto', messaggio: INCERTO };
}

/** Manda il messaggio al Pannello. Non ritenta. */
export async function mandaAlPannello(c: Extract<Collegamento, { acceso: true }>, corpo: ReturnType<typeof corpoPerIlPannello>): Promise<EsitoInvio> {
  try {
    const r = await fetch(c.url, {
      method: 'POST',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(ATTESA_MS),
      headers: { 'content-type': 'application/json', 'x-mycity-segreto': c.segreto },
      body: JSON.stringify(corpo),
    });
    const j = await r.json().catch(() => null);
    return leggiRispostaPannello(r.status, j);
  } catch {
    return { stato: 'incerto', messaggio: INCERTO };
  }
}
