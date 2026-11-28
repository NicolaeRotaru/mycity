import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAdminSupabase } from '@/lib/supabase/server';
import { withAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors } from '@/lib/api/responses';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';

/**
 * 28/11/2026 (onda 3, R18-005) — LA MERCE DEL «CLIENTE ASSENTE» TORNA IN VENDITA QUANDO TORNA IN NEGOZIO.
 *
 * Il fattorino segna «cliente assente» e l'ordine si annulla (app/api/rider/orders/[id]/cliente-assente).
 * Prima l'annullo rimetteva subito la scorta: alle 12:10 il fattorino segnava l'assenza sull'ultima
 * torta, alle 12:11 la torta era di nuovo comprabile sul sito, ma era ancora nel suo zaino, e un altro
 * cliente la ordinava. Adesso l'annullo non la rimette (`merceNonTorna`), e la rimette il negozio da
 * qui, quando la merce gli arriva davvero. Lo stesso vale per ogni ordine annullato con la merce fuori
 * dal negozio (l'amministratore che annulla un ordine già ritirato, R31-022).
 *
 * Chi: solo il negozio dell'ordine. Quando: ordine annullato, annullo chiuso, merce non ancora rimessa.
 * Una volta sola: la rivendicazione su `orders.stock_restored_at` e le condizioni sullo stato stanno
 * nella stessa scrittura (`rimetti_merce_rientrata`, qui sotto).
 *
 * 28/11/2026 (correzione del collaudo 3) — NIENTE LETTURA-POI-SCRITTURA. Qui si leggeva l'ordine, si
 * vedeva CANCELED e poi si chiamava `restore_stock_for_order` (160), che non guarda lo stato. Ma con la
 * carta l'annullo scrive CANCELED PRIMA del rimborso e, se il rimborso cade, riporta l'ordine vivo
 * (lib/ordini/annulla.ts `riportaInVitaDopoIlRimborsoCaduto`, e il giro degli ordini scaduti): un tocco
 * in quella finestra rimetteva in vendita la merce di un ordine di nuovo in viaggio, col segno già
 * messo, e la consegna lasciava un pezzo fantasma. Adesso decide una scrittura sola nel database
 * (migrazione onda3_R18_1): ordine di questo negozio, CANCELED, merce non ancora tornata, annullo
 * chiuso (con la carta: rimborso riuscito). Senza la funzione non si rimette niente: la somma di prima
 * non guarda lo stato, e un pezzo fantasma lo scopre un cliente che ha già pagato.
 *
 * GET dice se c'è merce da rimettere (la pagina del negozio mostra il pulsante); POST la rimette.
 */
const IdOrdine = z.string().uuid();

type Ordine = {
  id: string;
  seller_id: string | null;
  delivery_status: string | null;
  stock_restored_at: string | null;
  payment_method: string | null;
  payment_status: string | null;
};
type Lettura = { ordine: Ordine } | { risposta: NextResponse };

async function leggi(idGrezzo: string, utente: string): Promise<Lettura> {
  const id = IdOrdine.safeParse(idGrezzo);
  if (!id.success) return { risposta: ApiErrors.notFound('Ordine non trovato') };
  const { data, error } = await getAdminSupabase()
    .from('orders')
    .select('id, seller_id, delivery_status, stock_restored_at, payment_method, payment_status')
    .eq('id', id.data)
    .maybeSingle();
  if (error) {
    logger.error('[merce-rientrata] lettura ordine fallita', { orderId: id.data, code: error.code, message: error.message });
    return { risposta: ApiErrors.unavailable('Non riesco a leggere l’ordine adesso: riprova fra poco.') };
  }
  const ordine = data as Ordine | null;
  if (!ordine || ordine.seller_id !== utente) return { risposta: ApiErrors.notFound('Ordine non trovato') };
  return { ordine };
}

/** Con la carta, finché il pagamento risulta ancora (in parte) incassato, il rimborso è per strada o è caduto. */
const rimborsoAncoraAperto = (o: Pick<Ordine, 'payment_method' | 'payment_status'>) =>
  o.payment_method === 'card' && (o.payment_status === 'PAID' || o.payment_status === 'PARTIALLY_REFUNDED');

/** Solo per mostrare il pulsante: chi decide è la scrittura del database, al tocco. */
const daRimettere = (o: Ordine) => o.delivery_status === 'CANCELED' && !o.stock_restored_at && !rimborsoAncoraAperto(o);

export const GET = withAuthRateLimit({ name: 'seller-merce-rientrata-stato', max: 120, windowMs: 60_000 }, async ({ user, params }) => {
  const letto = await leggi(String(params.id), user.id);
  if ('risposta' in letto) return letto.risposta;
  return NextResponse.json({ daRimettere: daRimettere(letto.ordine) }, { status: 200 });
});

/** Le risposte della funzione del database, dette a chi ha toccato. */
const RISPOSTE: Record<string, () => NextResponse> = {
  NON_TROVATO: () => ApiErrors.notFound('Ordine non trovato'),
  NON_ANNULLATO: () => ApiErrors.conflict('L’ordine non è annullato: la sua merce non è da rimettere in vendita.'),
  GIA_RIMESSA: () => ApiErrors.conflict('La merce di quest’ordine è già tornata in vendita.'),
  RIMBORSO_IN_CORSO: () =>
    ApiErrors.conflict('Il rimborso di quest’ordine non è ancora chiuso e l’ordine potrebbe tornare in consegna: riprova fra qualche minuto.'),
};

export const POST = withAuthRateLimit({ name: 'seller-merce-rientrata', max: 20, windowMs: 60_000 }, async ({ user, params }) => {
  const id = IdOrdine.safeParse(String(params.id));
  if (!id.success) return ApiErrors.notFound('Ordine non trovato');

  const { data, error } = await getAdminSupabase().rpc('rimetti_merce_rientrata', { p_order_id: id.data, p_seller_id: user.id });
  if (error) {
    // Funzione assente (migrazione non applicata): non si ripiega sulla somma di prima, che non guarda lo stato.
    const assente = error.code === 'PGRST202' || error.code === '42883';
    logger.error('[merce-rientrata] merce non rimessa in vendita', { orderId: id.data, code: error.code, message: error.message, assente });
    return assente
      ? ApiErrors.unavailable('Da qui non si può ancora rimettere in vendita: sistema la quantità dal pannello prodotti.')
      : ApiErrors.internal('Non sono riuscito a rimettere la merce in vendita: riprova fra poco.');
  }
  const esito = typeof data === 'string' ? data : '';
  if (esito !== 'OK') {
    const risposta = RISPOSTE[esito];
    if (risposta) return risposta();
    logger.error('[merce-rientrata] risposta sconosciuta dal database', { orderId: id.data, esito: String(data) });
    return ApiErrors.internal('Non sono riuscito a rimettere la merce in vendita: riprova fra poco.');
  }
  logger.info('[merce-rientrata] merce tornata in negozio e rimessa in vendita dal negozio', { orderId: id.data, sellerId: user.id });
  return NextResponse.json({ ok: true }, { status: 200 });
});
