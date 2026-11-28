import { NextResponse, type NextRequest } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase/server';
import { conFilaPerRichiesta } from '@/lib/api/fila-per-richiesta';
import { withAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors } from '@/lib/api/responses';
import { logger } from '@/lib/logger';
import { annullaERimborsa, avvisaIlNegozioDellAnnullo, COLONNE_ANNULLO, type OrdineDaAnnullare } from '@/lib/ordini/annulla';
import { scriviCampanella } from '@/lib/ordini/campanella';
import { apriIlReclamoDeiContanti } from '@/lib/ordini/reclamo-dei-contanti';
import { idDiOrdineNonValido, percheNonSiAnnulla } from '@/lib/ordini/annullo-del-cliente';

export const runtime = 'nodejs';

/**
 * IL CLIENTE ANNULLA, E I SOLDI TORNANO INDIETRO.
 *
 * Difetto bloccante della radiografia del 21/8/2026: il pulsante «Annulla
 * ordine» chiamava direttamente la funzione `cancel_order` del database, che
 * mette l'ordine in CANCELED e rimette la merce a magazzino. Del denaro non si
 * occupava nessuno.
 *
 * Il cliente pagava 24 €, annullava dieci minuti dopo perché aveva sbagliato
 * indirizzo, leggeva «Niente addebiti» — e sull'estratto conto i 24 € c'erano.
 * Nessun processo li restituiva: restavano finché qualcuno non se ne accorgeva.
 * Stessa cosa per il credito MyCity speso sull'ordine.
 *
 * Il rimborso non si può fare dal database: e' una chiamata a Stripe, e le
 * chiavi stanno sul server. Quindi l'annullamento passa da qui.
 *
 * LE REGOLE DI CHI PUÒ ANNULLARE RESTANO LE STESSE di `cancel_order`, ed è
 * apposta: l'ordine è tuo e il negozio non l'ha ancora accettato (stato NEW).
 * Cambiare anche quelle avrebbe voluto dire spostare due cose insieme.
 */
async function handler(_req: NextRequest, user: { id: string }, params: { id: string }) {
  const admin = getAdminSupabase();

  const { data, error } = await admin
    .from('orders')
    .select(COLONNE_ANNULLO)
    .eq('id', params.id)
    .maybeSingle();
  // 5/11/2026 — Un id che non è un UUID non è un ordine: «non trovato», non un guasto.
  if (error && idDiOrdineNonValido(error)) return ApiErrors.notFound('Ordine non trovato');
  if (error) {
    logger.error('[cancel] lettura ordine fallita', { orderId: params.id, message: error.message });
    return ApiErrors.internal("Impossibile leggere l'ordine");
  }
  if (!data) return ApiErrors.notFound('Ordine non trovato');

  const order = data as unknown as OrdineDaAnnullare;

  // Stesse regole della funzione del database, e nello stesso ordine.
  if (order.user_id !== user.id) return ApiErrors.notFound('Ordine non trovato');
  if (order.delivery_status === 'CANCELED') return ApiErrors.conflict('Ordine già annullato');
  if (order.delivery_status !== 'NEW') {
    return ApiErrors.conflict(percheNonSiAnnulla(String(order.delivery_status)));
  }

  const esito = await annullaERimborsa(admin, order, {
    reason: 'Ordine annullato dal cliente',
    metadata: { canceled_by: user.id, source: 'buyer_cancel' },
    motivoCredito: 'order_canceled_by_buyer',
  });

  if (!esito.ok) {
    if (esito.motivo === 'CONTANTI_INCASSATI') {
      // 28/11/2026 (onda 3, R06-004) — Il rimborso dei contanti passa dal reclamo, e lo apre il sito
      // (pagamenti.rimborso-contanti, 29/10): il cliente non deve scrivere a nessuno.
      const reclamo = await apriIlReclamoDeiContanti(admin, order, { motivo: 'ordine già pagato in contanti, annullo chiesto dal cliente', chiAnnulla: 'cliente' });
      if (reclamo.aperto) {
        return ApiErrors.conflict(
          reclamo.giaAperto
            ? "L'ordine è già pagato in contanti e non si annulla, ma c'è già un reclamo aperto per restituirti i soldi: ti scriviamo noi."
            : "L'ordine è già pagato in contanti e non si annulla: abbiamo aperto noi il reclamo per restituirti i soldi, ti scriviamo per il bonifico.",
        );
      }
      return ApiErrors.conflict("Ordine già incassato in contanti: scrivi all'assistenza per la restituzione.");
    }
    // 27/8/2026 (R131) — Chi arriva secondo (doppio invio, ritentativo di rete)
    // trova il turno gia' preso: si dice che e' fatto, non si accredita di nuovo.
    // 28/11/2026 (onda 3, R18-011) — Ma se il negozio ha accettato fra la lettura e la scrittura
    // l'ordine non è annullato: si dice il motivo vero del no, come se la rotta l'avesse letto prima.
    if (esito.motivo === 'GIA_ANNULLATO') {
      return ApiErrors.conflict(esito.statoAdesso ? percheNonSiAnnulla(esito.statoAdesso) : 'Ordine già annullato');
    }
    if (esito.motivo === 'STRIPE_NON_CONFIGURATO') return ApiErrors.unavailable('Rimborsi non disponibili, riprova più tardi');
    if (esito.motivo === 'RIMBORSO_FALLITO') return ApiErrors.badGateway("Il rimborso non è partito: riprova o scrivi all'assistenza.");
    // 16/10/2026 — Sul pagamento c'è un rimborso ancora da sistemare fra i
    // negozi del carrello: l'annullo aspetta, e l'assistenza è già avvisata.
    if (esito.motivo === 'RIMBORSO_DA_DIVIDERE') {
      return ApiErrors.conflict(
        "Su questo pagamento c'è un rimborso ancora da sistemare, quindi per ora non posso annullare l'ordine. " +
          "Abbiamo avvisato l'assistenza: riprova più tardi o scrivile.",
      );
    }
    // Un 500 senza riga nel registro non lo vede nessuno: il guasto resta solo nella risposta.
    logger.error('[cancel] annullo ordine fallito', { orderId: order.id, motivo: esito.motivo, dettaglio: esito.dettaglio });
    return ApiErrors.internal('Annullamento fallito');
  }

  await scriviCampanella(admin, [
    {
      category: 'order',
      user_id: order.user_id,
      title: 'Ordine annullato',
      body: esito.refundId ? 'Ordine annullato · rimborso emesso' : 'Ordine annullato',
      link: `/orders/${order.id}`,
    },
    ...(order.seller_id
      ? [{
          category: 'order',
          user_id: order.seller_id,
          title: 'Ordine annullato dal cliente',
          body: `Il cliente ha annullato l'ordine #${order.id.slice(0, 6)}.`,
          link: `/seller/orders/${order.id}`,
        }]
      : []),
  ], {
    dove: 'cancel',
    ordine: order.id,
    ripiego: order.seller_id
      ? {
          titolo: 'Ordine annullato dal cliente (avviso al negozio non scritto)',
          corpo: `Il cliente ha annullato l'ordine #${order.id.slice(0, 6)}, ma l'avviso al negozio non è partito: avvisalo tu.`,
          link: `/admin/orders`,
        }
      : undefined,
  });

  // R31-023 — Al negozio anche l'email, come per il «Nuovo ordine». Dopo l'annullo riuscito, e non lancia.
  await avvisaIlNegozioDellAnnullo(admin, order, `Il cliente ha annullato l'ordine #${order.id.slice(0, 6).toUpperCase()}: non va più preparato né consegnato.`);

  return NextResponse.json({ ok: true, refundId: esito.refundId }, { status: 200 });
}

// 30/8/2026 (R017) — L'ADATTATORE A MANO NON C'E' PIU'.
//
// Qui c'era la riga che tutte le rotte dinamiche si riscrivevano: prendeva il
// secondo argomento di Next, ne aspettava la promessa e la riportava dentro
// l'involucro. Copiata tredici volte, e in ognuna bastava dimenticare l'`await`
// per far arrivare `undefined` alla query. Adesso i pezzi dell'indirizzo li
// risolve l'involucro, una volta sola, e arrivano gia' pronti nel contesto.
const postSenzaFila = withAuthRateLimit(
  { name: 'order-cancel', max: 10, windowMs: 60_000 },
  ({ req, user, params }) => handler(req, user, { id: String(params.id) }),
);

// 28/11/2026 (onda 2, R09-006 + R06-012) — Gli avvisi dell'annullo passano dalla fila della richiesta:
// la rotta si avvolge, così le email partono una alla volta e non tutte insieme.
export const POST = conFilaPerRichiesta(postSenzaFila);
