import { type NextResponse } from 'next/server';
import { withSellerAnchePending, withSellerAnchePendingRateLimit } from '@/lib/api/middleware';
import { ApiErrors, apiSuccess } from '@/lib/api/responses';
import { CorpoTroppoGrande, jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { writeAudit } from '@/lib/audit';
import { logger } from '@/lib/logger';
import { getAdminSupabase } from '@/lib/supabase/server';
import { tabellaNonAncoraCreata } from '@/lib/digitalizzazione/tabella-mancante';
import { erroreDiSalvataggio } from '@/lib/products/prontoPerLaVendita';
import { COLONNE_BOZZA_INIZIALE, type BozzaIniziale, type StatoScheda } from '@/lib/products/schede-dalle-foto';
import { FotoDelNegozioSulServer, fotoDelProdotto } from '@/lib/products/schede-dalle-foto-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * /api/seller/schede-dalle-foto — IL NEGOZIO MANDA LE FOTO (9/12/2026, lib/products/schede-dalle-foto.ts).
 *
 * POST: foto, nome breve, prezzo e pezzi. Nasce il prodotto in BOZZA (col client di chi chiama: valgono le regole del
 * database sul catalogo) e una scheda «da_scrivere» per l'AD. Al «sì» di Nicola la scheda dell'AD entra nella bozza e,
 * se il prodotto è completo per la vendita, va in vendita da solo (Nicola, 9/12/2026 sera).
 * Senza i pezzi il prodotto nasceva con disponibilità 0 e andava in vetrina «Esaurito» (collaudo del 9/12 sera).
 * GET: le schede del negozio, le ultime 30, per mostrargli a che punto sono.
 *
 * Prima che Nicola applichi la migrazione 999zr la tabella non c'è: la rotta lo dice (503) PRIMA di creare il
 * prodotto, così non resta una bozza senza scheda.
 */

const SPENTA = 'Questa funzione si accende a breve: per ora aggiungi il prodotto dal modulo.';

export const POST = withSellerAnchePendingRateLimit(
  { name: 'seller-schede-dalle-foto', max: 20, windowMs: 60_000 },
  async ({ req, user, supaUtente }): Promise<NextResponse> => {
    let corpo: unknown;
    try {
      corpo = await jsonRichiesta(req, TETTO_JSON);
    } catch (errore) {
      if (errore instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge(errore.message);
      return ApiErrors.invalidRequest('JSON non valido');
    }
    const letto = FotoDelNegozioSulServer.safeParse(corpo);
    if (!letto.success) return ApiErrors.invalidRequest(letto.error.issues[0]?.message ?? 'Dati non validi.');
    const { nome, prezzo, unita, foto, pezzi } = letto.data;

    const admin = getAdminSupabase();
    // Una lettura vera, non `head`: con `head` la libreria risponde «nessun errore» anche quando la tabella non
    // c'è (collaudo del 9/12), e la bozza nascerebbe senza scheda.
    const prova = await admin.from('schede_dalle_foto').select('id').limit(1);
    if (prova.error) {
      if (tabellaNonAncoraCreata(prova.error)) return ApiErrors.unavailable(SPENTA);
      logger.error('[seller-schede-dalle-foto] tabella non letta', { userId: user.id, message: prova.error.message });
      return ApiErrors.unavailable('Non riesco a mandare le foto adesso. Riprova fra poco.');
    }

    const { data: prodotto, error: erroreProdotto } = await supaUtente
      .from('products')
      .insert({
        seller_id: user.id,
        name: nome,
        price: prezzo,
        unit: unita,
        images: foto,
        status: 'draft',
        ...(pezzi !== undefined ? { stock: pezzi } : {}),
      })
      .select(`id, ${COLONNE_BOZZA_INIZIALE}`)
      .single();
    if (erroreProdotto || !prodotto) {
      const esito = erroreDiSalvataggio((erroreProdotto ?? {}) as { code?: string | null; message?: string | null });
      if (esito.tipo === 'regola') return ApiErrors.invalidRequest(esito.messaggio);
      logger.error('[seller-schede-dalle-foto] bozza non creata', { userId: user.id, message: erroreProdotto?.message ?? null });
      return ApiErrors.internal(esito.messaggio);
    }
    const { id: productId, ...bozzaIniziale } = prodotto as { id: string } & BozzaIniziale;

    const { data: scheda, error: erroreScheda } = await admin
      .from('schede_dalle_foto')
      // Com'era la bozza appena nata: all'approvazione entrano solo i campi che il negozio non avrà toccato.
      .insert({ product_id: productId, seller_id: user.id, bozza_iniziale: bozzaIniziale })
      .select('id')
      .single();
    if (erroreScheda || !scheda) {
      logger.error('[seller-schede-dalle-foto] scheda non creata', { userId: user.id, productId, message: erroreScheda?.message ?? null });
      // Niente «riprova»: rimandando le foto nascerebbe una seconda bozza uguale (revisione del 9/12).
      return ApiErrors.internal('Il prodotto è salvato in bozza tra i tuoi prodotti, ma non sono riuscito a mandarlo a scrivere. Non rimandare le foto: lo trovi già tra i tuoi prodotti, completalo dal modulo.');
    }

    await writeAudit({
      actorId: user.id,
      action: 'product.create',
      targetTable: 'products',
      targetId: productId,
      metadata: { origine: 'schede-dalle-foto', foto: foto.length, scheda: (scheda as { id: string }).id },
    });
    return apiSuccess({ product_id: productId, scheda_id: (scheda as { id: string }).id }, { status: 201 });
  },
);

type RigaScheda = {
  id: string;
  product_id: string;
  stato: StatoScheda;
  creata_il: string;
  decisa_il: string | null;
  products: { name: string | null; images: unknown; status: string | null } | null;
};

export const GET = withSellerAnchePending(async ({ user }): Promise<NextResponse> => {
  const { data, error } = await getAdminSupabase()
    .from('schede_dalle_foto')
    .select('id, product_id, stato, creata_il, decisa_il, products(name, images, status)')
    .eq('seller_id', user.id)
    .order('creata_il', { ascending: false })
    .limit(30);
  if (error) {
    if (tabellaNonAncoraCreata(error)) return apiSuccess({ attiva: false, schede: [] });
    logger.error('[seller-schede-dalle-foto] schede non lette', { userId: user.id, message: error.message });
    return ApiErrors.unavailable('Non riesco a leggere le tue schede adesso. Riprova fra poco.');
  }
  const schede = ((data ?? []) as unknown as RigaScheda[]).map((r) => ({
    id: r.id,
    productId: r.product_id,
    stato: r.stato,
    creataIl: r.creata_il,
    decisaIl: r.decisa_il,
    nome: r.products?.name ?? '',
    copertina: fotoDelProdotto(r.products?.images)[0] ?? null,
    // Lo stato del prodotto: se il negozio l'ha già pubblicato o nascosto, la pagina dice quello e non lo stato
    // della scheda (revisione del 9/12: «la stiamo scrivendo» su un prodotto già in vendita confonde).
    statoProdotto: r.products?.status ?? null,
  }));
  return apiSuccess({ attiva: true, schede });
});
