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
 * Chi: solo il negozio dell'ordine. Quando: ordine annullato e merce non ancora rimessa.
 * Una volta sola: `restore_stock_for_order` è una rivendicazione su `orders.stock_restored_at`
 * (migrazione 160), quindi due tocchi, o il tocco e un altro annullo, non sommano due volte. Se la
 * colonna non c'è (database senza la 160) non si rimette niente: la funzione di prima sommerebbe a
 * ogni chiamata, e un pezzo fantasma lo scopre un cliente che ha già pagato.
 *
 * GET dice se c'è merce da rimettere (la pagina del negozio mostra il pulsante); POST la rimette.
 */
const IdOrdine = z.string().uuid();

type Ordine = { id: string; seller_id: string | null; delivery_status: string | null; stock_restored_at: string | null };
type Lettura = { ordine: Ordine } | { risposta: NextResponse };

async function leggi(idGrezzo: string, utente: string): Promise<Lettura> {
  const id = IdOrdine.safeParse(idGrezzo);
  if (!id.success) return { risposta: ApiErrors.notFound('Ordine non trovato') };
  const { data, error } = await getAdminSupabase()
    .from('orders')
    .select('id, seller_id, delivery_status, stock_restored_at')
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

const daRimettere = (o: Ordine) => o.delivery_status === 'CANCELED' && !o.stock_restored_at;

export const GET = withAuthRateLimit({ name: 'seller-merce-rientrata-stato', max: 120, windowMs: 60_000 }, async ({ user, params }) => {
  const letto = await leggi(String(params.id), user.id);
  if ('risposta' in letto) return letto.risposta;
  return NextResponse.json({ daRimettere: daRimettere(letto.ordine) }, { status: 200 });
});

export const POST = withAuthRateLimit({ name: 'seller-merce-rientrata', max: 20, windowMs: 60_000 }, async ({ user, params }) => {
  const letto = await leggi(String(params.id), user.id);
  if ('risposta' in letto) return letto.risposta;
  const { ordine } = letto;
  if (ordine.delivery_status !== 'CANCELED') {
    return ApiErrors.conflict('L’ordine non è annullato: la sua merce non è da rimettere in vendita.');
  }
  if (ordine.stock_restored_at) return ApiErrors.conflict('La merce di quest’ordine è già tornata in vendita.');

  const { error } = await getAdminSupabase().rpc('restore_stock_for_order', { p_order_id: ordine.id });
  if (error) {
    logger.error('[merce-rientrata] merce non rimessa in vendita', { orderId: ordine.id, message: error.message });
    return ApiErrors.internal('Non sono riuscito a rimettere la merce in vendita: riprova fra poco.');
  }
  logger.info('[merce-rientrata] merce tornata in negozio e rimessa in vendita dal negozio', { orderId: ordine.id, sellerId: user.id });
  return NextResponse.json({ ok: true }, { status: 200 });
});
