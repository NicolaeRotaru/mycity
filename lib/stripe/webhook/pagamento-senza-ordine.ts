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

/** Com'è andato il rimborso di un carrello che finisce qui. */
export type EsitoDelRimborso = 'rimborsato' | 'gia-tornato' | 'contestato';

/**
 * 28/11/2026 (R13-014, R13-015) — LA CARTA GIÀ TORNATA NON È UN GUASTO DA RITENTARE.
 * Senza importo: Stripe rimborsa quello che resta. Se la carta è già stata rimborsata per intero
 * (dal cruscotto, da un altro ramo, o da un tentativo di più di 24 ore fa, quando la chiave
 * stabile non vale più) Stripe risponde `charge_already_refunded`; se è contestata in banca,
 * `charge_disputed`. Sono esiti, non guasti: si lanciava, Stripe ripeteva l'evento per tre giorni,
 * e l'avviso agli amministratori non partiva mai (o partiva a ogni ripetizione). Si lancia solo
 * per un errore vero, che al secondo colpo può riuscire.
 */
export async function rimborsaQuelloCheResta(
  stripe: StripeClient,
  paymentIntent: string,
  chiave: string,
  metadata: Record<string, string>,
): Promise<EsitoDelRimborso> {
  try {
    await stripe.refunds.create({ payment_intent: paymentIntent, metadata }, { idempotencyKey: chiave });
    return 'rimborsato';
  } catch (err) {
    const e = err as { code?: unknown; raw?: { code?: unknown } } | null;
    const codice = e?.code ?? e?.raw?.code;
    if (codice === 'charge_already_refunded') return 'gia-tornato';
    if (codice === 'charge_disputed') return 'contestato';
    throw err;
  }
}

/** La riga per gli amministratori, secondo com'è andato il rimborso. */
function comeEAndato(esito: EsitoDelRimborso): string {
  if (esito === 'gia-tornato') return 'La carta risultava già rimborsata per intero: nessun rimborso nuovo.';
  if (esito === 'contestato') return 'La carta è contestata in banca: il rimborso automatico non è partito, va guardato su Stripe.';
  return 'Rimborsato automaticamente.';
}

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
  let esito: EsitoDelRimborso = 'rimborsato';
  if (pi && importoCents > 0) {
    try {
      // R13-014 — Carta già rimborsata per intero o contestata: un esito, non un guasto (rimborsaQuelloCheResta).
      esito = await rimborsaQuelloCheResta(stripe, pi, `refund_scaduto_${pendingCheckoutId}`, {
        motivo: 'riserva_scaduta', pending_checkout_id: pendingCheckoutId,
      });
    } catch (err) {
      logger.error('[stripe] rimborso su riserva scaduta fallito', { pendingCheckoutId, err });
      throw err;   // Stripe riprova: meglio ritentare che tenere soldi non dovuti
    }
  }
  // Una volta sola: una riconsegna (o un avviso che lancia dopo il rimborso) non lo ripete.
  await notifyAdmins(
    '⚠️ Pagamento su carrello scaduto',
    `Un pagamento è arrivato dopo la scadenza della riserva merce (${pendingCheckoutId}). ${comeEAndato(esito)}`,
    '/admin/orders',
    { unaVoltaPer: `riserva-scaduta:${pendingCheckoutId}` },
  );
  if (pi && importoCents > 0 && esito === 'rimborsato') await diciAlClienteDelCarrelloRimborsato(admin, session, 'riserva-scaduta', pendingCheckoutId, pending.buyer_id, importoCents);
}

/**
 * 28/11/2026 (R13-016, R13-017, onda 3) — UN CARRELLO GIÀ CHIUSO NON RIAPRE.
 *
 * Il gestore usciva subito solo per COMPLETED ed EXPIRED. Un carrello chiuso da un passaggio
 * precedente — rimborsato per la fascia non più possibile, per l'incasso diverso dal preventivo
 * (MISMATCH, o CANCELED prima della 126), per la carta già tornata, o chiuso dalla cassa che non
 * ha salvato l'id della pagina — al ritorno dello stesso evento rifaceva tutto il giro: rimborso e
 * avviso di nuovo, e con la fascia «Adesso» e il negozio riaperto l'ordine NASCEVA, già rimborsato.
 * Ora un carrello CANCELED o MISMATCH finisce qui (lo chiama ordini.ts dopo aver letto la carta):
 *   ① ordini già nati (carrello nato a metà): sono il lavoro di un passaggio precedente, niente da fare;
 *   ② carta già rimborsata per intero: il passaggio che ha chiuso il carrello l'ha già fatto e detto;
 *   ③ carta rimborsata in parte o contestata: è il caso della carta già tornata, con le sue chiavi;
 *   ④ carta intatta (la cassa ha chiuso un carrello che poi è stato pagato lo stesso): torna tutto al
 *     cliente, e gli amministratori e il cliente lo sanno una volta sola.
 */
export async function pagatoSuCarrelloChiuso(
  admin: Admin,
  stripe: StripeClient,
  session: Stripe.Checkout.Session,
  pending: CarrelloLetto,
  a: { pendingCheckoutId: string; paymentIntent: string | null; carta: Stripe.Charge | null; groups: PendingGroup[]; buyerId: string },
): Promise<void> {
  const { pendingCheckoutId, paymentIntent: pagamento, carta } = a;
  const { data: nati, error: errNati } = await admin.from('orders').select('id').eq('stripe_session_id', session.id);
  if (errNati) throw new Error(`[stripe] carrello già chiuso: ordini non letti (${errNati.message})`);
  if (nati && nati.length > 0) {
    logger.info('[stripe] carrello già chiuso con ordini nati: nessun ordine nuovo', { pendingCheckoutId, stato: pending.status });
    return;
  }
  const importoCents = session.amount_total ?? 0;
  if (!pagamento || importoCents <= 0) return;
  const giaTornati = carta?.amount_refunded ?? 0;
  if (carta && (carta.refunded || (giaTornati > 0 && giaTornati >= carta.amount))) {
    logger.info('[stripe] carrello già chiuso e carta già rimborsata: niente da fare', { pendingCheckoutId, stato: pending.status });
    return;
  }
  if (carta && (carta.disputed || giaTornati > 0)) {
    await cartaGiaTornata(admin, stripe, session, a);
    return;
  }
  let esito: EsitoDelRimborso;
  try {
    esito = await rimborsaQuelloCheResta(stripe, pagamento, `refund_carrello_chiuso_${pendingCheckoutId}`, {
      motivo: 'carrello_chiuso', pending_checkout_id: pendingCheckoutId,
    });
  } catch (err) {
    logger.error('[stripe] rimborso su carrello già chiuso non riuscito', { pendingCheckoutId, err });
    throw err;
  }
  if (esito === 'gia-tornato') {
    // Il caso normale: il passaggio che ha chiuso il carrello l'aveva già rimborsato e detto.
    logger.info('[stripe] carrello già chiuso e già rimborsato: niente da fare', { pendingCheckoutId, stato: pending.status });
    return;
  }
  await notifyAdmins(
    'Pagamento arrivato su un carrello già chiuso',
    `Sul carrello ${pendingCheckoutId}, già chiuso (${pending.status}), è arrivato un pagamento: nessun ordine creato. ${comeEAndato(esito)}`,
    '/admin/orders',
    { unaVoltaPer: `carrello-chiuso:${pendingCheckoutId}` },
  );
  if (esito === 'rimborsato') {
    await avvisaIlClienteDelRimborsoAutomatico(admin, session, {
      chiave: `carrello-chiuso-cliente:${pendingCheckoutId}`, buyerId: pending.buyer_id, traccia: { pendingCheckoutId },
      frase: `Hai pagato ${formatPriceFromCents(importoCents)}, ma il carrello era già stato chiuso: ti abbiamo rimborsato e nessun ordine è stato creato.`,
      invito: "Puoi rifare l'ordine dal carrello.", oggetto: 'Pagamento rimborsato: il tuo ordine non è stato creato', motivo: 'il carrello era già stato chiuso.',
    });
  }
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
  //
  // 28/11/2026 (R13-015) — PRIMA IL RIMBORSO, POI L'AVVISO, UNA VOLTA SOLA. L'avviso partiva prima
  // del rimborso: con la carta già rimborsata o contestata il rimborso falliva, si lanciava, Stripe
  // ripeteva e l'avviso arrivava di nuovo a ogni ripetizione. Ora «già rimborsata» e «contestata»
  // sono esiti (rimborsaQuelloCheResta), e l'avviso porta la chiave del carrello.
  const pagamento = typeof session.payment_intent === 'string' ? session.payment_intent : null;
  let esito: EsitoDelRimborso = 'rimborsato';
  if (pagamento && incassatoCents > 0) {
    try {
      esito = await rimborsaQuelloCheResta(stripe, pagamento, `refund_quadratura_${pendingCheckoutId}`, {
        motivo: 'quadratura_fallita', pending_checkout_id: pendingCheckoutId,
      });
    } catch (err) {
      // Qui il ritentativo ha senso: un rimborso fallito per un motivo
      // tecnico puo' riuscire al secondo colpo.
      logger.error('[stripe] rimborso su quadratura fallita non riuscito', { pendingCheckoutId, err });
      throw err;
    }
  }
  await notifyAdmins(
    '⚠️ Incasso diverso dal preventivo',
    `Sul carrello ${pendingCheckoutId} Stripe ha incassato ${formatPriceFromCents(incassatoCents)} ma il preventivo era ${formatPriceFromCents(attesoCents)}. Nessun ordine creato: va guardato a mano. ${comeEAndato(esito)}`,
    '/admin/orders',
    { unaVoltaPer: `quadratura:${pendingCheckoutId}` },
  );
  // Prima della migrazione 126 'MISMATCH' non è ammesso: si segna 'CANCELED'.
  // Se il segno non passa Stripe NON riprova: il perché in quadratura.ts (R81).
  await chiudiIlCarrelloPerQuadratura(admin, pendingCheckoutId);
  if (pagamento && incassatoCents > 0 && esito === 'rimborsato') await diciAlClienteDelCarrelloRimborsato(admin, session, 'quadratura', pendingCheckoutId, pending.buyer_id, incassatoCents);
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
