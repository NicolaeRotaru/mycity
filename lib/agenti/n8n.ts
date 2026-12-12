// IL FILO CON n8n — il motore della scheda del cliente (lo stesso del 26/11, già acceso):
//   avvia:     POST  <N8N_SCHEDA_URL>/scheda-venditore            (flusso 14)  → mette il lavoro in coda e risponde subito
//   risultato: GET   <N8N_SCHEDA_URL>/scheda-venditore-risultato  (flusso 14b) → «in_corso», «pronta» o «errore»
//   elenco:    POST  <N8N_SCHEDA_URL>/venditori-scheda            (flusso 14c, azione «elenco») → le schede di un agente
// Il segreto viaggia nell'intestazione x-scheda-segreto (variabile N8N_SCHEDA_SEGRETO su Vercel, progetto mycity);
// n8n ne conosce solo l'impronta (sha256). Senza il segreto l'AD non parte: l'agente ha solo la prima scheda.
// Il lavoro di IA lo fa l'AD col piano Max («90 · Chiedi all'AD»): nessuna API a pagamento.

import { logger } from '@/lib/logger';

export type Lavoro = { flusso: string; compito: string; dati: unknown; schema: unknown };
export type StatoLavoro = {
  stato: 'in_corso' | 'pronta' | 'errore' | 'sconosciuto';
  venditore?: string | null; prima?: unknown; risultato?: unknown; avvisi?: string[]; errore?: string | null; secondi?: number | null;
};
export type SchedaInElenco = { lavoro: string; nome: string; stato: string; iniziato: number | null };
/** L'elenco e, se non si è potuto leggere, perché: «non ne hai» (`errore: null`) non è «non so» (`errore` pieno). */
export type ElencoSchede = { dati: SchedaInElenco[]; errore: string | null };

const base = () => (process.env.N8N_SCHEDA_URL?.trim() || 'https://n8n-shdy.sliplane.app/webhook').replace(/\/+$/, '');
const segreto = () => process.env.N8N_SCHEDA_SEGRETO?.trim() || '';
export const adCollegato = () => segreto().length >= 24;

const comeJson = (t: string): unknown => { try { return JSON.parse(t); } catch { return null; } };
const oggetto = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/**
 * Il corpo che il flusso 14 riceve: `venditore` è l'email dell'agente. È una funzione a parte perché la prova di
 * contratto (tests/unit/agenti/contratto-n8n.test.ts) lo fa passare dal nodo vero «Controlla il lavoro»: il
 * 26/11 il collaudo ha trovato che sito e n8n si aspettavano due forme diverse, e nessuna prova se ne accorgeva.
 */
export function corpoLavoro(lavoro: string, venditore: string, nome: string, prima: unknown, job: Lavoro) {
  return { lavoro, venditore, nome, prima, ...job };
}

/**
 * Gli errori di rete dopo i quali n8n di sicuro NON ha il lavoro: la connessione non si è nemmeno aperta (vedi
 * anche il `catch` di `avviaLavoro`). Ogni altro errore (tempo scaduto, connessione caduta a metà) lascia il dubbio.
 */
const MAI_ARRIVATO = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH']);
const codiceDiRete = (e: unknown): string | null => {
  const c = (e as { cause?: { code?: unknown } } | null)?.cause?.code;
  return typeof c === 'string' ? c : null;
};

/**
 * Esito dell'avvio. `forseArrivato` (10/12/2026, collaudo del pulsante «Genera il mio sito»): n8n non ha confermato
 * ma il lavoro può averlo preso lo stesso — tempo scaduto, connessione caduta a metà, una risposta che non è né un
 * sì né un no sicuro (500, 504, 524…). Misurato: con n8n lento (9 secondi) tre pressioni hanno fatto tre lavori
 * veri, e chi leggeva solo `ok` li credeva non partiti. Il campo è facoltativo: chi guarda solo `ok` (gli ordini
 * di SDG, pezzi-dell-ordine.ts) si comporta come prima.
 *
 * Quarto giro (regola di Nicola del 10/12 alle 11:57: una pressione conta solo se il sito arriva). Il dubbio non
 * costa più niente al negozio: una corsa nel dubbio aspetta i suoi 45 minuti e, se il sito non arriva, il database
 * restituisce la pressione. Qui si dice «di sicuro non arrivato» solo quando è certo, per restituire subito senza
 * aspettare: la porta chiusa, il nome che non si trova, il certificato, la connessione che non si apre, e le
 * risposte che dicono no (4xx — il flusso 14 risponde 401 al segreto sbagliato e 400 al lavoro storto — 502 e 503).
 * Sbagliare nell'altra direzione farebbe buttare un sito vero: nel dubbio, si aspetta.
 */
export type EsitoAvvio = { ok: boolean; errore?: string; forseArrivato?: true };

export async function avviaLavoro(lavoro: string, venditore: string, nome: string, prima: unknown, job: Lavoro): Promise<EsitoAvvio> {
  if (!adCollegato()) return { ok: false, errore: 'il collegamento con l’AD non è ancora acceso (manca N8N_SCHEDA_SEGRETO su Vercel)' };
  try {
    const r = await fetch(`${base()}/scheda-venditore`, {
      method: 'POST', signal: AbortSignal.timeout(8000), cache: 'no-store',
      headers: { 'content-type': 'application/json', 'x-scheda-segreto': segreto() },
      body: JSON.stringify(corpoLavoro(lavoro, venditore, nome, prima, job)),
    });
    const corpo = oggetto(comeJson(await r.text()));
    if (r.ok && corpo?.ok === true) return { ok: true };
    const errore = corpo?.errore ? String(corpo.errore).slice(0, 200) : `n8n ha risposto ${r.status}${corpo ? '' : ' senza conferma'}`;
    const diceDiNo = (r.status >= 400 && r.status < 500) || r.status === 502 || r.status === 503;
    return diceDiNo ? { ok: false, errore } : { ok: false, errore, forseArrivato: true };
  } catch (e) {
    // Ricollaudo del 10/12: «mai arrivato» non è solo la connessione rifiutata. Anche un reset durante il `connect`,
    // un certificato non valido o la connessione chiusa durante la stretta di mano TLS fermano la richiesta prima
    // che parta: n8n non ha niente, e contarla consumerebbe il tetto senza nessun sito fatto. Resta un dubbio, e lo
    // si accetta: «other side closed» o «read ECONNRESET» su una connessione riusata, che con la fetch non si
    // distinguono da una caduta a metà del lavoro (n8n può averlo preso): quelli restano `forseArrivato`.
    const c = (e as { cause?: { syscall?: unknown; message?: unknown } } | null)?.cause;
    const codice = codiceDiRete(e) ?? '';
    const maiArrivato = MAI_ARRIVATO.has(codice)
      || /^(ERR_TLS_|ERR_SSL_|CERT_|UNABLE_TO_|DEPTH_ZERO_SELF_SIGNED_CERT$|SELF_SIGNED_CERT_IN_CHAIN$)/.test(codice)
      || c?.syscall === 'connect'
      || (typeof c?.message === 'string' && c.message.includes('before secure TLS connection was established'));
    if (maiArrivato) return { ok: false, errore: 'n8n non risponde' };
    return { ok: false, errore: 'n8n non risponde', forseArrivato: true };
  }
}

export async function leggiLavoro(lavoro: string): Promise<StatoLavoro> {
  if (!adCollegato()) return { stato: 'sconosciuto', errore: 'collegamento con l’AD non acceso' };
  try {
    const r = await fetch(`${base()}/scheda-venditore-risultato?lavoro=${encodeURIComponent(lavoro)}`, {
      signal: AbortSignal.timeout(8000), headers: { 'x-scheda-segreto': segreto() }, cache: 'no-store',
    });
    const corpo = oggetto(comeJson(await r.text()));
    if (!r.ok || !corpo || typeof corpo.stato !== 'string') return { stato: 'sconosciuto', errore: `n8n ha risposto ${r.status}` };
    const json = (v: unknown) => (typeof v === 'string' ? comeJson(v) : v);
    const avvisi = json(corpo.avvisi);
    return {
      stato: (['in_corso', 'pronta', 'errore'] as const).includes(corpo.stato as 'in_corso') ? (corpo.stato as StatoLavoro['stato']) : 'sconosciuto',
      venditore: typeof corpo.venditore === 'string' ? corpo.venditore.toLowerCase() : null,
      prima: json(corpo.prima), risultato: json(corpo.risultato),
      avvisi: Array.isArray(avvisi) ? avvisi.map((a) => String(a ?? '').trim()).filter(Boolean) : [],
      errore: corpo.errore ? String(corpo.errore).slice(0, 300) : null,
      secondi: typeof corpo.secondi === 'number' ? corpo.secondi : null,
    };
  } catch {
    return { stato: 'sconosciuto', errore: 'n8n non risponde' };
  }
}

/**
 * Le ultime schede di un agente (al massimo 20), dalla tabella n8n «Schede per il venditore», e perché non si
 * sono lette se è andata male: un elenco vuoto con `errore: null` vuol dire davvero «non ne hai».
 */
export async function leggiElencoSchede(email: string): Promise<ElencoSchede> {
  if (!adCollegato()) return { dati: [], errore: 'collegamento con l’AD non acceso' };
  try {
    const r = await fetch(`${base()}/venditori-scheda`, {
      method: 'POST', signal: AbortSignal.timeout(8000), cache: 'no-store',
      headers: { 'content-type': 'application/json', 'x-scheda-segreto': segreto() },
      body: JSON.stringify({ azione: 'elenco', email }),
    });
    const corpo = oggetto(comeJson(await r.text()));
    if (!r.ok || !Array.isArray(corpo?.schede)) {
      const errore = `n8n ha risposto ${r.status}${r.ok ? ' senza l’elenco' : ''}`;
      logger.warn('[agente-schede] elenco non letto', { errore });
      return { dati: [], errore };
    }
    const dati = (corpo.schede as unknown[]).map(oggetto).filter((s): s is Record<string, unknown> => !!s && typeof s.lavoro === 'string').slice(0, 20)
      .map((s) => ({ lavoro: String(s.lavoro), nome: String(s.nome ?? 'Scheda'), stato: String(s.stato ?? 'in_corso'), iniziato: typeof s.iniziato === 'number' ? s.iniziato : null }));
    return { dati, errore: null };
  } catch {
    logger.warn('[agente-schede] elenco non letto: n8n non risponde');
    return { dati: [], errore: 'n8n non risponde' };
  }
}

/** Solo le schede, senza il perché (chi non lo mostra). Per distinguere guasto e «nessuna» usare `leggiElencoSchede`. */
export async function elencoSchede(email: string): Promise<SchedaInElenco[]> {
  return (await leggiElencoSchede(email)).dati;
}
