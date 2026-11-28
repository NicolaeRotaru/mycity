/**
 * I pagamenti arrivati su un carrello da cui l'ordine NON deve nascere: la riserva della merce
 * già scaduta, l'incasso diverso dal preventivo, la carta già tornata indietro.
 *
 * 28/11/2026 (R13-003, onda 3) — Stavano dentro `handleCheckoutCompleted` (ordini.ts), che era a
 * 593 righe sul tetto delle 600 (tests/unit/webhook-diviso-per-mestiere.test.ts): ogni cura del
 * webhook doveva prima spezzarlo. Qui si spostano così come sono; ordini.ts chiede solo «questo
 * carrello finisce qui?» e, se sì, esce.
 */
import type Stripe from 'stripe';
import type { getAdminSupabase } from '@/lib/supabase/server';
import type { getStripe } from '@/lib/stripe/client';
import { formatPriceFromCents } from '@/lib/format';
import { logger } from '@/lib/logger';
import { notifyAdmins } from './comune';
import { chiudiIlCarrelloPerQuadratura, merceDelCarrello } from './quadratura';
import { avvisaIlClienteDelRimborsoAutomatico, diciAlClienteDelCarrelloRimborsato } from './fascia-al-pagamento';
import type { PendingGroup } from './ordini';

type Admin = ReturnType<typeof getAdminSupabase>;
type StripeClient = ReturnType<typeof getStripe>;

/** La riga di `pending_checkouts` come la legge `handleCheckoutCompleted`. */
export type CarrelloLetto = {
  id: string;
  buyer_id: string | null;
  status: string;
  total_cents: number | null;
};

/**
 * Riserva della merce già scaduta: la merce è stata rimessa in vendita e potrebbe essere stata
 * comprata da un altro. Creare l'ordine qui vorrebbe dire vendere due volte la stessa cosa. Il
 * pagamento c'è: si rimborsa.
 *
 * Da qui in avanti la sessione Stripe scade insieme alla riserva (vedi lib/stripe/client.ts),
 * quindi questo caso è la rete di sicurezza per le sessioni create prima di quella modifica e
 * per i casi di confine.
 */
export async function pagatoSuCarrelloScaduto(
  admin: Admin,
  stripe: StripeClient,
  session: Stripe.Checkout.Session,
  pending: CarrelloLetto,
  pendingCheckoutId: string,
): Promise<void> {
  // 162 — Prima di rimborsare, guarda se degli ordini sono gia' nati.
  //
  // Il caso: il pagamento riesce, il webhook muore a meta' (creati gli
  // ordini dei primi negozi, non quelli degli ultimi), passano due ore, il
  // record scade. Al tentativo successivo si finiva qui e si rimborsava
  // tutto — mentre il negozio stava preparando un ordine PAID e NEW che
  // nessuno annullava. Un cliente rimborsato a merce in lavorazione.
  const { data: ordiniGiaNati, error: errGiaNati } = await admin
    .from('orders')
    .select('id')
    .eq('stripe_session_id', session.id);
  // R81 — una lettura caduta non è «nessun ordine»: si rimborserebbe merce in lavorazione.
  if (errGiaNati) throw new Error(`[stripe] riserva scaduta: ordini non letti (${errGiaNati.message})`);
  if (ordiniGiaNati && ordiniGiaNati.length > 0) {
    logger.error('[stripe] riserva scaduta ma con ordini gia creati: nessun rimborso automatico', {
      pendingCheckoutId, ordini: ordiniGiaNati.length,
    });
    await notifyAdmins(
      '⚠️ Carrello scaduto con ordini gia creati',
      `Il carrello ${pendingCheckoutId} risulta scaduto ma ha gia' ${ordiniGiaNati.length} ordine/i in corso. Non e' stato rimborsato niente: va guardato a mano prima di decidere.`,
      '/admin/orders',
    );
    return;
  }

  logger.error('[stripe] pagamento su una riserva scaduta: rimborso', { pendingCheckoutId });
  const importoCents = session.amount_total ?? 0;
  const pi = typeof session.payment_intent === 'string' ? session.payment_intent : null;
  if (pi && importoCents > 0) {
    try {
      await stripe.refunds.create(
        { payment_intent: pi, metadata: { motivo: 'riserva_scaduta', pending_checkout_id: pendingCheckoutId } },
        { idempotencyKey: `refund_scaduto_${pendingCheckoutId}` },
      );
    } catch (err) {
      logger.error('[stripe] rimborso su riserva scaduta fallito', { pendingCheckoutId, err });
      throw err;   // Stripe riprova: meglio ritentare che tenere soldi non dovuti
    }
  }
  await notifyAdmins(
    '⚠️ Pagamento su carrello scaduto',
    `Un pagamento è arrivato dopo la scadenza della riserva merce (${pendingCheckoutId}). Rimborsato automaticamente.`,
    '/admin/orders',
  );
  if (pi && importoCents > 0) await diciAlClienteDelCarrelloRimborsato(admin, session, 'riserva-scaduta', pendingCheckoutId, pending.buyer_id, importoCents);
}

/**
 * 065 — QUADRATURA: QUELLO CHE E' ENTRATO E QUELLO CHE AVEVAMO PREVENTIVATO.
 *
 * Il checkout calcola il totale atteso e lo salva in `pending_checkouts.total_cents`. Il webhook
 * lo leggeva e non lo usava mai. Eppure le due cifre possono divergere: i totali per gruppo
 * passano da un `Math.max(0, …)` mentre Stripe applica lo sconto sull'intera sessione, quindi
 * quando quel taglio scatta la somma dei gruppi non coincide piu' con l'addebito. Non e'
 * sfruttabile da fuori — gli importi li ricalcola il server — ma senza questo confronto nascevano
 * ordini con importi diversi da quanto e' entrato in cassa, e nessuno se ne accorgeva fino alla
 * riconciliazione. E' il controllo piu' economico che esista sul percorso dei soldi: due numeri e
 * una sottrazione.
 *
 * Vero = il carrello finisce qui (rimborsato e chiuso), e l'ordine non nasce.
 */
export async function incassoDiversoDalPreventivo(
  admin: Admin,
  stripe: StripeClient,
  session: Stripe.Checkout.Session,
  pending: CarrelloLetto,
  pendingCheckoutId: string,
): Promise<boolean> {
  const attesoCents = typeof pending.total_cents === 'number' ? pending.total_cents : null;
  const incassatoCents = session.amount_total ?? null;
  if (attesoCents === null || incassatoCents === null || Math.abs(incassatoCents - attesoCents) <= 1) return false;
  logger.error('[stripe] incasso diverso dal preventivo: ordini non creati', { pendingCheckoutId, attesoCents, incassatoCents });
  await notifyAdmins(
    '⚠️ Incasso diverso dal preventivo',
    `Sul carrello ${pendingCheckoutId} Stripe ha incassato ${formatPriceFromCents(incassatoCents)} ma il preventivo era ${formatPriceFromCents(attesoCents)}. Nessun ordine creato: va guardato a mano.`,
    '/admin/orders',
  );
  // 22/8/2026 — UNO SCARTO DETERMINISTICO NON SI RITENTA: SI CHIUDE.
  //
  // Qui si lanciava, perche' Stripe riprovasse. Ma questo scarto nasce dal
  // modo in cui i due totali sono calcolati: se c'e' una volta, c'e' tutte le
  // volte. Ogni ritentativo falliva identico, gli amministratori ricevevano lo
  // stesso avviso a ripetizione, e il cliente restava con i soldi presi e
  // nessun ordine — senza che nessun rimborso partisse mai. Nel caso peggiore
  // Stripe, dopo giorni di fallimenti, disattiva l'indirizzo del webhook: da
  // quel momento si fermano TUTTI i pagamenti, non solo questo.
  //
  // Adesso e' uno stato finale: si rimborsa (con la stessa chiave stabile gia'
  // usata per la riserva scaduta, quindi un doppio arrivo non fa due
  // rimborsi), si avvisa una volta sola e si risponde bene, cosi' Stripe non
  // ritenta.
  const pagamento = typeof session.payment_intent === 'string' ? session.payment_intent : null;
  if (pagamento && incassatoCents > 0) {
    try {
      await stripe.refunds.create(
        {
          payment_intent: pagamento,
          metadata: { motivo: 'quadratura_fallita', pending_checkout_id: pendingCheckoutId },
        },
        { idempotencyKey: `refund_quadratura_${pendingCheckoutId}` },
      );
    } catch (err) {
      // Qui il ritentativo ha senso: un rimborso fallito per un motivo
      // tecnico puo' riuscire al secondo colpo.
      logger.error('[stripe] rimborso su quadratura fallita non riuscito', { pendingCheckoutId, err });
      throw err;
    }
  }
  // Prima della migrazione 126 'MISMATCH' non è ammesso: si segna 'CANCELED'.
  // Se il segno non passa Stripe NON riprova: il perché in quadratura.ts (R81).
  await chiudiIlCarrelloPerQuadratura(admin, pendingCheckoutId);
  if (pagamento && incassatoCents > 0) await diciAlClienteDelCarrelloRimborsato(admin, session, 'quadratura', pendingCheckoutId, pending.buyer_id, incassatoCents);
  return true;
}

/**
 * 26/11/2026 — LA CARTA GIÀ TORNATA. Rimborsata o contestata mentre questo avviso falliva: rileggerla solo per l'id
 * faceva nascere l'ordine PAID, e il giro pagava il negozio con soldi già tornati al cliente. Tutta o contestata:
 * non nasce niente (i nati li lavorano rimborso e contestazione). In parte e nessun ordine nato: il resto torna al
 * cliente. In parte con ordini nati (un nostro annullo in un carrello nato a metà, o il cruscotto, che lavora
 * rimborsi-da-fuori.ts): il resto nasce, come prima.
 *
 * Vero = il carrello finisce qui, e l'ordine non nasce.
 */
export async function cartaGiaTornata(
  admin: Admin,
  stripe: StripeClient,
  session: Stripe.Checkout.Session,
  a: { pendingCheckoutId: string; paymentIntent: string | null; carta: Stripe.Charge | null; groups: PendingGroup[]; buyerId: string },
): Promise<boolean> {
  const { pendingCheckoutId, paymentIntent, carta, groups, buyerId } = a;
  const giaTornati = carta?.amount_refunded ?? 0;
  const tutta = !!carta && (carta.refunded || carta.disputed || (giaTornati > 0 && giaTornati >= carta.amount));
  if (!carta || !paymentIntent || !(tutta || giaTornati > 0)) return false;
  const { data: nati, error: errNati } = await admin.from('orders').select('seller_id').eq('stripe_session_id', session.id);
  if (errNati) throw new Error(`[stripe] carta già tornata: ordini non letti (${errNati.message})`);
  const natiDa = new Set((nati ?? []).map((o) => o.seller_id as string));
  if (!tutta && natiDa.size > 0) return false;
  // Senza importo e con la chiave stabile: Stripe rimborsa quello che manca, e la riconsegna non ne fa un altro.
  if (!tutta) await stripe.refunds.create({ payment_intent: paymentIntent, metadata: { motivo: 'carta_tornata', pending_checkout_id: pendingCheckoutId } }, { idempotencyKey: `refund_carta_tornata_${pendingCheckoutId}` });
  if (natiDa.size === 0) await chiudiIlCarrelloPerQuadratura(admin, pendingCheckoutId);
  // Nato a metà: si chiude, e torna in vendita la merce dei soli negozi non nati (quella dei nati la rimette il loro rimborso).
  else if ((await admin.from('pending_checkouts').update({ status: 'CANCELED' }).eq('id', pendingCheckoutId).eq('status', 'PENDING').select('id')).data?.length) {
    const { error } = await admin.rpc('restore_stock', { p_items: merceDelCarrello(groups.filter((g) => !natiDa.has(g.sellerId))) });
    if (error) logger.error('[stripe] carta già tornata: merce dei negozi non nati non rimessa in vendita', { pendingCheckoutId, message: error.message });
  }
  await notifyAdmins('⚠️ Pagamento senza ordine: carta già tornata', `Sul carrello ${pendingCheckoutId} la carta risulta ${carta.disputed ? 'contestata in banca (se è solo una richiesta di informazioni i soldi ci sono ancora: il cliente va rimborsato a mano)' : tutta ? 'rimborsata per intero' : 'rimborsata in parte (il resto è stato rimborsato adesso)'}${natiDa.size ? `, con ${natiDa.size} ordine/i già nati: il resto non nasce` : ''}. Nessun ordine nuovo creato: guarda su Stripe.`, '/admin/orders', { unaVoltaPer: `carta-tornata:${pendingCheckoutId}` });
  if (!tutta) await avvisaIlClienteDelRimborsoAutomatico(admin, session, { chiave: `carta-tornata-cliente:${pendingCheckoutId}`, buyerId, traccia: { pendingCheckoutId },
    frase: "Una parte del pagamento ti era già stata rimborsata prima che l'ordine nascesse: ti abbiamo rimborsato anche il resto e nessun ordine è stato creato.",
    invito: "Puoi rifare l'ordine dal carrello.", oggetto: '💶 Pagamento rimborsato: il tuo ordine non è stato creato', motivo: 'il pagamento era già stato rimborsato in parte.' });
  return true;
}
