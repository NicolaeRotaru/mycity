import { NextResponse } from 'next/server';
import type Anthropic from '@anthropic-ai/sdk';
import { rateLimitAsync } from '@/lib/rate-limit';
import { withSellerAuth } from '@/lib/api/middleware';
import { ApiErrors } from '@/lib/api/responses';
import { AI_NEGOZI_ACCESA } from '@/lib/funzioni-al-lancio';
import { env } from '@/lib/env';
import { MODELS, AiConfigError } from '@/lib/ai/client';
import { runMessage, AiCallError, mapAiError } from '@/lib/ai/run';
import { recinta, REGOLA_TESTO_DI_TERZI } from '@/lib/ai/recinto';
import { getAdminSupabase } from '@/lib/supabase/server';
import { colonnaNonTrovata } from '@/lib/db/migrazione-148';
import { logger } from '@/lib/logger';
import { CorpoTroppoGrande, jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';

/**
 * Riepilogo recensioni: sintetizza i feedback degli acquirenti di un prodotto (R03-007: la rotta
 * accetta solo productId, non il negozio) in pro, contro e azioni concrete per il venditore. Le
 * recensioni arrivano come DATO dal client (che le ha già caricate); nessuna
 * scrittura. Modello veloce: è sintesi, non ragionamento complesso.
 */

export const runtime = 'nodejs';

const MAX_REVIEWS = 100;
const MAX_LEN = 1000;

const SYSTEM = `Sei un analista per il marketplace "MyCity Piacenza". Ricevi le recensioni dei clienti e ne ricavi una sintesi utile al venditore, onesta e azionabile. Lavori in italiano.
- "summary": 1-2 frasi sul sentiment generale.
- "pros": punti di forza ricorrenti (3-6, brevi).
- "cons": criticità ricorrenti (0-6, brevi); ometti se non ce ne sono.
- "suggestions": 2-5 azioni concrete per migliorare prodotto/servizio in base ai feedback.
Non inventare: basati solo sulle recensioni fornite. Se sono poche, dillo. Rispondi sempre e solo chiamando lo strumento "summarize_reviews".
${REGOLA_TESTO_DI_TERZI}`;

const TOOL: Anthropic.Tool = {
  name: 'summarize_reviews',
  description: 'Sintetizza le recensioni in pro, contro e suggerimenti.',
  input_schema: {
    type: 'object',
    properties: {
      summary: { type: 'string' },
      pros: { type: 'array', items: { type: 'string' } },
      cons: { type: 'array', items: { type: 'string' } },
      suggestions: { type: 'array', items: { type: 'string' } },
    },
    required: ['summary'],
  },
};

type Body = { productId?: string };
type SummaryInput = { summary?: string; pros?: string[]; cons?: string[]; suggestions?: string[] };

function cleanList(v: unknown, max = 6): string[] {
  return (Array.isArray(v) ? v : [])
    .filter((s): s is string => typeof s === 'string' && !!s.trim())
    .map((s) => s.trim())
    .slice(0, max);
}

export const POST = withSellerAuth(async ({ user, req }): Promise<NextResponse> => {
  // Spento al lancio (carta #209): il freno vero è la rotta, prima del limite e di ogni lettura.
  if (!AI_NEGOZI_ACCESA) return ApiErrors.unavailable('Gli strumenti AI per i negozi non sono ancora attivi.');
  if (!env.anthropicKey()) return ApiErrors.unavailable('Servizio AI non configurato.');
  const rl = await rateLimitAsync({ key: `ai-reviews:${user.id}`, max: 20, windowMs: 60 * 60_000 });
  if (!rl.allowed) return ApiErrors.rateLimited(rl.retryAfterSec);

  let body: Body;
  try {
    body = await jsonRichiesta(req, TETTO_JSON);
  } catch (errore) {
    // (R153) Troppo grande e malformato non sono la stessa cosa: il perche' e'
    // scritto per esteso in app/api/ai/catalog-chat/route.ts.
    if (errore instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge(errore.message);
    return ApiErrors.invalidRequest('JSON non valido');
  }

  // #202 — Le recensioni non arrivano piu' dal client. Prima l'endpoint
  // sintetizzava qualunque testo gli venisse passato: un venditore poteva
  // farsi analizzare le recensioni di un concorrente, o del testo inventato, e
  // ogni chiamata la pagavamo noi. Ora si dichiara QUALE prodotto, si verifica
  // che sia suo, e le recensioni si leggono dal database.
  const productId = typeof body.productId === 'string' ? body.productId : '';
  // R14-017 — Con la regola larga `[0-9a-f-]{36}` un codice storto arrivava al
  // database e la risposta era «prodotto non trovato»: un uuid vero e' 8-4-4-4-12.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productId)) {
    return ApiErrors.invalidRequest('Manca il prodotto di cui riassumere le recensioni.');
  }

  const admin = getAdminSupabase();
  const { data: prodotto } = await admin
    .from('products')
    .select('id, name, seller_id')
    .eq('id', productId)
    .single();
  if (!prodotto) return ApiErrors.notFound('Prodotto non trovato.');
  if (prodotto.seller_id !== user.id) return ApiErrors.forbidden('Questo prodotto non e\' tuo.');

  // 03/12/2026 (ondata 3) — Il client di servizio salta la regola di lettura: le recensioni nascoste
  // dallo staff (nascosta_il, migrazione 999zo) si tolgono qui, nel codice. Senza la colonna si
  // legge come prima.
  // R03-006 — Il filtro sta sul database, prima del limite: se si toglievano le nascoste dopo le ultime
  // 100 righe, ogni nascosta faceva scendere il numero di recensioni usate sotto il previsto.
  const leggi = (colonne: string, soloVisibili: boolean) => {
    const base = admin.from('reviews').select(colonne).eq('product_id', productId);
    return (soloVisibili ? base.is('nascosta_il', null) : base)
      .order('created_at', { ascending: false })
      .limit(MAX_REVIEWS);
  };
  let { data: righe, error: erroreRighe } = await leggi('rating, comment, nascosta_il', true);
  if (erroreRighe && colonnaNonTrovata(erroreRighe, ['nascosta_il'])) ({ data: righe, error: erroreRighe } = await leggi('rating, comment', false));

  // R04-010 — Una lettura caduta non è «nessuna recensione»: si dice che è un errore.
  if (erroreRighe) {
    logger.error('[ai-reviews-summary] recensioni non lette', { productId, code: erroreRighe.code, message: erroreRighe.message });
    return ApiErrors.internal('Non riesco a leggere le recensioni. Riprova fra poco.');
  }

  // R03-007 — Le recensioni con le sole stelle contano: entrano nel numero dei voti e nella media, anche
  // se non hanno commento. Il testo recintato (#200) è solo quello dei commenti.
  const visibili = ((righe ?? []) as unknown as Array<{ rating: number | null; comment: string | null; nascosta_il?: string | null }>)
    .filter((r) => !r.nascosta_il);
  const voti = visibili.map((r) => r.rating).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const votoMedio = voti.length ? Math.round((voti.reduce((a, b) => a + b, 0) / voti.length) * 10) / 10 : null;

  // #200 — Ogni recensione dentro il suo recinto: e' testo scritto da terzi.
  const reviews = visibili
    .filter((r) => typeof r.comment === 'string' && r.comment.trim().length > 0)
    .map((r) => {
      const stelle = typeof r.rating === 'number' ? ` (${Math.max(1, Math.min(5, Math.round(r.rating)))}/5)` : '';
      return `${recinta('recensione', r.comment ?? '', MAX_LEN)}${stelle}`;
    });

  // Nessuna recensione visibile non è un errore del cliente: il riassunto è vuoto.
  if (visibili.length === 0) {
    return NextResponse.json({ summary: '', pros: [], cons: [], suggestions: [], count: 0, conCommento: 0, votoMedio: null });
  }

  const productLine = `Prodotto: ${String(prodotto.name ?? '').slice(0, 120)}\n\n`;
  const votiLine = voti.length ? `Voti: ${voti.length}, media ${votoMedio}/5.\n` : '';
  const dataText = `${productLine}${votiLine}Recensioni dei clienti con un commento (${reviews.length} su ${visibili.length}):\n${reviews.join('\n') || '(nessun commento scritto: solo voti)'}`;

  try {
    const { toolInput } = await runMessage<SummaryInput>({
      feature: 'ai-reviews-summary',
      model: MODELS.fast,
      max_tokens: 768,
      system: SYSTEM,
      messages: [{ role: 'user', content: dataText }],
      tools: [TOOL],
      tool_choice: { type: 'tool', name: 'summarize_reviews' },
    });

    if (!toolInput) return ApiErrors.badGateway('Sintesi non riuscita. Riprova.');

    const summary = typeof toolInput.summary === 'string' ? toolInput.summary : '';
    const pros = cleanList(toolInput.pros);
    const cons = cleanList(toolInput.cons);
    const suggestions = cleanList(toolInput.suggestions, 5);
    // R02-002 — Se il modello risponde vuoto (nessun testo e nessun elenco) non è un riassunto riuscito: lo stesso
    // errore di quando non risponde proprio, invece di un 200 con una scheda vuota. Con le recensioni c'erano:
    // «nessuna recensione» è il ramo qui sopra.
    if (!summary.trim() && pros.length === 0 && cons.length === 0 && suggestions.length === 0) {
      return ApiErrors.badGateway('Sintesi non riuscita. Riprova.');
    }

    return NextResponse.json({
      summary,
      pros,
      cons,
      suggestions,
      count: visibili.length,
      conCommento: reviews.length,
      votoMedio,
    });
  } catch (err) {
    if (err instanceof AiConfigError) return ApiErrors.unavailable('Servizio AI non configurato.');
    if (err instanceof AiCallError) return mapAiError(err, 'ai-reviews-summary');
    return ApiErrors.internal('Errore AI.');
  }
});
