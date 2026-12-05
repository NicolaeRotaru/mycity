// lib/ai/client.ts
import Anthropic from '@anthropic-ai/sdk';
import { env } from '@/lib/env';
import { AI_NEGOZI_ACCESA, SCHEDA_DALLA_FOTO_ACCESA } from '@/lib/funzioni-al-lancio';
import type { STRUMENTO_SCHEDA_DALLA_FOTO } from '@/lib/scheda-dalla-foto';

/**
 * Client Anthropic centralizzato — server-only.
 *
 * Esperti senior consultati:
 * - Staff Backend: "Un solo punto di costruzione del client SDK. Niente
 *   `new Anthropic` sparso nelle route: chiave letta una volta, singleton
 *   riusato, errore di config tipizzato e gestibile a monte."
 * - FinOps/ML: "Tabella prezzi versionata nel codice = telemetria di costo
 *   deterministica e auditabile, base per il pannello 'Spesa AI'."
 * - Security: "Mai loggare la chiave. Mai importare questo modulo lato client."
 */

/**
 * Prezzi Anthropic in USD per milione di token (fonte: claude.com/pricing).
 * `input`/`output` sono le tariffe base. La cache si deriva dai moltiplicatori
 * standard (vedi CACHE_MULTIPLIER). La conversione in EUR usa un tasso fisso
 * conservativo (USD_EUR) per non dipendere da una FX live e mantenere i log
 * riproducibili.
 */
export const PRICE_PER_MTOK = {
  'claude-haiku-4-5-20251001': { input: 1, output: 5 },
  'claude-sonnet-4-5': { input: 3, output: 15 },
  // 1/11/2026 — Il sostituto pronto di claude-sonnet-4-5 (che Anthropic spegne
  // il 30/11/2026): stessa tariffa, accetta tool_choice forzato come lo usano
  // le nostre rotte. Si accende solo con AI_MODELLO_VISION / AI_MODELLO_SMART.
  // claude-sonnet-5-5 NON sta qui di proposito: rifiuta tool_choice {type:'tool'}.
  'claude-sonnet-4-6': { input: 3, output: 15 },
  // 5/12/2026 — Il modello della «scheda dalla foto» (MODELLO_SCHEDA_DALLA_FOTO,
  // qui sotto). Tariffa per richieste fino a 100.000 token d'ingresso; sopra
  // costa cinque volte tanto (0,50 / 2,50), ma una lettura da foto ne usa
  // poche migliaia. Fonte: guida ufficiale Anthropic dei modelli, 3/11/2026.
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
} as const;

export type ModelId = keyof typeof PRICE_PER_MTOK;

/**
 * 1/11/2026 — IL MODELLO GRANDE SI SPEGNE IL 30 NOVEMBRE.
 *
 * claude-sonnet-4-5 serve a tutte le funzioni che guardano le foto o
 * ragionano. Era scritto qui a mano: cambiarlo voleva dire un rilascio del
 * codice, il giorno sbagliato. Ora il modello di «vision» e di «smart» si
 * sceglie con una variabile d'ambiente (AI_MODELLO_VISION / AI_MODELLO_SMART),
 * con lo stesso default di prima. Si accetta SOLO un modello che ha una riga
 * prezzi: un nome sconosciuto renderebbe il costo NaN e il freno di spesa
 * cieco, quindi resta il default e lo si dice nel log.
 */
// 12/11/2026 (R04-002) — Il predefinito e' claude-sonnet-4-6: stesso prezzo di
// claude-sonnet-4-5, che il 30/11/2026 si spegne. Senza variabile su Vercel le
// funzioni foto/ragionamento sarebbero morte quel giorno. CAMBIA IL MODELLO IN
// PRODUZIONE (a parita' di prezzo); le variabili restano per sceglierne un altro.
export const MODELLO_PREDEFINITO: ModelId = 'claude-sonnet-4-6';

/** Modelli che Anthropic ritira, con il giorno dello spegnimento (AAAA-MM-GG). */
export const MODELLI_RITIRATI: Partial<Record<ModelId, string>> = {
  'claude-sonnet-4-5': '2026-11-30',
};

export function eModelloConPrezzo(id: unknown): id is ModelId {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(PRICE_PER_MTOK, id);
}

export function modelloDaAmbiente(nomeVariabile: string, predefinito: ModelId = MODELLO_PREDEFINITO): ModelId {
  const grezzo = process.env[nomeVariabile]?.trim();
  if (!grezzo) return predefinito;
  // R04-002 (revisione) — Un modello ritirato scritto nella variabile, dal
  // giorno dello spegnimento in poi, non si usa: si torna al predefinito attivo.
  const ritiratoDal = eModelloConPrezzo(grezzo) ? MODELLI_RITIRATI[grezzo] : undefined;
  if (ritiratoDal && new Date().toISOString().slice(0, 10) >= ritiratoDal) {
    console.error(`[ai] ${nomeVariabile}=${grezzo} e' un modello ritirato dal ${ritiratoDal}: si usa ${predefinito}.`);
    return predefinito;
  }
  if (eModelloConPrezzo(grezzo)) return grezzo;
  console.warn(`[ai] ${nomeVariabile} indica un modello senza prezzo in PRICE_PER_MTOK: resta ${predefinito}.`);
  return predefinito;
}

/**
 * Dal giorno dello spegnimento in poi, un modello ritirato ancora in uso si
 * segnala come errore operativo: e' il guasto che sta per arrivare (o e' gia'
 * arrivato), non un dettaglio. Restituisce true se ha segnalato.
 */
export function segnalaModelloRitirato(model: ModelId, adesso: Date = new Date()): boolean {
  const giorno = MODELLI_RITIRATI[model];
  if (!giorno) return false;
  if (adesso.toISOString().slice(0, 10) < giorno) return false;
  console.error(
    `[ai] Il modello ${model} e' ritirato dal ${giorno}: impostare AI_MODELLO_VISION / AI_MODELLO_SMART su un modello attivo (es. claude-sonnet-4-6).`,
  );
  return true;
}

/**
 * 5/12/2026 — IL MODELLO DELLA SCHEDA DALLA FOTO.
 *
 * La lettura da foto andava sul modello «vision» (claude-sonnet-4-6, 3 $ e
 * 15 $ per milione di token). Leggere una foto e un'etichetta e riempire un
 * modulo e' un'estrazione: il compito per cui e' fatto il modello piccolo.
 * claude-haiku-5-5 costa trenta volte meno, legge le immagini, ha la finestra
 * da un milione di token e accetta lo strumento forzato (tool_choice
 * {type:'tool'}) che le due rotte usano. Il resto degli strumenti resta sul
 * modello di prima. Si puo' cambiare con AI_MODELLO_SCHEDA_DALLA_FOTO (solo
 * modelli con una riga prezzi).
 *
 * Differenze di cui le rotte tengono conto: pensa da solo se non gli si dice
 * niente (il pensiero conta nei max_tokens; con lo strumento forzato salta il
 * pensiero), e puo' rifiutare una richiesta con stop_reason «refusal» (gestito
 * in lib/ai/run.ts: AiRifiutoError).
 */
export const MODELLO_SCHEDA_DALLA_FOTO: ModelId = modelloDaAmbiente('AI_MODELLO_SCHEDA_DALLA_FOTO', 'claude-haiku-5-5');

/** Modelli usati dal marketplace. */
export const MODELS: { readonly fast: ModelId; readonly vision: ModelId; readonly smart: ModelId; readonly scheda: ModelId } = {
  fast: 'claude-haiku-4-5-20251001',
  vision: modelloDaAmbiente('AI_MODELLO_VISION'),
  smart: modelloDaAmbiente('AI_MODELLO_SMART'),
  scheda: MODELLO_SCHEDA_DALLA_FOTO,
};

export type ModelRole = keyof typeof MODELS;

/** Moltiplicatori cache (relativi al prezzo input base). */
export const CACHE_MULTIPLIER = { write5m: 1.25, read: 0.1 } as const;

/**
 * Tasso USD→EUR fisso e conservativo. La telemetria di costo non richiede
 * precisione FX al centesimo; un valore versionato evita chiamate di rete e
 * rende i log riproducibili. Aggiornabile in un singolo punto.
 */
export const USD_EUR = 0.92;

/**
 * #195 — La ricerca sul web si paga a richiesta, non a token: dieci dollari
 * ogni mille ricerche (tariffa Anthropic, versionata qui accanto ai prezzi per
 * milione di token). Non essendo contata, la spesa vera degli endpoint che
 * cercano — diagnosi, codice a barre, le due chat — risultava piu' bassa del
 * vero, e il freno di spesa si accendeva troppo tardi.
 */
export const USD_PER_WEB_SEARCH = 0.01;

export type AiUsageTokens = {
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number; // cache_creation_input_tokens
  cacheReadTokens: number; // cache_read_input_tokens
  /** Ricerche web fatte dal modello in questa chiamata (si pagano a richiesta). */
  webSearchRequests?: number;
};

/**
 * 27/8/2026 (R155) — LO SCONTO DEL LOTTO ERA SCRITTO SOLO NEI COMMENTI.
 *
 * L'intestazione di `lib/ai/batch.ts` dice, da quando esiste, «Batch = -50%
 * sul token». Il conto del costo non lo sapeva: applicava la tariffa piena, e
 * il numero che finiva nel tetto giornaliero e nella telemetria era circa il
 * doppio di quello che pagavamo davvero. Il tetto scattava prima del dovuto, e
 * il giorno in cui si decide quale funzione conviene guardando quel numero, si
 * decide su un dato gonfiato.
 *
 * Lo sconto vive qui, accanto alla tabella dei prezzi, cioè in un punto solo.
 */
export const SCONTO_LOTTO = 0.5;

/**
 * Stima il costo (in EUR) di una chiamata dato il modello e i token usati.
 * I token "input" passati sono i soli token non-cache (uncached): l'SDK
 * riporta input base, cache-write e cache-read in campi separati, quindi non
 * c'è doppio conteggio.
 *
 * `batch: true` per le richieste mandate con la Message Batches API, che
 * Anthropic fattura a metà tariffa. La ricerca sul web si paga a richiesta e
 * non è scontata (e nel lotto non c'è).
 */
export function estimateCostEur(
  model: ModelId,
  usage: AiUsageTokens,
  opts: { batch?: boolean } = {},
): number {
  const price = PRICE_PER_MTOK[model];
  const sconto = opts.batch ? SCONTO_LOTTO : 1;
  const perToken = (usd: number) => (usd * sconto) / 1_000_000;
  const usd =
    usage.inputTokens * perToken(price.input) +
    usage.outputTokens * perToken(price.output) +
    usage.cacheWriteTokens * perToken(price.input * CACHE_MULTIPLIER.write5m) +
    usage.cacheReadTokens * perToken(price.input * CACHE_MULTIPLIER.read) +
    (usage.webSearchRequests ?? 0) * USD_PER_WEB_SEARCH;
  return usd * USD_EUR;
}

/** Codice d'errore stabile per "chiave AI non configurata". */
export const AI_NOT_CONFIGURED = 'AI_NOT_CONFIGURED' as const;

/** Errore tipizzato con `code`, così le route possono distinguerlo. */
export class AiConfigError extends Error {
  readonly code = AI_NOT_CONFIGURED;
  constructor(message = 'Servizio AI non configurato.') {
    super(message);
    this.name = 'AiConfigError';
  }
}

let _client: Anthropic | null = null;

/**
 * R03-010 — Il tempo di UNA chiamata al modello, e i ritentativi dell'SDK.
 *
 * Prima: 60 s e un ritentativo. L'SDK ritenta anche dopo un timeout, quindi una
 * chiamata a un fornitore che non risponde durava 60 + 0,5 + 60 = 120,5 s, e le
 * rotte app/api/ai/** hanno 120 s (vercel.json): Vercel spegneva la funzione
 * prima che il negozio leggesse l'errore chiaro di mapAiError (e senza «AI call
 * failed» nel registro non partiva neanche l'allarme). Le rotte che chiamano
 * prima il filtro arrivavano oltre i 240 s.
 *
 * Adesso un tentativo solo, sempre da 60 s: una risposta lunga che arrivava al
 * primo tentativo arriva ancora (accorciare il tentativo era la cura tolta il
 * 15/11, che faceva cadere proprio quelle), e la chiamata resta sotto i 120 s
 * con il margine per il filtro e per l'errore. Un guasto passeggero non si
 * ritenta da solo: il negoziante legge l'errore chiaro e riprova lui.
 */
export const TEMPO_TENTATIVO_AI_MS = 60_000;
export const RITENTATIVI_AI = 0;

/**
 * Restituisce il singleton Anthropic. Lancia `AiConfigError`
 * (code = AI_NOT_CONFIGURED) se la chiave non è presente.
 * Server-only: non importare da componenti client.
 */
export function getAnthropic(strumento?: typeof STRUMENTO_SCHEDA_DALLA_FOTO): Anthropic {
  // 31/10/2026 — L'interruttore «AI per i negozi» lo legge il server, qui.
  // Prima lo leggevano solo le pagine: il freno vero era la chiave mancante, e
  // chi l'avesse messa su Vercel per un altro motivo riaccendeva tutte le rotte
  // /api/ai, /api/vision e il resto mentre la pagina diceva «spento». Ogni
  // chiamata al modello passa da qui, quindi spento vuol dire nessuna chiamata,
  // come senza chiave. Va prima del singleton: un client già costruito non
  // deve scavalcare lo spegnimento.
  //
  // 5/12/2026 — La «scheda dalla foto» ha un interruttore suo
  // (lib/scheda-dalla-foto.ts): passa solo chi dichiara di essere quello
  // strumento. Le altre chiamate restano ferme finche' AI_NEGOZI_ACCESA e' spento.
  // Gli interruttori si leggono qui, a ogni chiamata (non una copia presa all'avvio).
  const permessa = AI_NEGOZI_ACCESA || (strumento === 'scheda-dalla-foto' && SCHEDA_DALLA_FOTO_ACCESA);
  if (!permessa) {
    throw new AiConfigError('Gli strumenti AI per i negozi non sono ancora attivi.');
  }
  if (_client) return _client;
  const apiKey = env.anthropicKey();
  if (!apiKey) throw new AiConfigError();
  // 180 — Senza tetto di tempo, l'SDK aspetta fino a dieci minuti e ritenta due
  // volte: mezz'ora appesa su una singola richiesta, con la connessione del
  // negoziante bloccata e la rotta serverless che paga il tempo. Un minuto è più
  // di quanto serva a qualunque risposta utile.
  _client = new Anthropic({ apiKey, timeout: TEMPO_TENTATIVO_AI_MS, maxRetries: RITENTATIVI_AI });
  return _client;
}

/** SOLO per test: azzera il singleton tra i casi. */
export function __resetAnthropicClient(): void {
  _client = null;
}
