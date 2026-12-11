/**
 * 31/10/2026 (ondata 5) — CON LA CARTA LA FASCIA SI GUARDA QUANDO SI PAGA.
 *
 * ── Il difetto ──────────────────────────────────────────────────────────────────────────────
 * La rotta della carta controlla la fascia quando apre la pagina di Stripe; la pagina resta
 * pagabile per ore, e l'ordine nasce al webhook. Lunedì alle 12:40 «Oggi · 13:00–16:30» passa
 * (Pane Quotidiano chiude alle 13:00, resta il quarto d'ora del ritiro); pagata alle 12:47 o alle
 * 13:01 nasceva un ordine che il negozio non poteva più servire, e il giro lo annullava mezz'ora
 * dopo dicendo al cliente «il negozio non ha accettato in tempo». E l'etichetta è relativa:
 * «Domani» scelto alle 23:50 e pagato alle 00:10 finiva su un ordine nato martedì, e negozio,
 * fattorino, cliente ed email leggevano mercoledì.
 *
 * ── La regola ───────────────────────────────────────────────────────────────────────────────
 * ① L'etichetta si riporta al giorno in cui nasce l'ordine (`fasciaAlGiornoDellOrdine`): tutti i
 *   lettori la contano da `orders.created_at`, e così il conto torna senza colonne nuove.
 * ② La regola unica dei contanti (`motivoFasciaRifiutata`) si rifà adesso, cioè quando l'ordine
 *   nasce: è lo stesso istante da cui contano la scadenza d'accettazione e il giro. Se dice no si
 *   rimborsa subito, con una chiave stabile, e non nasce nessun ordine. La finestra si stringe
 *   soltanto col passare del tempo, quindi un evento riconsegnato non cambia la risposta.
 * ③ Il rimborso lo sa anche il cliente (`diciloAlCliente`): campanella ed email con quanto torna,
 *   perché, e che non c'è nessun ordine. Prima lo sapevano solo gli amministratori, e dopo 30
 *   secondi la pagina degli ordini gli diceva «nessun ordine»: soldi addebitati e spariti.
 * Prove: `tests/unit/con-la-carta-la-fascia-si-guarda-quando-si-paga.test.ts`,
 * `tests/unit/rimborso-della-fascia-persa-il-cliente-lo-sa.test.ts`.
 */
import type Stripe from 'stripe';
import { getStripe } from '@/lib/stripe/client';
import type { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { sendEmail } from '@/lib/email/client';
import { env } from '@/lib/env';
import { formatPriceFromCents } from '@/lib/format';
import { escapeHtml } from '@/lib/html-escape';
import { idDaChiave, notifyAdmins, provaAMandare } from './comune';
import { scritturaFacoltativa } from './esito';
import { merceDelCarrello } from './quadratura';
import { chiudiLaRivendicazioneDelCarrello } from './rivendicazione-del-codice';

type Admin = ReturnType<typeof getAdminSupabase>;

/** Gli orari dei negozi del carrello, letti adesso. Una lettura caduta non è «negozio aperto»: Stripe riprova. */
export async function orariDeiNegozi(admin: Admin, groups: readonly { sellerId: string; storeName?: string | null }[]): Promise<{ nome: string; orari: unknown }[]> {
  const negozi: { nome: string; orari: unknown }[] = [];
  for (const g of groups) {
    const { data, error } = await admin.from('profiles').select('store_name, store_hours').eq('id', g.sellerId).maybeSingle();
    if (error) throw new Error(`[stripe] orari del negozio non letti per la fascia (${error.message})`);
    const riga = data as { store_name?: string | null; store_hours?: unknown } | null;
    negozi.push({ nome: g.storeName || riga?.store_name || 'Il negozio', orari: riga?.store_hours });
  }
  return negozi;
}

/**
 * La fascia non si può più mantenere: rimborso con chiave stabile, carrello chiuso, merce e
 * codice sconto restituiti. `false` se degli ordini sono già nati da un tentativo precedente:
 * lì non si rimborsa merce in lavorazione (la regola del carrello scaduto, 162).
 */
export async function rimborsaLaFasciaPersa(
  admin: Admin,
  session: Stripe.Checkout.Session,
  pendingCheckoutId: string,
  motivo: string,
  cliente: { buyerId: string; fascia: string },
): Promise<boolean> {
  const { data: giaNati, error: errGiaNati } = await admin.from('orders').select('id').eq('stripe_session_id', session.id);
  if (errGiaNati) throw new Error(`[stripe] fascia non più possibile: ordini non letti (${errGiaNati.message})`);
  if (giaNati && giaNati.length > 0) {
    logger.warn('[stripe] fascia non più possibile ma ordini già nati: si prosegue', { pendingCheckoutId, motivo });
    // 11/12/2026 (R05-009) — GLI AMMINISTRATORI LO SANNO, COME NEL CARRELLO SCADUTO CON ORDINI GIÀ NATI
    // (pagamento-senza-ordine.ts): un ordine nato su una fascia che il negozio non può più servire va
    // guardato a mano. Una volta sola, perché qui il gestore prosegue e una riconsegna ripassa di qui;
    // e un avviso che non parte resta nel registro senza cambiare la risposta a Stripe.
    try {
      await notifyAdmins(
        'Fascia persa dopo il pagamento, con ordini già creati',
        `Il carrello ${pendingCheckoutId} è pagato e ha già ${giaNati.length} ordine/i, creati da un passaggio precedente del webhook. Ripassando adesso, la fascia scelta non si può più servire (${motivo}). Non è stato rimborsato niente e il gestore prosegue con quella fascia: va guardato a mano.`,
        '/admin/orders',
        { unaVoltaPer: `fascia-persa-ordini-nati:${pendingCheckoutId}` },
      );
    } catch (err) {
      logger.error('[stripe] fascia non più possibile con ordini già nati: avviso agli amministratori non partito', {
        pendingCheckoutId, motivo, message: err instanceof Error ? err.message : 'errore',
      });
    }
    return false;
  }
  logger.error('[stripe] fascia non più possibile al pagamento: rimborso', { pendingCheckoutId, motivo });
  const pagamento = typeof session.payment_intent === 'string' ? session.payment_intent : null;
  // 28/11/2026 (onda 3, R18-002) — LA CARTA GIÀ TORNATA NON È UN GUASTO DA RITENTARE, NEANCHE QUI.
  // Il carrello scaduto e la quadratura lo sanno già (pagamento-senza-ordine.ts, R13-014/015): se la
  // carta è già stata rimborsata per intero (dal cruscotto, mentre questo avviso falliva) Stripe
  // risponde `charge_already_refunded`, se è contestata in banca `charge_disputed`. Qui si lanciava:
  // nessun ordine nasceva, ma Stripe ripeteva l'evento per tre giorni e gli amministratori non
  // sapevano niente. Adesso sono esiti: il carrello si chiude lo stesso (merce e codice tornano),
  // gli amministratori leggono com'è andata, e al cliente «ti abbiamo rimborsato» si scrive solo se
  // il rimborso l'abbiamo fatto adesso. Si lancia ancora per un errore vero, che al secondo colpo può riuscire.
  let comeEAndato: 'rimborsato' | 'gia-tornato' | 'contestato' = 'rimborsato';
  if (pagamento && (session.amount_total ?? 0) > 0) {
    try {
      await getStripe().refunds.create(
        { payment_intent: pagamento, metadata: { motivo: 'fascia_non_piu_possibile', pending_checkout_id: pendingCheckoutId } },
        { idempotencyKey: `refund_fascia_${pendingCheckoutId}` },
      );
    } catch (err) {
      const e = err as { code?: unknown; raw?: { code?: unknown } } | null;
      const codice = e?.code ?? e?.raw?.code;
      if (codice === 'charge_already_refunded') comeEAndato = 'gia-tornato';
      else if (codice === 'charge_disputed') comeEAndato = 'contestato';
      else {
        logger.error('[stripe] rimborso per fascia non più possibile non riuscito', { pendingCheckoutId, err });
        throw err;
      }
      logger.warn('[stripe] fascia non più possibile: la carta era già tornata, nessun rimborso nuovo', { pendingCheckoutId, comeEAndato });
    }
  }
  const esito = await admin
    .from('pending_checkouts')
    .update({ status: 'CANCELED' })
    .eq('id', pendingCheckoutId)
    .eq('status', 'PENDING')
    .select('id, groups, coupon_code, delivery');
  scritturaFacoltativa(esito, 'carrello chiuso per fascia non più possibile');
  const carrello = (esito.data as Array<{ groups?: unknown; coupon_code?: string | null; delivery?: unknown }> | null)?.[0];
  if (carrello) {
    const merce = merceDelCarrello(carrello.groups);
    if (merce.length > 0) {
      const { error } = await admin.rpc('restore_stock', { p_items: merce });
      if (error) logger.error('[stripe] fascia non più possibile: merce non rimessa in vendita', { pendingCheckoutId, message: error.message });
    }
    const codice = carrello.coupon_code?.trim();
    if (codice) {
      const { error } = await admin.rpc('release_coupon', { p_code: codice });
      if (error) logger.warn('[stripe] fascia non più possibile: codice sconto non restituito', { pendingCheckoutId, message: error.message });
      // Onda 3, R14-004 — e la rivendicazione del cliente si chiude, come nel carrello scaduto.
      else await chiudiLaRivendicazioneDelCarrello(admin, carrello, pendingCheckoutId);
    }
  }
  if (comeEAndato === 'rimborsato') await diciloAlCliente(admin, session, pendingCheckoutId, motivo, cliente);
  const rigaDelRimborso = comeEAndato === 'gia-tornato'
    ? 'La carta risultava già rimborsata per intero: nessun rimborso nuovo, nessun ordine creato.'
    : comeEAndato === 'contestato'
      ? 'La carta è contestata in banca: il rimborso automatico non è partito, va guardato su Stripe. Nessun ordine creato.'
      : 'Rimborsato in automatico, nessun ordine creato.';
  await notifyAdmins(
    comeEAndato === 'rimborsato' ? '⚠️ Pagamento rimborsato: fascia non più possibile' : 'Fascia non più possibile su una carta già tornata',
    `Il carrello ${pendingCheckoutId} è stato pagato quando la fascia scelta non si poteva più servire (${motivo}). ${rigaDelRimborso}`,
    '/admin/orders',
    { unaVoltaPer: `fascia-persa:${pendingCheckoutId}` },
  );
  return true;
}

/**
 * Il cliente ha pagato e non nasce nessun ordine: glielo si dice, una volta sola. La campanella ha
 * un id che dipende dal carrello, quindi Stripe che riconsegna l'evento trova la riga già scritta
 * (23505) e l'email non riparte. Non lancia mai: il rimborso è già fatto, e far ritentare Stripe
 * per un avviso rifarebbe tutto il giro. Un avviso che non parte resta scritto nel registro.
 */
async function diciloAlCliente(
  admin: Admin,
  session: Stripe.Checkout.Session,
  pendingCheckoutId: string,
  motivo: string,
  cliente: { buyerId: string; fascia: string },
): Promise<void> {
  const importo = formatPriceFromCents(session.amount_total ?? 0);
  await avvisaIlClienteDelRimborsoAutomatico(admin, session, {
    chiave: `fascia-persa-cliente:${pendingCheckoutId}`,
    buyerId: cliente.buyerId,
    frase: `Hai pagato ${importo}, ma quando è arrivato il pagamento la consegna «${cliente.fascia}» non si poteva più fare. ` +
      `Ti abbiamo rimborsato tutto e nessun ordine è stato creato.`,
    invito: "Puoi rifare l'ordine con un'altra fascia.",
    oggetto: `💶 Rimborso di ${importo}: la consegna scelta non era più possibile`,
    motivo,
    traccia: { pendingCheckoutId },
  });
}

/**
 * 5/11/2026 — Lo stesso avviso, per ogni rimborso automatico del webhook senza ordine
 * (fascia persa, riserva scaduta, conto che non torna). Prima solo la fascia lo diceva al
 * cliente: negli altri due rami lo sapevano solo gli amministratori.
 */
export async function avvisaIlClienteDelRimborsoAutomatico(
  admin: Admin,
  session: Stripe.Checkout.Session,
  a: { chiave: string; buyerId: string | null; frase: string; invito: string; oggetto: string; motivo: string; traccia: Record<string, unknown> },
): Promise<void> {
  const titolo = '💶 Pagamento rimborsato: nessun ordine creato';
  const banca = 'Il rimborso torna sulla carta che hai usato, di solito entro 5-10 giorni lavorativi: i tempi li decide la tua banca.';
  if (a.buyerId) {
    const { error } = await admin.from('notifications').insert({
      id: idDaChiave(a.chiave),
      category: 'order',
      user_id: a.buyerId,
      title: titolo,
      body: `${a.frase} ${a.invito}`,
      link: '/cart',
    });
    if ((error as { code?: string } | null)?.code === '23505') return;
    if (error) logger.error('[stripe] rimborso automatico: campanella al cliente non scritta', { ...a.traccia, message: error.message });
  }
  const destinatario = session.customer_details?.email ?? session.customer_email ?? null;
  if (!destinatario) return;
  const carrello = `${env.appUrl().replace(/\/$/, '')}/cart`;
  const testo = `${a.frase} Motivo: ${a.motivo} ${banca} ${a.invito} ${carrello}`;
  const p = (t: string) => `<p style="margin:0 0 12px;line-height:1.6">${escapeHtml(t)}</p>`;
  await provaAMandare('email di rimborso automatico al cliente', a.traccia, () => sendEmail({
    to: destinatario,
    subject: a.oggetto,
    html: `${p(a.frase)}${p(`Motivo: ${a.motivo}`)}${p(banca)}<p style="margin:24px 0"><a href="${escapeHtml(carrello)}">${escapeHtml(a.invito)}</a></p>`,
    text: testo,
    // 28/11/2026 (R03-002) — Se non parte, la coda la rimanda: solo all'indirizzo dell'account
    // (customer_email = user.email al checkout), come la conferma d'ordine in ordini.ts.
    rimandaA: a.buyerId && destinatario.toLowerCase() === session.customer_email?.toLowerCase() ? a.buyerId : null,
  }));
}

/** 5/11/2026 — Le due frasi dei rimborsi automatici di lib/stripe/webhook/ordini.ts (carrello scaduto, conto che non torna). */
export async function diciAlClienteDelCarrelloRimborsato(
  admin: Admin,
  session: Stripe.Checkout.Session,
  tipo: 'riserva-scaduta' | 'quadratura',
  pendingCheckoutId: string,
  buyerId: string | null,
  importoCents: number,
): Promise<void> {
  const importo = formatPriceFromCents(importoCents);
  const scaduta = tipo === 'riserva-scaduta';
  await avvisaIlClienteDelRimborsoAutomatico(admin, session, {
    chiave: `${tipo}-cliente:${pendingCheckoutId}`,
    buyerId,
    frase: scaduta
      ? `Hai pagato ${importo}, ma il pagamento è arrivato quando la merce non era più tenuta da parte per te. Ti abbiamo rimborsato tutto e nessun ordine è stato creato.`
      : `Hai pagato ${importo}, ma il conto del carrello non tornava con quello che ti avevamo mostrato. Per non addebitarti una cifra sbagliata ti abbiamo rimborsato tutto e nessun ordine è stato creato.`,
    invito: "Puoi rifare l'ordine dal carrello.",
    oggetto: scaduta ? `💶 Rimborso di ${importo}: il pagamento è arrivato tardi` : `💶 Rimborso di ${importo}: il tuo ordine non è stato creato`,
    motivo: scaduta ? 'il tempo per pagare era scaduto.' : 'il totale non corrispondeva al preventivo.',
    traccia: { pendingCheckoutId },
  });
}
