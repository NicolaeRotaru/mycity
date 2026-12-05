// lib/ai/run.ts
import type Anthropic from '@anthropic-ai/sdk';
import type { NextResponse } from 'next/server';
import { ApiErrors } from '@/lib/api/responses';
import { logger } from '@/lib/logger';
import { getAnthropic, estimateCostEur, segnalaModelloRitirato, type ModelId } from '@/lib/ai/client';
import type { STRUMENTO_SCHEDA_DALLA_FOTO } from '@/lib/scheda-dalla-foto';
import {
  aggiungiSpesaCents,
  prenotaSpesaNelContoCondiviso,
  spesaDiOggiCents,
  statoContoCondiviso,
  ultimaSpesaNotaCents,
} from '@/lib/ai/tettoSpesa';
import { decidiSpesaAi, euroInCents, leggiCopieAttese } from '@/lib/ai/decisioneTettoSpesa';

/**
 * Esecuzione centralizzata di `messages.create`.
 *
 * Esperti senior consultati:
 * - Staff Backend: "Un solo path per ogni chiamata LLM: caching del prompt,
 *   telemetria di costo, mapping errori → ApiErrors. Le route non parlano mai
 *   direttamente con l'SDK."
 * - Prompt Engineer: "Input utente SEMPRE come dato dentro `messages`, mai
 *   nel system. Il system (istruzioni) è separato e cacheabile: confine netto
 *   = difesa contro prompt injection."
 * - Security: "Mai loggare l'errore raw (può contenere frammenti di chiave o
 *   input). Solo status code + feature."
 */

/** Blocco di testo per il system prompt, con cache opzionale. */
type SystemBlock = Anthropic.TextBlockParam;

export type RunMessageArgs = {
  /** Etichetta feature per la telemetria (es. 'ai-description', 'vision-extract'). */
  feature: string;
  /** ID modello già risolto (usare MODELS.fast / .vision / .smart). */
  model: ModelId;
  max_tokens: number;
  /**
   * Istruzioni di sistema. Stringa o blocchi. Vengono cacheate (ephemeral).
   * Tenere QUI le istruzioni; i dati utente vanno in `messages`.
   */
  system?: string | SystemBlock[];
  messages: Anthropic.MessageParam[];
  /**
   * Tool schema opzionali (custom e/o server tool come web_search). L'ultimo
   * tool *custom* (con `input_schema`) riceve cache_control ephemeral.
   */
  tools?: Anthropic.ToolUnion[];
  tool_choice?: Anthropic.MessageCreateParams['tool_choice'];
  /**
   * Cosa farne se il modello si ferma perche' ha finito i token concessi.
   *
   * Assente = `rifiuta`, ed e' il punto di tutto: chi chiama non deve
   * RICORDARSI di controllare, deve DICHIARARE che una risposta a meta' gli va
   * bene. Chi non dice niente ottiene il comportamento sicuro.
   */
  seTagliata?: 'rifiuta' | 'accetta';
  /**
   * R29-003 (da R21-002) — Tempo di UN tentativo, per chi sa di chiedere una risposta lunga.
   * Assente = il tempo del client (60 s, lib/ai/client.ts). Chi lo alza deve fare il conto con il
   * tempo della rotta (vedi lib/ai/regole-copilot.ts).
   */
  timeoutMs?: number;
  /**
   * R29-003 (da R21-002) — Nessun ritentativo: una chiamata lunga che scade non ha più il tempo
   * per rifarsi, e ogni tentativo è una generazione intera da pagare.
   */
  senzaRitentativi?: boolean;
  /**
   * 5/12/2026 — Lo strumento che chiama, quando ha un interruttore suo
   * (lib/scheda-dalla-foto.ts). Passa a getAnthropic: senza, vale solo
   * l'interruttore di tutti gli strumenti AI.
   */
  strumento?: typeof STRUMENTO_SCHEDA_DALLA_FOTO;
  /**
   * 5/12/2026 — Il negozio che spende. Con questo campo la chiamata entra nel
   * tetto del negozio per la giornata (controllaTettoNegozio, qui sotto):
   * un venditore solo non puo' consumare il budget di tutti.
   */
  negozioId?: string;
  /** Quanto pensa il modello (output_config.effort). Assente = il predefinito del modello. */
  effort?: 'low' | 'medium' | 'high';
};

export type RunMessageResult<TInput = unknown> = {
  /** Testo unito di tutti i blocchi `text` (trim). Vuoto se nessun testo. */
  text: string;
  /** Input del primo blocco `tool_use`, se presente. */
  toolInput?: TInput;
  stopReason: Anthropic.Message['stop_reason'];
  /**
   * La risposta si e' fermata a meta' perche' erano finiti i token concessi.
   * Vero solo per chi ha chiesto `seTagliata: 'accetta'`: agli altri la
   * chiamata lancia e questa casella non arriva mai a essere letta.
   */
  tagliata: boolean;
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheWriteTokens: number;
    cacheReadTokens: number;
    estCostEur: number;
  };
  /** Risposta SDK grezza (escape hatch). */
  raw: Anthropic.Message;
};

/**
 * Applica cache_control ephemeral all'ultimo blocco di system. Caching
 * incrementale: il prefisso stabile (istruzioni) viene riusato tra chiamate,
 * abbattendo il costo di input.
 */
function buildSystem(system: RunMessageArgs['system']): string | SystemBlock[] | undefined {
  if (system === undefined) return undefined;
  const blocks: SystemBlock[] =
    typeof system === 'string' ? [{ type: 'text', text: system }] : system;
  if (blocks.length === 0) return undefined;
  return blocks.map((b, i) =>
    i === blocks.length - 1 ? { ...b, cache_control: { type: 'ephemeral' } } : b,
  );
}

/**
 * Applica cache_control ephemeral all'ultimo tool *custom* (con `input_schema`):
 * schema stabile riusabile. I server tool (es. web_search) non vengono cacheati
 * qui per non spostare il breakpoint di cache su una definizione gestita da Anthropic.
 */
function withToolCache(
  tools: Anthropic.ToolUnion[] | undefined,
): Anthropic.ToolUnion[] | undefined {
  if (!tools || tools.length === 0) return tools;
  let lastCustom = -1;
  tools.forEach((t, i) => {
    if ('input_schema' in t) lastCustom = i;
  });
  if (lastCustom === -1) return tools;
  return tools.map((t, i) =>
    i === lastCustom ? { ...t, cache_control: { type: 'ephemeral' } } : t,
  );
}

/**
 * 27/8/2026 (R156) — IL PUNTO DI ROTTURA DELLA CACHE SUL PEZZO CHE PESA.
 *
 * `buildSystem` e `withToolCache` mettono la cache sulle istruzioni e sullo
 * strumento: la parte piccola e stabile. Nelle due chat il pezzo grosso sta
 * altrove — il primo messaggio utente, che porta il catalogo del venditore,
 * fino a dieci miniature e le foto mandate ora, e viene ricostruito identico a
 * ogni turno. Su una conversazione di dieci messaggi pagavamo dieci volte lo
 * stesso catalogo e le stesse dieci immagini: la voce di costo piu' grossa
 * delle chat era l'unica che la cache non toccava.
 *
 * Il punto di rottura va in FONDO al contesto, non dopo la conversazione:
 * quello che viene dopo cambia a ogni turno, e un punto di rottura che si
 * sposta non fa riusare niente. Anthropic ne ammette quattro; qui il terzo.
 */
export function conCacheDelContesto(
  blocchi: Anthropic.ContentBlockParam[],
): Anthropic.ContentBlockParam[] {
  if (blocchi.length === 0) return blocchi;
  return blocchi.map((b, i) =>
    i === blocchi.length - 1 ? ({ ...b, cache_control: { type: 'ephemeral' } } as Anthropic.ContentBlockParam) : b,
  );
}

/**
 * Il freno di spesa giornaliero verso Anthropic.
 *
 * 27/8/2026 (R135 · R142) — IL CONTATORE ERA IN MEMORIA DI UNA COPIA SOLA.
 *
 * Qui c'era `const _aiBudget = { spentEur: 0, resetAt: Date.now() }`, con un
 * commento che dichiarava la cosa «accettabile: si azzera a ogni cold start».
 * Su Vercel non e' accettabile: ogni richiesta puo' finire su una copia diversa
 * e ogni copia nasce col contatore vuoto, quindi «venti euro al giorno»
 * diventava venti euro moltiplicati per il numero di copie accese. Il tetto
 * c'era, ma non frenava: la prima notizia di un ciclo impazzito sarebbe
 * arrivata con la fattura.
 *
 * Adesso il conto sta in un posto solo — `lib/ai/tettoSpesa.ts`, tabella
 * `ai_spend_daily` — con la casella del giorno di calendario. Le firme dei due
 * ganci sono le stesse di prima tranne che ora sono asincrone: leggere e
 * scrivere un numero condiviso e' un giro di rete, non un'assegnazione.
 */
/**
 * 12/11/2026 (R04-017) — LE CHIAMATE PARTITE INSIEME LEGGEVANO TUTTE LO STESSO
 * «SPESO».
 *
 * Il controllo guardava solo quanto era gia' registrato, e la spesa si
 * registrava a risposta arrivata: dieci chiamate partite nello stesso secondo
 * vedevano tutte lo stesso numero e passavano tutte, anche se insieme
 * sforavano il tetto. Adesso chi passa il controllo PRENOTA la sua stima
 * (`_inVoloCents`) nello stesso istante in cui decide, senza un `await` in
 * mezzo: la chiamata dopo la vede gia'. La prenotazione si toglie quando la
 * chiamata finisce (e la spesa vera e' registrata), anche se fallisce.
 * Il confronto e' «speso + in volo + questa stima», non solo «speso».
 */
let _inVoloCents = 0;

/**
 * 17/11/2026 (R03-013) — LE CHIAMATE IN VOLO DI TUTTE LE COPIE.
 *
 * La prenotazione di R04-017 (`_inVoloCents`, qui sopra) vale dentro una
 * copia: due copie che partono nello stesso istante leggono lo stesso «speso»,
 * non vedono l'una la stima dell'altra e passano tutte e due. Qui la stima si
 * prenota anche nel contatore condiviso che il sito usa gia' per i freni
 * (Upstash, come lib/rate-limit.ts), PRIMA di leggere lo speso: l'INCRBY e'
 * atomico, quindi di due chiamate quella che arriva seconda vede la prima.
 * La spesa vera si registra prima di togliere la prenotazione.
 *
 * Le chiavi sono a finestre di cinque minuti (una chiamata AI dura al massimo
 * 300 s, vercel.json) e si legge la finestra di prima, quella di adesso e
 * quella dopo: una prenotazione che una copia spenta non toglie sparisce da
 * sola in pochi minuti invece di stringere il tetto per tutto il giorno.
 * Senza Upstash (o se non risponde) si torna alla prenotazione della copia.
 */
const FINESTRA_IN_VOLO_MS = 5 * 60_000;
const VITA_CHIAVE_IN_VOLO_S = 15 * 60;

async function contatoreCondiviso(comandi: Array<Array<string | number>>): Promise<unknown[] | null> {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  try {
    const res = await fetch(`${url}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(comandi.map((c) => c.map(String))),
      signal: AbortSignal.timeout(500),
    });
    if (!res.ok) return null;
    const dati = (await res.json()) as Array<{ result?: unknown; error?: unknown }>;
    if (!Array.isArray(dati) || dati.some((d) => d?.error)) return null;
    return dati.map((d) => d?.result);
  } catch {
    return null;
  }
}

/**
 * Prenota `cents` fra le chiamate in volo di tutte le copie. Torna quanto hanno
 * gia' prenotato le ALTRE chiamate e la funzione che toglie la prenotazione;
 * `null` se il contatore condiviso non c'e' o non risponde. Non lancia mai.
 */
async function prenotaInVoloCondiviso(
  cents: number,
  adesso: number = Date.now(),
): Promise<{ altriCents: number; libera: () => Promise<void> } | null> {
  if (!Number.isFinite(cents) || cents <= 0) return null;
  const finestra = Math.floor(adesso / FINESTRA_IN_VOLO_MS);
  const chiave = (n: number) => `ai:tetto:in-volo:${n}`;
  const mia = chiave(finestra);
  const risposta = await contatoreCondiviso([
    ['INCRBY', mia, cents],
    ['EXPIRE', mia, VITA_CHIAVE_IN_VOLO_S, 'NX'],
    ['MGET', chiave(finestra - 1), mia, chiave(finestra + 1)],
  ]);
  if (!risposta) return null;
  const valori = Array.isArray(risposta[2]) ? (risposta[2] as unknown[]) : [];
  const totale = valori.reduce<number>((somma, v) => somma + Math.max(0, Number(v) || 0), 0);
  let liberata = false;
  return {
    altriCents: Math.max(0, totale - cents),
    libera: async () => {
      if (liberata) return;
      liberata = true;
      await contatoreCondiviso([
        ['DECRBY', mia, cents],
        ['EXPIRE', mia, VITA_CHIAVE_IN_VOLO_S, 'NX'],
      ]);
    },
  };
}

/** Solo per le prove. */
export function __inVoloSpesaAiCents(): number {
  return _inVoloCents;
}

export async function controllaTettoSpesaAi(feature: string, stimaCents: number = 0): Promise<() => Promise<void>> {
  const limitEur = Number(process.env.AI_GLOBAL_DAILY_BUDGET_EUR ?? 0);
  if (!(limitEur > 0)) return async () => undefined; // nessun tetto configurato: niente giro di rete
  const stima = Number.isFinite(stimaCents) && stimaCents > 0 ? Math.ceil(stimaCents) : 0;
  // R03-013 — Fra copie diverse: la stima si prenota nel contatore condiviso
  // PRIMA di leggere lo speso (prenotaInVoloCondiviso, qui sopra).
  const condivisa = await prenotaInVoloCondiviso(stima);
  const letti = await spesaDiOggiCents();
  // 28/11/2026 (R02-002, onda 2) — In rete la stima entra nel conto condiviso
  // PRIMA della chiamata, con un passo solo che controlla il tetto e scrive: le
  // copie si vedono l'una con l'altra anche senza Upstash, e se la scrittura non
  // riesce non si parte. Senza la funzione nel database si resta qui sotto, come prima.
  if (Number.isFinite(letti)) {
    const nelConto = await prenotaSpesaNelContoCondiviso(stima, euroInCents(limitEur));
    if (nelConto.esito === 'prenotata') {
      // La prenotazione nel conto vale per tutte le copie: quella in Upstash non serve piu'.
      await condivisa?.libera();
      return nelConto.restituisci;
    }
    if (nelConto.esito === 'guasto') {
      logger.warn('ai_spesa_sconosciuta', { feature, limitEur, contoCondiviso: true, prenotazione: 'non riuscita' });
      await condivisa?.libera();
      throw AiCallError.perSpesaSconosciuta(feature);
    }
    if (nelConto.esito === 'tetto') {
      logger.warn('ai_budget_exceeded', { feature, spentEur: letti / 100, limitEur, motivo: 'tetto_superato', contoCondiviso: true });
      await condivisa?.libera();
      throw AiCallError.perTettoSpesa(feature);
    }
  }
  // R04-017 (revisione) — Una lettura vecchia non abbassa lo speso: vale il
  // piu' alto fra quello letto e l'ultimo totale noto a questa copia.
  const giaSpesiCents = Math.max(letti, ultimaSpesaNotaCents());
  const conto = statoContoCondiviso();
  // Le prenotazioni delle altre copie contano solo se il conto e' quello del
  // sito: con il conto della copia (ripiego) vale la quota della copia.
  const altriInVoloCents = condivisa && conto.condiviso ? Math.max(_inVoloCents, condivisa.altriCents) : _inVoloCents;
  // Da qui alla prenotazione nessun await: e' quello che rende il controllo
  // e la prenotazione un passo solo dentro questa copia.
  const spesiCents = giaSpesiCents + altriInVoloCents + Math.max(0, stima - 1);
  /**
   * 8/9/2026 (lotto gravi, corsia 11) — QUI C'ERA UN CONFRONTO SOLO, E VALEVA
   * DUE COSE OPPOSTE.
   *
   * `spesiCents >= euroInCents(limitEur)` si comportava allo stesso modo che il
   * conto fosse quello del SITO o quello di UNA COPIA. In produzione era il
   * secondo — la tabella condivisa non e' mai stata applicata la' — quindi il
   * tetto valeva per copia: tre copie in aria, tre volte il tetto, e la prima
   * notizia sarebbe stata la fattura. Adesso decide
   * `lib/ai/decisioneTettoSpesa.ts`, che sa distinguerli e stringe la quota di
   * questa copia quando il conto in comune non c'e' piu'.
   */
  const decisione = decidiSpesaAi({
    tettoEur: limitEur,
    spesaCents: spesiCents,
    conto,
    copieAttese: leggiCopieAttese(process.env.AI_COPIE_ATTESE),
  });
  if (!decisione.consentito) {
    // 26/11/2026 (R20-008) — «Non so quanto si e' speso» non e' «il budget e'
    // finito». Il conto condiviso che non risponde (un timeout, la pausa del
    // circuito) e' un guasto di minuti: diventa un errore temporaneo suo, e il
    // negoziante non legge «riprova domani».
    if (decisione.motivo === 'spesa_sconosciuta') {
      logger.warn('ai_spesa_sconosciuta', { feature, limitEur, contoCondiviso: conto.condiviso });
      await condivisa?.libera();
      throw AiCallError.perSpesaSconosciuta(feature);
    }
    logger.warn('ai_budget_exceeded', {
      feature,
      spentEur: spesiCents / 100,
      limitEur,
      tettoEffettivoEur: decisione.tettoEffettivoCents / 100,
      motivo: decisione.motivo,
      contoCondiviso: !decisione.ripiegoDurevole,
    });
    await condivisa?.libera();
    throw AiCallError.perTettoSpesa(feature);
  }
  _inVoloCents += stima;
  let liberata = false;
  return async () => {
    if (liberata) return;
    liberata = true;
    _inVoloCents = Math.max(0, _inVoloCents - stima);
    await condivisa?.libera();
  };
}

/**
 * 5/12/2026 — IL TETTO DEL NEGOZIO PER LA GIORNATA.
 *
 * L'unico tetto era quello di tutto il sito (AI_GLOBAL_DAILY_BUDGET_EUR, qui
 * sopra): un venditore solo, con dieci letture ogni cinque minuti, poteva
 * consumarlo tutto e lasciare gli altri negozi a «riprova domani».
 *
 * Adesso ogni chiamata che dichiara il negozio (`negozioId`) PRENOTA la sua
 * stima nel conto del negozio di oggi prima di partire, e a risposta arrivata
 * la stima si corregge con la spesa vera. Se la prenotazione sfora il tetto,
 * la chiamata non parte. Il conto sta nel contatore condiviso (Upstash, lo
 * stesso del freno qui sopra) a micro-euro interi; se Upstash non c'e' o non
 * risponde, vale il conto di questa copia (piu' largo, mai assente).
 *
 * Il tetto: AI_TETTO_NEGOZIO_GIORNO_EUR. Assente vale 0,50 €. Un valore rotto
 * (zero, negativo, testo) NON toglie il tetto: si torna al predefinito.
 */
export const TETTO_NEGOZIO_GIORNO_PREDEFINITO_EUR = 0.5;
const MICRO_PER_EURO = 1_000_000;
const VITA_CHIAVE_NEGOZIO_S = 2 * 24 * 60 * 60;

export function tettoNegozioGiornoMicro(grezzo: string | undefined = process.env.AI_TETTO_NEGOZIO_GIORNO_EUR): number {
  const valore = grezzo === undefined || grezzo.trim() === '' ? NaN : Number(grezzo);
  const eur = Number.isFinite(valore) && valore > 0 ? valore : TETTO_NEGOZIO_GIORNO_PREDEFINITO_EUR;
  return Math.round(eur * MICRO_PER_EURO);
}

/** Il giorno di calendario di Piacenza (AAAA-MM-GG): il conto riparte a mezzanotte italiana. */
export function giornoDiPiacenza(adesso: Date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' }).format(adesso);
}

const _contoNegozioDellaCopia = new Map<string, number>();

/** Solo per le prove. */
export function __azzeraContoNegozi(): void {
  _contoNegozioDellaCopia.clear();
}

export type PrenotazioneNegozio = {
  /** Corregge la stima con la spesa vera (in euro). Zero se la chiamata non e' arrivata al fornitore. */
  chiudi: (spesaVeraEur: number) => Promise<void>;
};

export async function controllaTettoNegozio(
  feature: string,
  negozioId: string,
  stimaEur: number,
  adesso: Date = new Date(),
): Promise<PrenotazioneNegozio> {
  const tetto = tettoNegozioGiornoMicro();
  // Un negozio senza nome non e' «nessun tetto»: la chiamata non parte.
  if (typeof negozioId !== 'string' || negozioId.trim() === '') {
    logger.warn('ai_tetto_negozio', { feature, motivo: 'negozio_senza_id' });
    throw AiCallError.perTettoNegozio(feature);
  }
  // Una stima che non e' un numero vale quanto il tetto intero: non si parte alla cieca.
  const stima = Number.isFinite(stimaEur) && stimaEur > 0 ? Math.ceil(stimaEur * MICRO_PER_EURO) : tetto;
  const chiave = `ai:negozio:${negozioId}:${giornoDiPiacenza(adesso)}`;

  // Un comando solo, l'INCRBY: e' quello che conta. La scadenza si mette a parte e un suo
  // errore non conta (con l'EXPIRE ... NX nello stesso giro un errore faceva rispondere null
  // dopo che l'INCRBY era gia' scritto, e la prenotazione restava appesa per tutto il giorno).
  const condiviso = await contatoreCondiviso([['INCRBY', chiave, stima]]);
  if (condiviso) await contatoreCondiviso([['EXPIRE', chiave, VITA_CHIAVE_NEGOZIO_S]]);
  if (condiviso) {
    const totale = Number(condiviso[0]);
    if (!Number.isFinite(totale) || totale > tetto) {
      await contatoreCondiviso([['DECRBY', chiave, stima]]);
      logger.warn('ai_tetto_negozio', { feature, negozioId, tettoEur: tetto / MICRO_PER_EURO, contoCondiviso: true });
      throw AiCallError.perTettoNegozio(feature);
    }
    let chiusa = false;
    return {
      chiudi: async (spesaVeraEur: number) => {
        if (chiusa) return;
        chiusa = true;
        const vera = Number.isFinite(spesaVeraEur) && spesaVeraEur > 0 ? Math.ceil(spesaVeraEur * MICRO_PER_EURO) : 0;
        const differenza = vera - stima;
        if (differenza !== 0) await contatoreCondiviso([['INCRBY', chiave, differenza]]);
      },
    };
  }

  // Ripiego: il conto di questa copia. Nessun await fra lettura e scrittura.
  const gia = _contoNegozioDellaCopia.get(chiave) ?? 0;
  if (gia + stima > tetto) {
    logger.warn('ai_tetto_negozio', { feature, negozioId, tettoEur: tetto / MICRO_PER_EURO, contoCondiviso: false });
    throw AiCallError.perTettoNegozio(feature);
  }
  _contoNegozioDellaCopia.set(chiave, gia + stima);
  let chiusa = false;
  return {
    chiudi: async (spesaVeraEur: number) => {
      if (chiusa) return;
      chiusa = true;
      const vera = Number.isFinite(spesaVeraEur) && spesaVeraEur > 0 ? Math.ceil(spesaVeraEur * MICRO_PER_EURO) : 0;
      _contoNegozioDellaCopia.set(chiave, Math.max(0, (_contoNegozioDellaCopia.get(chiave) ?? 0) - stima + vera));
    },
  };
}

/**
 * Quanto puo' costare al massimo una chiamata, prima di farla: l'ingresso
 * stimato dal testo (circa 4 caratteri a token; un'immagine conta 1600 token,
 * non i byte del suo base64) e l'uscita al massimo concesso (`max_tokens`).
 */
export function stimaCostoChiamataCents(args: Pick<RunMessageArgs, 'model' | 'max_tokens' | 'system' | 'messages' | 'tools'>): number {
  let caratteri = 0;
  let immagini = 0;
  const conta = (v: unknown): void => {
    if (typeof v === 'string') { caratteri += v.length; return; }
    if (Array.isArray(v)) { for (const x of v) conta(x); return; }
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (o.type === 'image' || o.type === 'document') { immagini++; return; }
      if (typeof o.text === 'string') { caratteri += o.text.length; return; }
      if ('content' in o) { conta(o.content); return; }
      caratteri += JSON.stringify(o).length;
    }
  };
  conta(args.system ?? '');
  conta(args.messages);
  if (args.tools) caratteri += JSON.stringify(args.tools).length;
  // 5/12/2026 — Le ricerche sul web si pagano a richiesta (circa un centesimo l'una): nella
  // verifica della foto valgono quaranta volte la scheda. Prima la stima non le contava, e il
  // tetto prenotava meno di quanto la chiamata poteva costare. Si conta il massimo dichiarato.
  let ricercheWeb = 0;
  for (const t of args.tools ?? []) {
    if ((t as { type?: string }).type?.startsWith('web_search')) {
      const max = Number((t as { max_uses?: number }).max_uses);
      ricercheWeb += Number.isFinite(max) && max > 0 ? max : 5;
    }
  }
  const eur = estimateCostEur(args.model, {
    inputTokens: Math.ceil(caratteri / 4) + immagini * 1600,
    outputTokens: Math.max(0, args.max_tokens),
    cacheWriteTokens: 0,
    cacheReadTokens: 0,
    webSearchRequests: ricercheWeb,
  });
  return Number.isFinite(eur) && eur > 0 ? Math.ceil(eur * 100) : 0;
}

/**
 * S10 (5/11/2026) — Il conto condiviso e' in centesimi interi. Prima ogni
 * chiamata entrava con almeno un centesimo: il filtro anti-contenuti, che costa
 * circa 0,0006 €, veniva contato quindici volte tanto e il tetto si
 * consumava prima del dovuto. Adesso le frazioni si accumulano in questa copia
 * e al conto vanno solo centesimi interi, arrotondati per eccesso.
 */
let _creditoCents = 0;

export async function registraSpesaAi(costEur: number): Promise<void> {
  if (!Number.isFinite(costEur) || costEur <= 0) return;
  // Revisione S10 — Si arrotonda per ECCESSO e il di piu' resta come credito di
  // questa copia: le chiamate piccole che seguono lo consumano. Cosi' il conto
  // condiviso non scende mai sotto la spesa vera (una copia che muore perde al
  // massimo meno di un centesimo gia' contato, non uno non contato).
  const cents = costEur * 100;
  if (cents <= _creditoCents) {
    _creditoCents -= cents;
    return;
  }
  const mancano = cents - _creditoCents;
  const interi = Math.ceil(mancano);
  _creditoCents = interi - mancano;
  await aggiungiSpesaCents(interi);
}

/** Errore lanciato quando l'SDK fallisce; porta lo status per il mapping. */
export class AiCallError extends Error {
  constructor(
    readonly feature: string,
    readonly status: number | undefined,
    readonly cause?: unknown,
    /** Secondi di attesa dichiarati da Anthropic, quando l'header c'è. */
    readonly retryAfterSec?: number,
    /**
     * 6/9/2026 — DUE COSE DIVERSE ARRIVAVANO CON LO STESSO 503.
     *
     * Il freno di spesa nostro e un guasto di Anthropic usano lo stesso codice.
     * `mapAiError` non poteva distinguerli, e traduceva OGNI 503 in «Budget AI
     * giornaliero esaurito. Riprova domani.»: un negoziante che caricava il
     * catalogo alle dieci di mattina, durante un guasto di due minuti del
     * fornitore, leggeva «riprova domani» e smetteva per la giornata.
     *
     * Lo status resta 503 (le rotte che lo guardano non cambiano
     * comportamento): quello che si aggiunge è il motivo, cioè chi ha frenato.
     *
     * 26/11/2026 (R20-008) — `spesa_sconosciuta`: il conto della spesa di oggi
     * non si e' potuto leggere. Non e' il tetto: e' un guasto di minuti.
     */
    readonly motivo?: 'tetto_spesa' | 'spesa_sconosciuta' | 'tetto_negozio',
  ) {
    super(`AI call failed (${feature}, status=${status ?? 'n/a'})`);
    this.name = 'AiCallError';
  }

  /** Il freno di spesa giornaliero: nostro, non del fornitore. */
  static perTettoSpesa(feature: string): AiCallError {
    return new AiCallError(feature, 503, undefined, undefined, 'tetto_spesa');
  }

  /** 5/12/2026 — Il negozio ha finito la sua parte di oggi: gli altri negozi continuano. */
  static perTettoNegozio(feature: string): AiCallError {
    return new AiCallError(feature, 503, undefined, undefined, 'tetto_negozio');
  }

  /** Il conto della spesa di oggi non risponde: non sappiamo se si puo' spendere. Temporaneo. */
  static perSpesaSconosciuta(feature: string): AiCallError {
    return new AiCallError(feature, 503, undefined, undefined, 'spesa_sconosciuta');
  }
}

/**
 * 3/9/2026 (R-lotto) — UNA RISPOSTA TAGLIATA A META' NON E' UNA RISPOSTA.
 *
 * Quando il modello finisce i token che gli abbiamo concesso si ferma dove
 * capita e lo dichiara: `stop_reason = 'max_tokens'`. Il testo si interrompe a
 * meta' parola; il blocco `tool_use` — cioe' il JSON con dentro nome,
 * descrizione o verdetto — arriva monco, e l'SDK lo consegna lo stesso come
 * oggetto, con i campi che era riuscito a scrivere.
 *
 * `runMessage` restituiva `stopReason` gia' da prima. Il guaio era che restava
 * una casella da guardare: nessuna delle diciassette chiamate la guardava, e
 * una descrizione tagliata a meta' finiva in vetrina, un verdetto di
 * conformita' interrotto passava per «prodotto a posto».
 *
 * Restituire il dato non basta, perche' si puo' dimenticare. Adesso il taglio
 * non e' un'informazione: e' un errore, e chi vuole la risposta a meta' deve
 * chiederla per nome (`seTagliata: 'accetta'`).
 */
export class AiRispostaTagliataError extends AiCallError {
  constructor(
    feature: string,
    /** Il tetto di token che ha fermato il modello: serve per capire di quanto alzarlo. */
    readonly maxTokens: number,
  ) {
    super(feature, 502);
    this.name = 'AiRispostaTagliataError';
  }
}

/**
 * 5/12/2026 — IL MODELLO PUO' DIRE DI NO.
 *
 * I modelli nuovi hanno dei filtri di sicurezza: quando rifiutano rispondono
 * 200 con stop_reason «refusal» e senza strumento chiamato. Le rotte leggevano
 * «nessun tool_use» e dicevano «Risposta AI inattesa. Riprova.»: il negoziante
 * riprovava la stessa foto, e la pagavamo ogni volta. Adesso il rifiuto e' un
 * errore suo, che dice di cambiare foto invece di riprovare. Il costo resta
 * contato (la chiamata si paga lo stesso).
 */
export class AiRifiutoError extends AiCallError {
  constructor(feature: string) {
    super(feature, 422);
    this.name = 'AiRifiutoError';
  }
}

function extractStatus(err: unknown): number | undefined {
  return typeof err === 'object' && err !== null && 'status' in err
    ? (err as { status?: number }).status
    : undefined;
}

/**
 * 22/8/2026 — QUANTO ASPETTARE, DETTO DA CHI CI STA LIMITANDO.
 *
 * Quando Anthropic ci limita rispondeva sempre «riprova fra un minuto», una
 * costante scritta nel codice, senza nessun rapporto con la finestra vera. Se
 * la finestra era di dieci secondi il venditore aspettava per niente; se era
 * di cinque minuti riprovava quattro volte a vuoto.
 *
 * L'header `retry-after` di quella risposta lo dice. Qui lo si legge — dagli
 * `Headers` del fetch o da un oggetto semplice, perché l'SDK usa entrambe le
 * forme — e si accetta solo un numero di secondi sensato: sotto zero o sopra
 * l'ora non è un'attesa, è un valore rotto.
 */
export function extractRetryAfter(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null || !('headers' in err)) return undefined;
  const headers = (err as { headers?: unknown }).headers;
  let grezzo: unknown;
  if (headers instanceof Headers) grezzo = headers.get('retry-after');
  else if (typeof headers === 'object' && headers !== null) {
    grezzo = (headers as Record<string, unknown>)['retry-after'];
  }
  const secondi = Number(grezzo);
  if (!Number.isFinite(secondi) || secondi <= 0 || secondi > 3600) return undefined;
  return Math.ceil(secondi);
}

/**
 * 5/12/2026 — Al negoziante, sulla scheda dalla foto, non si parla di «AI»
 * (CONTESTO_BUSINESS §2.1): si dice cosa non e' andato, non con che cosa.
 * Le altre rotte tengono i messaggi di prima.
 */
export function senzaParolaAi(messaggio: string): string {
  const frasi: Array<[string, string]> = [
    ['Budget AI giornaliero esaurito. Riprova domani.', 'Le letture di oggi sono finite. Domani si riparte; intanto puoi compilare la scheda a mano.'],
    ['Risposta AI inattesa. Riprova.', 'Non sono riuscito a leggere la foto. Riprova.'],
    ['Servizio AI non configurato sul server.', 'La scheda dalla foto non è ancora attiva.'],
    ['Servizio AI momentaneamente non disponibile. Riprova fra qualche minuto.', 'La lettura della foto non è disponibile in questo momento. Riprova fra qualche minuto.'],
    ['Servizio AI non disponibile in questo momento. Riprova fra qualche minuto.', 'La lettura della foto non è disponibile in questo momento. Riprova fra qualche minuto.'],
    ['Servizio AI non disponibile.', 'La lettura della foto non è disponibile.'],
    ['Funzione AI momentaneamente non disponibile.', 'La lettura della foto non è disponibile in questo momento.'],
    ['Errore nel servizio AI. Riprova.', 'La lettura della foto non è riuscita. Riprova.'],
  ];
  for (const [prima, dopo] of frasi) if (messaggio === prima) return dopo;
  return messaggio.replace(/\s*\bAI\b/g, '');
}

/** Mappa errori SDK → ApiErrors. Non logga MAI l'errore raw. */
export function mapAiError(err: unknown, feature: string, opzioni: { perLaFoto?: boolean } = {}): NextResponse {
  const t = (m: string): string => (opzioni.perLaFoto ? senzaParolaAi(m) : m);
  const status = err instanceof AiCallError ? err.status : extractStatus(err);
  logger.error('AI call failed', { feature, status }); // solo status, mai raw
  // La risposta c'era, ma finiva a meta': non e' un guasto del servizio, ed e'
  // giusto dirlo con parole diverse — chi legge deve capire che riprovando (o
  // chiedendo meno roba in una volta) la cosa puo' andare a buon fine.
  if (err instanceof AiRispostaTagliataError) {
    return ApiErrors.badGateway(t('La risposta si e interrotta prima della fine. Riprova.'));
  }
  if (err instanceof AiRifiutoError) {
    return ApiErrors.invalidRequest(
      opzioni.perLaFoto
        ? 'Non riesco a leggere questa foto. Prova con un\'altra foto del prodotto, oppure compila la scheda a mano.'
        : 'Non riesco a rispondere a questa richiesta. Prova a scriverla in un altro modo.',
    );
  }
  if (status === 401) return ApiErrors.unavailable(t('Servizio AI non disponibile.'));
  if (status === 429) {
    // L'attesa la dichiara Anthropic; 60 secondi solo se non la dichiara.
    // Il margine casuale evita che tutti i venditori fermati insieme
    // ripartano nello stesso identico istante.
    const dichiarata =
      err instanceof AiCallError ? err.retryAfterSec : extractRetryAfter(err);
    return ApiErrors.rateLimited((dichiarata ?? 60) + Math.floor(Math.random() * 5));
  }
  // Il freno di spesa è nostro e dura fino a mezzanotte: solo qui ha senso dire
  // «domani». Un 503 che arriva da Anthropic dura tipicamente qualche minuto, e
  // mandare a casa il venditore per un guasto di due minuti gli costa la
  // giornata di lavoro.
  if (err instanceof AiCallError && err.motivo === 'tetto_negozio') {
    return ApiErrors.unavailable(t('Per oggi il tuo negozio ha usato tutte le letture a disposizione. Domani si riparte; intanto puoi compilare la scheda a mano.'));
  }
  if (err instanceof AiCallError && err.motivo === 'tetto_spesa') {
    return ApiErrors.unavailable(t('Budget AI giornaliero esaurito. Riprova domani.'));
  }
  // R20-008 — Il conto della spesa non risponde: il budget non e' finito, e'
  // il conto che per qualche minuto non si legge.
  if (err instanceof AiCallError && err.motivo === 'spesa_sconosciuta') {
    return ApiErrors.unavailable(t('Servizio AI momentaneamente non disponibile. Riprova fra qualche minuto.'));
  }
  if (status === 503) return ApiErrors.unavailable(t('Servizio AI non disponibile in questo momento. Riprova fra qualche minuto.'));
  // 12/11/2026 (R04-002) — Un 404 dal fornitore vuol dire «questo modello non
  // c'e' (piu')»: riprovare non serve. Si dice onestamente e si alza un allarme.
  if (status === 404) {
    logger.error('[ai] il fornitore non trova il modello: controllare AI_MODELLO_VISION / AI_MODELLO_SMART', { feature });
    return ApiErrors.unavailable(t('Funzione AI momentaneamente non disponibile.'));
  }
  return ApiErrors.badGateway(t('Errore nel servizio AI. Riprova.'));
}

/**
 * Esegue una chiamata `messages.create`, registra la telemetria di costo e
 * restituisce un risultato già parsato. In caso di errore SDK lancia
 * `AiCallError` (status estratto), così il chiamante decide come rispondere
 * — oppure usa `mapAiError` per la mappatura standard.
 */
export async function runMessage<TInput = unknown>(
  args: RunMessageArgs,
): Promise<RunMessageResult<TInput>> {
  // Circuit breaker: blocca se si è già superato il budget giornaliero, e
  // prenota la stima di questa chiamata (R04-017) finche' non e' finita.
  const stimaCents = stimaCostoChiamataCents(args);
  // 5/12/2026 — Prima il tetto del negozio: se lui ha finito, il conto del sito non si tocca.
  const delNegozio = args.negozioId !== undefined
    ? await controllaTettoNegozio(args.feature, args.negozioId, stimaCents / 100)
    : null;
  let spesaVeraEur = 0;
  let liberaPrenotazione: (() => Promise<void>) | null = null;
  try {
    liberaPrenotazione = await controllaTettoSpesaAi(args.feature, stimaCents);
    const esito = await eseguiMessaggio<TInput>(args, (eur) => { spesaVeraEur = eur; });
    return esito;
  } finally {
    if (liberaPrenotazione) await liberaPrenotazione();
    await delNegozio?.chiudi(spesaVeraEur);
  }
}

/**
 * R29-003 — Le opzioni di UNA chiamata: il tempo e i ritentativi dichiarati da chi chiama. Senza
 * niente di dichiarato restano quelli del client, come prima.
 */
function opzioniDellaChiamata(args: Pick<RunMessageArgs, 'timeoutMs' | 'senzaRitentativi'>): { timeout?: number; maxRetries?: number } | undefined {
  if (args.timeoutMs === undefined && !args.senzaRitentativi) return undefined;
  return {
    ...(args.timeoutMs !== undefined ? { timeout: args.timeoutMs } : {}),
    ...(args.senzaRitentativi ? { maxRetries: 0 } : {}),
  };
}

async function eseguiMessaggio<TInput>(
  args: RunMessageArgs,
  /** Riceve la spesa vera appena e' nota, anche se poi la risposta si rifiuta (tagliata, rifiuto). */
  spesaNota: (eur: number) => void = () => undefined,
): Promise<RunMessageResult<TInput>> {
  const client = getAnthropic(args.strumento); // può lanciare AiConfigError (gestito a monte)
  // Dal 30/11/2026 un modello ritirato ancora in uso si vede nei log d.errore.
  segnalaModelloRitirato(args.model);

  let response: Anthropic.Message;
  try {
    response = await client.messages.create({
      model: args.model,
      max_tokens: args.max_tokens,
      ...(args.system !== undefined ? { system: buildSystem(args.system) } : {}),
      messages: args.messages,
      ...(args.tools ? { tools: withToolCache(args.tools) } : {}),
      ...(args.tool_choice ? { tool_choice: args.tool_choice } : {}),
      ...(args.effort ? { output_config: { effort: args.effort } } : {}),
    }, opzioniDellaChiamata(args));
  } catch (err) {
    throw new AiCallError(args.feature, extractStatus(err), err, extractRetryAfter(err));
  }

  // Parsing union-safe dei content block.
  let text = '';
  let toolInput: TInput | undefined;
  for (const block of response.content) {
    if (block.type === 'text') {
      text += (text ? ' ' : '') + block.text;
    } else if (block.type === 'tool_use' && toolInput === undefined) {
      toolInput = block.input as TInput;
    }
  }
  text = text.trim();

  // Usage: cache_* sono `number | null` nel tipo SDK 0.32.x → ?? 0.
  const u = response.usage;
  const usageTokens = {
    inputTokens: u.input_tokens,
    outputTokens: u.output_tokens,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    // #195 — Le ricerche sul web si pagano a richiesta e non erano contate.
    webSearchRequests:
      (u as { server_tool_use?: { web_search_requests?: number } }).server_tool_use?.web_search_requests ?? 0,
  };
  const estCostEur = estimateCostEur(args.model, usageTokens);

  // Accumula il costo reale nel conto condiviso dopo la chiamata riuscita.
  spesaNota(estCostEur);
  await registraSpesaAi(estCostEur);

  // Telemetria aggregabile (feature, model, token, € stimati). Esce sempre:
  // #195 — con logger.info in produzione non usciva affatto.
  //
  // 21/11/2026 (R01-004) — I TOKEN NEI LOG SI VEDONO.
  // Il logger oscura ogni chiave che contiene «token» (PII_KEYS in lib/logger.ts: protegge i
  // gettoni d'accesso), quindi `inputTokens` e gli altri uscivano «[redacted]» e nei log la spesa
  // dell'AI non diceva quanti token. I numeri escono con chiavi che non contengono quella parola;
  // `unita` dice che sono token.
  logger.spesa('ai_usage', {
    feature: args.feature,
    model: args.model,
    unita: 'token',
    ingresso: usageTokens.inputTokens,
    uscita: usageTokens.outputTokens,
    cacheScritta: usageTokens.cacheWriteTokens,
    cacheLetta: usageTokens.cacheReadTokens,
    webSearchRequests: usageTokens.webSearchRequests,
    estCostEur: Number(estCostEur.toFixed(6)),
  });

  // IL TAGLIO SI CONTROLLA QUI, DOPO AVER MESSO IL COSTO NEL CONTO.
  //
  // L'ordine non e' un dettaglio: quei token li abbiamo pagati anche se la
  // risposta e' inservibile. Lanciare prima di `registraSpesaAi` renderebbe le
  // chiamate tagliate gratuite nel registro della spesa — e sono proprio quelle
  // che si tende a rilanciare, quindi il tetto giornaliero smetterebbe di
  // vedere la spesa che cresce di piu'.
  // 5/12/2026 — Il rifiuto del modello, dopo aver contato il costo come il taglio.
  if (response.stop_reason === 'refusal') {
    logger.warn('ai_rifiuto', { feature: args.feature, model: args.model });
    throw new AiRifiutoError(args.feature);
  }

  const tagliata = response.stop_reason === 'max_tokens';
  if (tagliata && args.seTagliata !== 'accetta') {
    // R01-004 — Anche qui chiavi senza «token»: il logger le oscurerebbe.
    logger.warn('ai_risposta_tagliata', {
      feature: args.feature,
      model: args.model,
      unita: 'token',
      tettoUscita: args.max_tokens,
      uscita: usageTokens.outputTokens,
    });
    throw new AiRispostaTagliataError(args.feature, args.max_tokens);
  }

  return {
    text,
    toolInput,
    stopReason: response.stop_reason,
    tagliata,
    usage: { ...usageTokens, estCostEur },
    raw: response,
  };
}
