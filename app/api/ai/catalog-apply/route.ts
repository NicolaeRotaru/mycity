import { AiConfigError } from '@/lib/ai/client';
import { AiCallError, mapAiError } from '@/lib/ai/run';
import { NextResponse } from 'next/server';
import { withSellerAuth } from '@/lib/api/middleware';
import { ApiErrors } from '@/lib/api/responses';
import { AI_NEGOZI_ACCESA } from '@/lib/funzioni-al-lancio';
import { rateLimitAsync } from '@/lib/rate-limit';
import { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { writeAudit } from '@/lib/audit';
import { tracciaDellaModifica } from '@/lib/products/salvataggio-tracciato';
import {
  messaggioDichiarazioniProtette,
  resolveAiPatch,
  type AiProductPatch,
  type CategoryRow,
} from '@/lib/products/aiPatch';
import {
  productSnapshot,
  PRODUCT_SNAPSHOT_COLS,
  type ProductRow,
} from '@/lib/products/aiSnapshot';
import { classifyProductPolicy } from '@/lib/ai/moderation';
import { CorpoTroppoGrande, jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import {
  daCompletareDopoLaModifica,
  erroreDiSalvataggio,
  messaggioDaCompletare,
} from '@/lib/products/prontoPerLaVendita';

/**
 * Applica al prodotto un patch confermato dal venditore nella chat Assistenza.
 *
 * Separato dalla chat (/api/ai/catalog-chat) di proposito: la chat PROPONE, qui
 * si SCRIVE — ma solo dopo che il venditore ha premuto "Applica" sulla card di
 * riepilogo (human-in-the-loop). La risoluzione del patch è server-side e
 * validata (lib/products/aiPatch); la scrittura è sempre vincolata a
 * seller_id = utente (anche admin scrive solo prodotti propri qui).
 */

export const runtime = 'nodejs';

type ApplyBody = { productId?: string; patch?: AiProductPatch };

export const POST = withSellerAuth(async ({ user, req }): Promise<NextResponse> => {
  if (!AI_NEGOZI_ACCESA) return ApiErrors.unavailable('Gli strumenti AI per i negozi non sono ancora attivi.');
  const rl = await rateLimitAsync({ key: `ai-catalog-apply:${user.id}`, max: 60, windowMs: 60 * 60_000 });
  if (!rl.allowed) return ApiErrors.rateLimited(rl.retryAfterSec);

  let body: ApplyBody;
  try {
    body = await jsonRichiesta(req, TETTO_JSON);
  } catch (errore) {
    // (R153) Troppo grande e malformato non sono la stessa cosa: il perche' e'
    // scritto per esteso in app/api/ai/catalog-chat/route.ts.
    if (errore instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge(errore.message);
    return ApiErrors.invalidRequest('JSON non valido');
  }

  const productId = typeof body.productId === 'string' ? body.productId : '';
  const patch = body.patch && typeof body.patch === 'object' ? body.patch : null;
  if (!productId) return ApiErrors.invalidRequest('Prodotto mancante.');
  if (!patch) return ApiErrors.invalidRequest('Nessuna modifica da applicare.');

  const admin = getAdminSupabase();

  const [{ data: row, error: erroreProdotto }, { data: categoriesData, error: erroreCategorie }] = await Promise.all([
    admin.from('products').select(`${PRODUCT_SNAPSHOT_COLS}, seller_id`).eq('id', productId).single(),
    admin.from('categories').select('*').order('name'),
  ]);

  // Se una delle due letture cade non si scrive niente: prima le categorie diventavano []
  // (e il controllo degli obbligatori di un alimento non scattava) e un prodotto vero
  // risultava «non trovato». Come in catalog-apply-bulk. PGRST116 = `.single()` senza righe:
  // quello sì è «non trovato».
  if ((erroreProdotto && (erroreProdotto as { code?: string }).code !== 'PGRST116') || erroreCategorie) {
    return ApiErrors.unavailable('Non riesco a leggere il catalogo in questo momento. Riprova fra poco: non ho cambiato niente.');
  }
  if (!row) return ApiErrors.notFound('Prodotto non trovato.');
  if ((row as { seller_id?: string }).seller_id !== user.id) {
    return ApiErrors.forbidden('Non puoi modificare un prodotto che non è tuo.');
  }

  const categories = (categoriesData ?? []) as CategoryRow[];
  const current = row as unknown as ProductRow;

  const { update, changed, protetti, rifiutati, restaDove, sottocategoriaMancante } = resolveAiPatch({
    patch,
    current: {
      attributes: current.attributes ?? null,
      category_id: current.category_id,
      has_variants: current.has_variants,
      // 22/8/2026 — IL FRENO SUL PREZZO ESISTE, E' PROVATO, E NON SI ACCENDEVA MAI.
      //
      // `resolveAiPatch` rifiuta un prezzo che si scosta di piu' del 30% da
      // quello attuale. Ma il prezzo attuale non gli arrivava: questo oggetto
      // non lo conteneva, quindi dentro la funzione valeva zero, e con zero il
      // confronto «scostamento oltre il 30%» non scatta mai. Il freno era
      // scritto, coperto da una prova sulla libreria, e in produzione inerte.
      //
      // La prova che c'era non poteva accorgersene: chiamava la libreria
      // passandole il prezzo. Quella nuova (tests/unit) chiama la ROTTA, che e'
      // il punto in cui il difetto viveva.
      price: current.price,
    },
    categories,
  });

  // 1/11/2026 — Ogni uscita anticipata porta anche il perché del prezzo
  // rifiutato: con un prezzo fuori banda chiesto insieme agli allergeni, o su
  // una scheda incompleta, il negoziante leggeva solo l'altro messaggio e non
  // sapeva che il prezzo non era entrato. La rotta in blocco lo faceva già.
  // R02-001 — Il messaggio lo mostra la chat con `friendlyError`, che sopra i 200 caratteri lo cambia in «Qualcosa
  // non ha funzionato» e toglie ogni parentesi senza «€»: la coda «c’è altro» non può stare fra parentesi. Con più
  // motivi insieme si tengono quelli che stanno nel limite e si dice che c'è altro; se già il primo è troppo lungo
  // lo si accorcia a una parola intera. I motivi interi restano in `rifiutati`.
  const unaFrase = (motivi: string[]) => {
    const LIMITE = 190;
    const coda = '; c’è altro: controlla la scheda.';
    const intero = motivi.join('; ');
    if (intero.length < LIMITE) return intero;
    const accorcia = (t: string, max: number) => {
      if (t.length <= max) return t;
      const taglio = t.slice(0, max - 1);
      const spazio = taglio.lastIndexOf(' ');
      return `${(spazio > max / 2 ? taglio.slice(0, spazio) : taglio).replace(/[\s,;:.]+$/, '')}…`;
    };
    if (motivi.length === 1) return accorcia(motivi[0], LIMITE - 1);
    let testo = accorcia(motivi[0], LIMITE - coda.length - 1);
    for (const m of motivi.slice(1)) {
      if ((testo + '; ' + m + coda).length >= LIMITE) break;
      testo += `; ${m}`;
    }
    return testo + (testo.length < intero.length ? coda : '');
  };
  const conIlPrezzo = (messaggio: string, dettagli?: Record<string, unknown>) =>
    rifiutati.length > 0
      ? ApiErrors.invalidRequest(unaFrase([messaggio, ...rifiutati.map((r) => r.motivo)]), { ...(dettagli ?? {}), rifiutati })
      : ApiErrors.invalidRequest(messaggio, dettagli);

  if (Object.keys(update).length === 0) {
    // R41 — Se la modifica chiedeva solo di cambiare allergeni o ingredienti,
    // il negoziante deve sapere perche' non succede niente, e dove si fa.
    if (protetti.length > 0) {
      return conIlPrezzo(messaggioDichiarazioniProtette(protetti));
    }
    // 1/11/2026 — Se l'unica modifica era un prezzo rifiutato, il motivo
    // arriva al negoziante invece di un «nessuna modifica valida» muto.
    if (rifiutati.length > 0) {
      return ApiErrors.invalidRequest(unaFrase(rifiutati.map((r) => r.motivo)), { rifiutati });
    }
    // R02-005 — La sola radice su un prodotto già nella sua sottocategoria: non c'è niente da scrivere, e si dice perché.
    if (restaDove) return ApiErrors.invalidRequest(restaDove);
    return ApiErrors.invalidRequest('Nessuna modifica valida da applicare.');
  }

  // R36 — Prima di metterlo in vendita, gli stessi controlli del modulo: foto,
  // nome, descrizione, prezzo, categoria e i campi obbligatori della categoria
  // (per un alimento: Allergeni e Ingredienti). Il modulo li faceva, la chat no.
  const { mancanti, categoriaNuova } = daCompletareDopoLaModifica({ prima: current, update, categories });
  if (mancanti.length > 0) {
    return conIlPrezzo(messaggioDaCompletare(mancanti, categoriaNuova), { mancanti });
  }

  // #5 — Il cancello sui prodotti vietati c'era sulla rotta che li crea, e
  // mancava qui, dove una scheda già pubblicata viene RISCRITTA. Un prodotto
  // ammesso alla nascita e trasformato dopo in qualcos'altro passava senza
  // controlli: un filtro che si può aggirare cambiando strada non è un filtro.
  // Si controlla solo se la modifica tocca nome o descrizione, cioè quello che
  // il filtro guarda: sul prezzo o sulla scorta non ha niente da dire.
  const nome = typeof update.name === 'string' ? update.name : (current.name ?? '');
  const descrizione =
    typeof update.description === 'string' ? update.description : (current.description ?? '');
  try {
    if (typeof update.name === 'string' || typeof update.description === 'string') {
      const verdetto = await classifyProductPolicy(
        { name: nome, description: descrizione },
        'catalog-apply-policy',
      );
      if (!verdetto.allowed) {
        return conIlPrezzo(`Questa modifica non si può pubblicare: ${verdetto.reason}`);
      }
    }
  } catch (err) {
    // 22/8/2026 — IL FILTRO E' UNA CHIAMATA AL MODELLO COME LE ALTRE.
    // Se quella cade — modello giu', chiave scaduta, rete — qui non c'era
    // nessuna rete di protezione: l'eccezione usciva grezza e al venditore
    // arrivava un 500 muto mentre stava applicando una modifica. Adesso riceve
    // lo stesso messaggio leggibile che riceverebbe se fosse caduta la
    // generazione.
    if (err instanceof AiConfigError) return ApiErrors.unavailable('Servizio AI non configurato.');
    if (err instanceof AiCallError) return mapAiError(err, 'ai-catalog-apply-policy');
    return ApiErrors.internal('Errore AI.');
  }

  const { data: updated, error } = await admin
    .from('products')
    .update(update)
    .eq('id', productId)
    .eq('seller_id', user.id)
    .select(PRODUCT_SNAPSHOT_COLS)
    .single();

  if (error || !updated) {
    logger.error('catalog-apply update failed', { productId, status: error?.code });
    // R36 — Una regola del database (23514) non si supera riprovando: il suo
    // motivo arriva al negoziante. Solo un guasto vero dice «Riprova».
    const esito = erroreDiSalvataggio(error);
    return esito.tipo === 'regola'
      ? ApiErrors.invalidRequest(esito.messaggio)
      : ApiErrors.badGateway(esito.messaggio);
  }

  // #196 — Chi ha scritto cosa. Le modifiche fatte dall'AI non lasciavano
  // nessuna traccia: non si sapeva quale prodotto fosse stato toccato da un
  // suggerimento accettato, ne' cosa c'era scritto prima. Se un prezzo o una
  // descrizione uscivano sbagliati, non c'era modo di risalire — ne' di
  // annullare. Qui si registra chi, cosa, e il valore precedente dei soli
  // campi cambiati. Best-effort: non blocca la risposta.
  //
  // 12/11/2026 (R10-008) — La voce la costruisce `tracciaDellaModifica`, la stessa del modulo
  // del prodotto: prima qui si scriveva a mano un'altra forma (tutte le chiavi mandate, anche
  // quelle rimaste uguali, e nessun `daAi`), e chi leggeva il registro trovava due tracce
  // diverse a seconda della porta. Tutto quello che passa di qui l'ha proposto l'assistente.
  const voce = tracciaDellaModifica({
    prodottoId: productId,
    attoreId: user.id,
    origine: 'ai-copilot',
    prima: current as unknown as Record<string, unknown>,
    dopo: update as Record<string, unknown>,
    campiDallAi: Object.keys(update),
  });
  if (voce) void writeAudit(voce);

  return NextResponse.json({
    ok: true,
    changed,
    // R02-003 — La chat dice «Modifica applicata solo in parte» leggendo `rifiutati`: la sottocategoria che non c'è
    // ci entra qui, solo nella risposta al negoziante.
    rifiutati: sottocategoriaMancante
      ? [...rifiutati, { campo: 'subcategory_name', motivo: sottocategoriaMancante }]
      : rifiutati,
    product: productSnapshot(updated as unknown as ProductRow, categories),
  });
});
