import type { SupabaseClient } from '@supabase/supabase-js';
import { after } from 'next/server';
import { nellaFila } from '@/lib/api/dopo-la-risposta';
import { refundOrder } from '@/lib/stripe/payout';
import { isStripeConfigured } from '@/lib/stripe/client';
import { logger } from '@/lib/logger';
import { restaDaRimborsareSullaCarta } from '@/lib/ordini/soldi-sulla-carta';
import { contantiIncassati } from '@/lib/rimborsi/regole-del-rimborso';
import { STATI_IN_CUI_SI_INCASSA } from '@/lib/rider/incasso-alla-consegna';
import { ilCarrelloAspettaLaDivisione } from '@/lib/stripe/rimborsi-da-dividere';
import { notifyAdmins } from '@/lib/stripe/webhook/comune';
import { sendEmail } from '@/lib/email/client';
import { ordineAnnullatoAlNegozioTemplate, ordineAnnullatoTemplate, refundIssuedTemplate } from '@/lib/email/templates';
import { formatPriceFromCents } from '@/lib/format';
import { consegnaDopoLAnnullo, consegnaSenzaLaVeloce, type RigaRicalcolata } from '@/lib/ordini/prezzi';
import { eConsegnaVeloce } from '@/lib/ordini/consegna-veloce';
// 30/10/2026 — Il ricalcolo dopo un annullo legge e scrive `gross_total_cents`, che esiste solo dopo
// la migrazione 124: senza ripiego, prima della 124 la lettura falliva intera e la regola del negozio
// che rifiuta non scattava (rimborso pieno, senza che nessuno lo sapesse).
import { CAMPI_124, conRipiegoSchema, senzaCampi, senzaColonne } from '@/lib/db/migrazione-124';
import { chiaveDelCarrelloInContanti } from '@/lib/ordini/chiave-del-carrello';
import {
  htmlDelCarrello,
  righeDelCarrello,
  type AvvisoDelCarrello,
  type ComeHaPagato,
} from '@/lib/email/annullo-nel-carrello';

/**
 * ANNULLARE UN ORDINE VUOL DIRE ANCHE RESTITUIRE I SOLDI.
 *
 * Difetto bloccante trovato dalla radiografia del 21/8/2026. L'annullamento del
 * cliente e il rifiuto del negozio passavano da due funzioni del database
 * (`cancel_order`, `seller_reject_order`) che facevano due cose sole: mettere
 * l'ordine in CANCELED e rimettere la merce a magazzino. Del denaro non si
 * occupava nessuno.
 *
 * Un ordine pagato con carta finiva annullato con i soldi ancora da noi. Il
 * cliente leggeva «Niente addebiti» e sull'estratto conto l'addebito c'era.
 * Nessun processo li restituiva: restavano finché qualcuno non se ne accorgeva
 * a mano. Stessa cosa per il credito MyCity speso sull'ordine.
 *
 * La logica giusta esisteva già, ma in un posto solo: la rotta di annullamento
 * dell'amministrazione. Era una copia unica dentro un percorso che il cliente
 * non attraversa mai. Ora sta qui, e la usano tutti e tre.
 */

export type EsitoAnnullo =
  | {
      ok: true;
      refundId: string | null;
      /**
       * 31/10/2026 — Presente solo se il credito MyCity speso sull'ordine NON è
       * tornato al cliente nemmeno dopo i ritentativi: quanti centesimi mancano.
       * L'ordine resta annullato (il rimborso carta, se c'era, è già partito) e
       * gli amministratori sono già stati avvisati: chi chiama non deve dire
       * «credito restituito».
       */
      creditoNonTornatoCents?: number;
    }
  | {
      ok: false;
      motivo:
        | 'CONTANTI_INCASSATI'
        | 'STRIPE_NON_CONFIGURATO'
        | 'RIMBORSO_FALLITO'
        | 'ANNULLAMENTO_FALLITO'
        | 'GIA_ANNULLATO'
        // 16/10/2026 — sul pagamento c'è un rimborso dal cruscotto ancora da
        // dividere fra i negozi: quanto rendere si sa solo dopo la divisione.
        | 'RIMBORSO_DA_DIVIDERE';
      dettaglio?: string;
      /**
       * 28/11/2026 (onda 3, R18-010/011) — Solo con GIA_ANNULLATO: il turno l'ha perso chi chiama, ma
       * l'ordine NON è annullato. Fra la lettura della rotta e la scrittura è passato a questo stato
       * (NEW → ACCEPTED, il negozio che accetta mentre il cliente annulla) e resta vivo: chi risponde
       * non deve dire «Ordine già annullato». Assente quando l'ordine è annullato davvero, o quando
       * la rilettura non è riuscita (allora si risponde come prima).
       */
      statoAdesso?: string;
    };

/**
 * 28/11/2026 (onda 3, R18-010/011/013) — IL TURNO PERSO SI SPIEGA RILEGGENDO L'ORDINE.
 *
 * La scrittura che prende il turno tocca zero righe in tre casi diversi, e prima rispondevano tutti
 * GIA_ANNULLATO: ① un altro annullo è passato prima (annullato davvero); ② lo stato è cambiato fra
 * la lettura della rotta e la scrittura (il negozio ha accettato mentre il cliente annullava: le
 * rotte scrivevano «Ordine già annullato» su un ordine vivo); ③ coi contanti, il fattorino ha
 * registrato l'incasso nello stesso istante (la scrittura ora lo esclude): CONTANTI_INCASSATI,
 * come se la rotta l'avesse letto prima. Non lancia: nel dubbio si risponde come prima.
 */
async function perchéIlTurnoÈPerso(admin: SupabaseClient, order: OrdineDaAnnullare): Promise<EsitoAnnullo> {
  const comePrima: EsitoAnnullo = { ok: false, motivo: 'GIA_ANNULLATO' };
  try {
    const { data, error } = await admin
      .from('orders')
      .select('delivery_status, payment_status, cash_confirmed_at')
      .eq('id', order.id)
      .maybeSingle();
    if (error || !data) return comePrima;
    const adesso = data as { delivery_status?: string | null; payment_status?: string | null; cash_confirmed_at?: string | null };
    if (!adesso.delivery_status || adesso.delivery_status === 'CANCELED') return comePrima;
    if (order.payment_method === 'cod' && contantiIncassati(adesso)) return { ok: false, motivo: 'CONTANTI_INCASSATI' };
    return { ok: false, motivo: 'GIA_ANNULLATO', statoAdesso: adesso.delivery_status };
  } catch {
    return comePrima;
  }
}

/**
 * I campi che servono per decidere cosa fare dei soldi.
 *
 * 27/8/2026 (R121) — `coupon_code` MANCAVA, quindi il codice sconto non veniva
 * nemmeno letto: chi annullava restava senza buono senza aver comprato niente.
 */
export const COLONNE_ANNULLO =
  'id, user_id, seller_id, total_price, payment_method, payment_status, delivery_status, ' +
  'stripe_payment_intent, wallet_applied_cents, cash_confirmed_at, refunded_amount_cents, coupon_code, ' +
  // 6/9/2026 — La targa del CARRELLO. Un carrello con due negozi diventa due
  // ordini che portano lo stesso codice sconto, rivendicato una volta sola: per
  // sapere se restituirlo bisogna sapere se l'altro ordine lo tiene ancora.
  'stripe_session_id, ' +
  // 16/10/2026 — La pausa del carrello: un rimborso dal cruscotto ancora da
  // dividere fra i negozi (lib/stripe/rimborsi-da-dividere.ts).
  'internal_dispute_status';

export type OrdineDaAnnullare = {
  id: string;
  user_id: string;
  seller_id?: string | null;
  total_price: number | string;
  payment_method: string | null;
  payment_status: string | null;
  delivery_status: string | null;
  stripe_payment_intent: string | null;
  wallet_applied_cents?: number | null;
  cash_confirmed_at?: string | null;
  refunded_amount_cents?: number | null;
  coupon_code?: string | null;
  /** Sugli ordini con carta: la sessione di pagamento, cioè il carrello di origine. */
  stripe_session_id?: string | null;
  /** 'RIMBORSO_DA_RIPARTIRE' = sul pagamento c'è un rimborso dal cruscotto da dividere. */
  internal_dispute_status?: string | null;
};

/** Quante volte si prova a restituire il credito MyCity prima di avvisare una persona. */
const TENTATIVI_STORNO_CREDITO = 3;
/** Pausa fra un tentativo e l'altro, moltiplicata per il numero del tentativo. */
const PAUSA_STORNO_CREDITO_MS = 200;

/**
 * R06-008 — Dopo un rimborso caduto: sull'ordine adesso risulta reso (o prenotato) tutto il totale,
 * e più di quanto aveva letto chi annulla? Allora l'ha fatto un altro annullo nel frattempo. Un reso
 * parziale arrivato in mezzo non basta: lì l'ordine resta vivo e il rimborso è fallito davvero.
 * Nel dubbio (lettura caduta) no: si risponde come prima.
 */
async function resoTuttoDaUnAltro(admin: SupabaseClient, order: OrdineDaAnnullare): Promise<boolean> {
  try {
    const { data, error } = await admin.from('orders').select('total_price, refunded_amount_cents').eq('id', order.id).maybeSingle();
    if (error || !data) return false;
    const adesso = data as { total_price?: number | string | null; refunded_amount_cents?: number | null };
    const reso = Number(adesso.refunded_amount_cents ?? 0);
    return reso > Number(order.refunded_amount_cents ?? 0) && reso >= Math.round(Number(adesso.total_price ?? 0) * 100);
  } catch {
    return false;
  }
}

/** R18-005 (collaudo 3) — La merce di quest'ordine annullato è già tornata in vendita? Nel dubbio (lettura caduta) no. */
async function laMerceETornataInVendita(admin: SupabaseClient, orderId: string): Promise<boolean> {
  try {
    const { data, error } = await admin.from('orders').select('stock_restored_at').eq('id', orderId).maybeSingle();
    if (error || !data) return false;
    return Boolean((data as { stock_restored_at?: string | null }).stock_restored_at);
  } catch {
    return false;
  }
}

/**
 * 28/11/2026 (onda 2, R06-011) — Il rimborso sulla carta è caduto dopo che questo annullo aveva preso il
 * turno (CANCELED): l'ordine torna allo stato di prima, così si può riprovare. Solo se è ancora annullato
 * e il rimborsato è quello letto da chi annulla: se nel frattempo un altro rimborso l'ha chiuso, resta
 * chiuso. Se non torna e non l'ha chiuso nessuno, è un ordine annullato e pagato senza rimborso: lo
 * sanno gli amministratori (come nel giro degli ordini scaduti).
 */
async function riportaInVitaDopoIlRimborsoCaduto(admin: SupabaseClient, order: OrdineDaAnnullare, stato: string): Promise<void> {
  let motivo = 'la riga è cambiata nel frattempo';
  try {
    let q = admin
      .from('orders')
      .update({ delivery_status: stato, canceled_at: null })
      .eq('id', order.id)
      .eq('delivery_status', 'CANCELED')
      // 28/11/2026 (onda 3, R18-005, collaudo 3) — Un ordine la cui merce è già tornata in vendita non
      // torna vivo: il fattorino lo consegnerebbe e in vetrina resterebbe un pezzo fantasma (il prossimo
      // annullo trova il segno e non toglie niente). Resta annullato, e gli amministratori lo sanno.
      .is('stock_restored_at', null);
    if (order.refunded_amount_cents != null) q = q.eq('refunded_amount_cents', Number(order.refunded_amount_cents));
    const { data, error } = await q.select('id');
    if (!error && Array.isArray(data) && data.length > 0) return;
    if (error) motivo = error.message;
    else if (await resoTuttoDaUnAltro(admin, order)) return;
    else if (await laMerceETornataInVendita(admin, order.id)) {
      motivo = 'la sua merce è già tornata in vendita, quindi resta annullato: non lo rimetto in consegna';
    }
  } catch (err) {
    motivo = err instanceof Error ? err.message : String(err);
  }
  logger.error('[annullaERimborsa] ordine annullato e NON rimborsato: non è tornato com era', { orderId: order.id, motivo });
  try {
    await notifyAdmins(
      'Ordine annullato e NON rimborsato',
      `L'ordine #${order.id.slice(0, 6).toUpperCase()}, pagato con la carta, risulta annullato ma il rimborso non è riuscito, ` +
        `e non sono riuscito a rimetterlo com'era (${motivo}). Chi aveva chiesto l'annullo ha letto «rimborso non riuscito»: ` +
        'controlla su Stripe se il cliente ha avuto i suoi soldi e, se no, rimborsalo a mano.',
      '/admin/orders',
    );
  } catch (err) {
    logger.error('[annullaERimborsa] avviso agli amministratori non partito', { orderId: order.id, err });
  }
}

/**
 * 28/11/2026 (onda 2, R06-005) — IL CREDITO MYCITY TORNA DA UNA STRADA SOLA.
 *
 * Stava dentro `annullaERimborsa`; il giro degli ordini scaduti ne aveva una copia sua, con un
 * tentativo solo: un timeout di `wallet_credit` e il credito del cliente restava fermo fino a un
 * intervento a mano, mentre l'annullo del cliente ci riprovava tre volte. Ora la usano tutti e due.
 * Ritorna i centesimi NON restituiti. Le regole (ritentativi sicuri perché `wallet_credit` è
 * idempotente su motivo+ordine, avviso agli amministratori) sono scritte qui sotto.
 */
export async function restituisciIlCreditoDellOrdine(
  admin: SupabaseClient,
  order: { id: string; user_id: string; wallet_applied_cents?: number | null },
  motivoCredito: string,
  opzioni: { avvisaGliAmministratori?: boolean } = {},
): Promise<number> {
  const walletCents = Number(order.wallet_applied_cents ?? 0);
  if (walletCents <= 0) return 0;
  let ultimoErrore: unknown = null;
  for (let tentativo = 1; tentativo <= TENTATIVI_STORNO_CREDITO; tentativo++) {
    try {
      const { error: wErr } = await admin.rpc('wallet_credit', {
        p_user: order.user_id,
        p_cents: walletCents,
        p_reason: motivoCredito,
        p_ref: order.id,
      });
      if (!wErr) return 0;
      ultimoErrore = wErr.message;
    } catch (err) {
      ultimoErrore = err instanceof Error ? err.message : err;
    }
    logger.warn('[annullaERimborsa] storno credito fallito, ritento', { orderId: order.id, tentativo, err: ultimoErrore });
    if (tentativo < TENTATIVI_STORNO_CREDITO) {
      await new Promise((r) => setTimeout(r, PAUSA_STORNO_CREDITO_MS * tentativo));
    }
  }
  logger.error('[annullaERimborsa] credito MyCity NON restituito: ordine annullato, soldi del cliente fermi', {
    orderId: order.id,
    userId: order.user_id,
    cents: walletCents,
    err: ultimoErrore,
  });
  // Il giro degli ordini scaduti manda il suo avviso, con la merce non tornata nella stessa riga.
  if (opzioni.avvisaGliAmministratori === false) return walletCents;
  try {
    await notifyAdmins(
      'Credito MyCity non restituito dopo un annullo',
      `L'ordine #${order.id.slice(0, 6).toUpperCase()} è annullato, ma il credito MyCity che il cliente aveva speso ` +
        `(${(walletCents / 100).toFixed(2).replace('.', ',')} €) non è tornato sul suo saldo: la scrittura è caduta ` +
        `${TENTATIVI_STORNO_CREDITO} volte. Un nuovo annullo non ci riprova, perché l'ordine risulta già annullato. ` +
        `Va restituito a mano (cliente ${order.user_id}, ordine ${order.id}).`,
      '/admin/orders',
    );
  } catch (err) {
    logger.error('[annullaERimborsa] avviso agli amministratori non partito', { orderId: order.id, err });
  }
  return walletCents;
}

/**
 * Porta l'ordine ad annullato e rimette a posto il denaro: rimborso sulla carta
 * se era pagato, credito MyCity restituito se ne era stato usato, merce a
 * magazzino. NON decide CHI può annullare: quello resta a chi la chiama.
 */
export async function annullaERimborsa(
  admin: SupabaseClient,
  order: OrdineDaAnnullare,
  opts: {
    reason: string;
    metadata?: Record<string, string>;
    motivoCredito?: string;
    /**
     * R31-022 — Chi annulla sa che la merce non c'è più in negozio (già ritirata dal fattorino, o
     * consegnata): non si rimette a scaffale. Il «cliente assente» non lo passa: lì la merce torna
     * col fattorino.
     */
    merceNonTorna?: boolean;
  },
): Promise<EsitoAnnullo> {
  // 053 — Un ordine già rimborsato in parte ha stato 'PARTIALLY_REFUNDED':
  // trattarlo come «niente da rimborsare» lasciava indietro il residuo, cioè la
  // parte di soldi che il cliente non aveva mai riavuto. La regola sta in
  // lib/ordini/soldi-sulla-carta.ts: il giro degli ordini mai accettati usa la stessa.
  const isPaidCard = restaDaRimborsareSullaCarta(order);

  // Il credito MyCity speso sull'ordine torna al cliente: senza, l'annullamento
  // gli costa comunque quei soldi. Vale su entrambi i rami, carta compresa.
  // Non lancia mai: sul ramo carta viene chiamata a rimborso gia' emesso, e un
  // errore qui non deve far raccontare al chiamante che il rimborso e' fallito.
  //
  // 31/10/2026 — IL CREDITO CHE NON TORNAVA NON LO VEDEVA NESSUNO.
  //
  // Se `wallet_credit` cadeva (un timeout, una connessione persa) qui c'era solo
  // un `logger.warn`, e l'annullo rispondeva ok. Ma l'ordine e' gia' CANCELED:
  // un secondo annullo risponde GIA_ANNULLATO e non ci riprova. Il cliente che
  // aveva pagato 20 € col credito li perdeva, e nessuno lo sapeva.
  //
  // Ora: ① si ritenta. E' sicuro perche' `wallet_credit` e' idempotente sulla
  // coppia motivo+chiave (migrazione 143, indice `wallet_ledger_chiave_idx`):
  // stesso motivo e stesso `p_ref` a ogni tentativo, quindi una prima chiamata
  // che ha scritto davvero e poi ha perso la risposta non accredita due volte.
  // ② Se non torna nemmeno cosi', lo si dice: errore nel registro, avviso agli
  // amministratori con ordine, cliente e importo, e la cifra mancante esce
  // nell'esito (`creditoNonTornatoCents`). Ritorna i centesimi NON restituiti.
  const restituisciCredito = () =>
    restituisciIlCreditoDellOrdine(admin, order, opts.motivoCredito ?? 'order_canceled');

  // 31/10/2026 (collaudo) — L'email di annullo scrive «Il credito MyCity che avevi usato (4,00 €) ti è
  // stato restituito» leggendo `wallet_applied_cents`. Se lo storno è caduto, quella riga mentiva: l'email
  // riceve solo il credito tornato davvero, e con 0 la riga non esce.
  const conIlCreditoTornato = (nonTornatoCents: number) => ({
    ...order,
    wallet_applied_cents: Math.max(0, Number(order.wallet_applied_cents ?? 0) - nonTornatoCents),
  });

  /**
   * 27/8/2026 (R121) — IL CODICE SCONTO RESTAVA BRUCIATO.
   *
   * Il codice si consuma in modo atomico prima di creare l'ordine
   * (`claim_coupon`). La restituzione (`release_coupon`) esisteva, ma la
   * chiamavano solo il rifiuto del negozio e i rimbalzi del carrello: dal
   * 21/8 il pulsante «Annulla ordine» del cliente passa di qui, e di qui non
   * la chiamava nessuno. Il cliente perdeva il buono di benvenuto senza aver
   * comprato niente, e lo scopriva premendo «Applica» — cioè mentre stava
   * riprovando a ordinare.
   *
   * 3/9/2026 — «UNA RESTITUZIONE DI TROPPO NON FA DANNO» ERA FALSO.
   *
   * Qui c'era scritto: «`release_coupon` non scende mai sotto zero, quindi una
   * restituzione di troppo non fa danno: è un no-op». Vale solo quando il
   * contatore è già a zero. `greatest(0, uses_count - 1)` toglie un uso VERO
   * ogni volta che il contatore è ≥ 1: su un buono con tetto 2 usato da 2
   * ordini, una restituzione di troppo lo riporta a 0 e il buono accetta altri
   * 2 ordini — 4 sconti su un tetto di 2. Ogni uso in più è uno sconto che
   * nessuno ha deciso di regalare.
   *
   * Il difetto vero era il doppione nella rotta del rifiuto del negozio (tolto).
   * Ma la classe di errore resta finché `release_coupon` è un contatore globale
   * che non sa PER QUALE ORDINE la stanno chiamando: qualunque doppio percorso
   * di annullo la scala due volte.
   *
   * Perciò la chiamata porta anche l'id dell'ordine: la funzione del database
   * scala l'uso solo se `orders.coupon_released_at` è ancora vuoto, e lo marca
   * nella stessa istruzione (lo stesso schema di `claim_coupon`). La seconda
   * chiamata, da qualunque strada arrivi, non scala più niente.
   *
   * 5/11/2026 — Quella funzione e quella colonna nelle migrazioni non c'erano:
   * le crea la 200 (da applicare a mano). Finché non è applicata, il ripiego
   * qui sotto su PGRST202 scala come prima.
   */
  /**
   * 6/9/2026 — IL CODICE TORNAVA IN CIRCOLO MENTRE UN ALTRO ORDINE LO USAVA ANCORA.
   *
   * Il codice si rivendica UNA volta per carrello (`claim_coupon`, in cassa), ma
   * ogni negozio del carrello diventa un ordine suo, e ognuno porta scritto
   * `coupon_code`. Annullare o farsi rifiutare l'ordine del negozio A
   * restituiva il codice PER INTERO mentre l'ordine del negozio B teneva ancora
   * lo sconto: un codice monouso tornava riutilizzabile, e le campagne «primi
   * 50» duravano piu' di 50.
   *
   * Qui si guarda se un altro ordine dello stesso carrello, non annullato, porta
   * ancora quel codice. In quel caso non si restituisce niente: lo fara'
   * l'ultimo ordine del carrello che se ne va.
   *
   * Il carrello della carta è la sessione di pagamento. 27/11/2026 (R06-010) —
   * Quello in contanti si ritrova dalla riga del tentativo di cassa
   * (`cod_checkout_attempts.order_ids`, letta per cliente, con l'indice), come fa
   * la consegna del carrello più sotto (`ordiniDelCarrello`): prima qui coi
   * contanti non si guardava, e un codice monouso tornava libero mentre l'altro
   * negozio dello stesso carrello lo teneva. LIMITE DICHIARATO: sulle righe
   * dell'ordine non c'è una chiave del carrello, e senza quella riga il carrello
   * non si ritrova: allora si restituisce come prima — meglio un uso regalato che
   * un cliente che perde il buono senza aver comprato. La chiusura completa vuole
   * una colonna «carrello» sugli ordini: e' una migrazione, quindi si firma a parte.
   */
  // 5/11/2026 — La restituzione del codice sta fuori (`restituisciIlCodiceDellOrdine`, più sotto in
  // questo file): la usa anche il giro degli ordini scaduti, che prima chiamava release_coupon col
  // solo codice e rimetteva in circolo un codice monouso ancora tenuto da un altro ordine del carrello.
  const restituisciCoupon = () => restituisciIlCodiceDellOrdine(admin, order);

  // R31-022 — La merce non c'è più in negozio (lo dice chi annulla): annullare non la rimette in vendita.
  const merceUscita = opts.merceNonTorna === true;

  // Contanti già incassati dal fattorino: la restituzione è un fatto fisico e la
  // decide una persona. Annullare in silenzio lascerebbe il cliente senza merce
  // e senza soldi.
  // 5/11/2026 — La regola comune (`contantiIncassati`): anche il ritiro pagato
  // al banco (DELIVERED + PAID, senza cash_confirmed_at) e' un incasso vero.
  if (order.payment_method === 'cod' && contantiIncassati(order)) {
    return { ok: false, motivo: 'CONTANTI_INCASSATI' };
  }

  if (isPaidCard) {
    if (!isStripeConfigured()) return { ok: false, motivo: 'STRIPE_NON_CONFIGURATO' };

    // 16/10/2026 (riesame del lotto) — PRIMA SI DIVIDE, POI SI ANNULLA.
    // Su un carrello di più negozi un rimborso fatto dal cruscotto Stripe non
    // è scritto su nessun ordine finché non viene diviso: il residuo qui sotto
    // (lordo meno già rimborsato) lo ignorava, e si rendeva di nuovo tutto. Il
    // perché e il caso stanno in lib/stripe/rimborsi-da-dividere.ts.
    if (await ilCarrelloAspettaLaDivisione(admin, order)) {
      logger.warn('[annullaERimborsa] annullo fermo: c e un rimborso dal cruscotto da dividere', { orderId: order.id });
      try {
        await notifyAdmins(
          'Annullo in attesa: prima va diviso il rimborso dal cruscotto',
          `Qualcuno ha chiesto di annullare l'ordine #${order.id.slice(0, 6).toUpperCase()}, pagato con la carta insieme ad altri negozi. ` +
            "Sullo stesso pagamento c'è un rimborso fatto dal cruscotto Stripe che non è ancora diviso fra i negozi: " +
            "finché non lo è, non si sa quanto rendere e l'ordine non si annulla. Dividilo dalla pagina Ordini, " +
            'riquadro «Rimborsi dal cruscotto da dividere», poi annulla di nuovo.',
          '/admin/orders',
        );
      } catch (err) {
        logger.error('[annullaERimborsa] avviso agli amministratori non partito', { orderId: order.id, err });
      }
      return { ok: false, motivo: 'RIMBORSO_DA_DIVIDERE' };
    }

    // 28/11/2026 (onda 2, R06-011) — IL TURNO SI PRENDE ANCHE SULLA CARTA, PRIMA DEL GIRO E DEL RIMBORSO.
    // Sui contanti il turno è la scrittura di CANCELED condizionata sullo stato letto (R131, più sotto):
    // qui no, e due annulli da strade diverse (il cliente e il negozio, o un doppio tocco) passavano
    // tutti e due, rifacevano il giro del carrello, chiamavano il rimborso e, se il secondo passava,
    // restituivano il credito MyCity con due motivi diversi (wallet_credit è idempotente solo su
    // motivo+ordine). Adesso passa uno solo: gli altri trovano zero righe e se ne vanno senza toccare
    // carrello né soldi (GIA_ANNULLATO, come sui contanti). Lo stesso schema del giro degli ordini
    // scaduti (app/api/cron/expire-stale-orders): CANCELED prima, e se il rimborso cade l'ordine torna
    // com'era. Un ordine già consegnato non si annulla (054: lo stato resta DELIVERED, lo decide
    // refundOrder): lì il turno non si prende, e a fermare il doppio rimborso resta la prenotazione.
    const statoLetto = order.delivery_status ?? '';
    const turnoSuQuestoOrdine = statoLetto !== 'DELIVERED';
    const annullatoIl = new Date().toISOString();
    if (turnoSuQuestoOrdine) {
      const { data: preso, error: errTurno } = await admin
        .from('orders')
        .update({ delivery_status: 'CANCELED', canceled_at: annullatoIl })
        .eq('id', order.id)
        .neq('delivery_status', 'CANCELED')
        // Lo stato che il chiamante ha controllato: se nel frattempo è cambiato, zero righe.
        .eq('delivery_status', statoLetto)
        .select('id');
      if (errTurno) return { ok: false, motivo: 'ANNULLAMENTO_FALLITO', dettaglio: errTurno.message };
      // R18-010/011 — Zero righe: annullato da un altro, o solo cambiato di stato (resta vivo).
      if (!preso || preso.length === 0) return perchéIlTurnoÈPerso(admin, order);
    }

    let giro: GiroDelCarrello | null = null;
    let rimborsoUscito = false;
    try {
      // 30/10/2026 — Prima si rifà la consegna dei negozi rimasti: il rimborso rende il totale nuovo.
      giro = await ricalcolaLaConsegnaDelGiro(admin, order.id);
      const totaleCent = giro ? giro.totaleCents : Math.round(Number(order.total_price) * 100);
      const giaRimborsato = Number(order.refunded_amount_cents ?? 0);
      const residuoCent = Math.max(0, totaleCent - giaRimborsato);
      // 21/11/2026 (R02-001) — «Rimborso emesso» non lo manda più `refundOrder` dentro la richiesta:
      // parte dopo la risposta (`avvisaIlClienteDelRimborso`), con l'importo che è tornato davvero.
      const res = await refundOrder({
        orderId: order.id,
        amountCents: residuoCent,
        reason: opts.reason,
        metadata: opts.metadata,
        notifyBuyer: false,
        ...(merceUscita ? { merceNonTorna: true } : {}),
        // R06-011 — CANCELED l'ha scritto questo annullo, adesso, e la merce non l'ha rimessa nessuno: anche
        // con un rimborso parziale di prima (lib/ordini/rimessa-a-scaffale.ts), come il giro degli scaduti.
        ...(turnoSuQuestoOrdine ? { annullatoDaChiChiama: true } : {}),
      });
      rimborsoUscito = true;
      // refundOrder ha già impostato CANCELED + canceled_at + payment_status.
      //
      // 28/8/2026 — IL CREDITO TORNA ANCHE QUI. Il rimborso sulla carta copre
      // `total_price`, che è il totale DOPO lo scomputo del credito MyCity: il
      // credito speso sull'ordine è un'altra somma, e su questo ramo non lo
      // restituiva nessuno. Un ordine da 30 € pagato con 20 € di credito e 10 €
      // di carta si annullava restituendo 10 €. La funzione del database che
      // faceva il rifiuto del negozio lo restituiva già: senza questa riga,
      // farlo passare di qui sarebbe un passo indietro per chi compra.
      // R06-013 — Prima si rende il credito, poi parte «Rimborso emesso»: l'email dice anche il credito
      // tornato davvero (non lancia mai, vedi `restituisciCredito`).
      const creditoNonTornato = await restituisciCredito();
      await avvisaIlClienteDelRimborso(
        admin, order, res.importoCents, opts.reason,
        Math.max(0, Number(order.wallet_applied_cents ?? 0) - creditoNonTornato),
      );
      await restituisciCoupon();
      // 30/10/2026 — `refundOrder` manda «Rimborso emesso» con l'importo e basta: se la consegna del
      // carrello si è rifatta, il cliente riceve anche il perché dei 16 € su 18 e il conto della frutta.
      if (giro?.avviso) {
        // 5/11/2026 — Sulla carta torna il residuo (totale nuovo meno quanto era gia'
        // stato rimborsato), lo stesso importo di «Rimborso emesso»: l'email del
        // carrello diceva il totale nuovo («ti tornano 16 €» su un rimborso di 11).
        const avvisoVero = giaRimborsato > 0
          ? { ...giro.avviso, tornaCents: residuoCent, spesaCents: null }
          : giro.avviso;
        await avvisaLaCampanellaDelCarrello(admin, order.user_id, avvisoVero, 'carta');
        await avvisaIlClienteDellAnnullo(admin, conIlCreditoTornato(creditoNonTornato), opts.reason, { avviso: avvisoVero, come: 'carta' }, {
          annullatoDalCliente: opts.metadata?.source === 'buyer_cancel',
        });
      }
      return {
        ok: true,
        refundId: res.refundId,
        ...(creditoNonTornato > 0 ? { creditoNonTornatoCents: creditoNonTornato } : {}),
      };
    } catch (err) {
      // 27/11/2026 (R06-008) — IL DOPPIO TOCCO NON È UN RIMBORSO FALLITO.
      // Due tocchi su «Annulla» con la carta: il primo prenota il rimborso, il secondo trova il tetto
      // pieno e `refundOrder` lancia («già registrato», o «importo non valido» se il primo ha finito).
      // Qui si rispondeva «rimborso fallito» a chi aveva toccato, e la `rimetti` del secondo, che aveva
      // scritto il suo segno col rimborsato letto prima, trovava la riga cambiata dal primo e mandava
      // agli amministratori un falso «Carrello da sistemare a mano». Se adesso sull'ordine risulta reso
      // tutto, e più di quanto aveva letto chi annulla, i soldi li ha già presi un altro annullo: lo si
      // dice (GIA_ANNULLATO) e il carrello resta com'è, quello su cui il primo ha fatto il rimborso.
      if (!rimborsoUscito && (await resoTuttoDaUnAltro(admin, order))) {
        logger.info('[annullaERimborsa] doppio annullo: il rimborso l ha già preso un altro annullo dello stesso ordine', {
          orderId: order.id, err: err instanceof Error ? err.message : String(err),
        });
        return { ok: false, motivo: 'GIA_ANNULLATO' };
      }
      logger.error('[annullaERimborsa] rimborso fallito', { orderId: order.id, err });
      // 30/10/2026 (collaudo) — Il rimborso non è partito e l'ordine resta vivo: la consegna del
      // carrello torna com'era. Senza, il pane restava a 1 € di consegna e il fattorino a 0.
      if (giro) await giro.rimetti();
      // R06-011 — E l'ordine torna allo stato di prima del turno (il carrello prima: `rimetti` confronta la
      // riga com'era letta dal giro, cioè già CANCELED). Mai se i soldi sono usciti.
      if (turnoSuQuestoOrdine && !rimborsoUscito) await riportaInVitaDopoIlRimborsoCaduto(admin, order, statoLetto);
      return { ok: false, motivo: 'RIMBORSO_FALLITO', dettaglio: err instanceof Error ? err.message : undefined };
    }
  }

  /**
   * 27/8/2026 (R131) — IL TURNO SI PRENDE CON LA SCRITTURA, NON PRIMA.
   *
   * L'UPDATE non aveva nessuna condizione sullo stato di partenza: la guardia
   * viveva solo nel `if` JavaScript dei chiamanti, e fra la lettura e la
   * scrittura non c'era niente. Due annulli sovrapposti — il giro degli ordini
   * fermi contro il pulsante del cliente, o un ritentativo di rete — passavano
   * tutti e due, e subito dopo `restore_stock_for_order` (una somma senza
   * guardia) e `wallet_credit` giravano due volte: su un ordine in contanti
   * pagato con 50 € di credito sono 50 € regalati, più pezzi di magazzino che
   * non esistono e che il negozio venderà.
   *
   * `.neq('delivery_status','CANCELED')` invece di un elenco di stati: chi
   * annulla resta chi annullava prima (il cliente solo da NEW, l'amministrazione
   * da qualunque stato non annullato) — quello che cambia è che a passare è
   * uno solo. Il secondo trova zero righe e se ne va senza toccare i soldi.
   */
  let turno = admin
    .from('orders')
    .update({
      delivery_status: 'CANCELED',
      canceled_at: new Date().toISOString(),
      ...(order.payment_status === 'PENDING' ? { payment_status: 'FAILED' } : {}),
    })
    .eq('id', order.id)
    .neq('delivery_status', 'CANCELED')
    // 5/11/2026 — Il turno si prende sullo stato che il chiamante ha
    // controllato, non su «qualunque stato non annullato»: fra il controllo
    // della rotta e questa scrittura l'ordine puo' essere partito o consegnato.
    // Se e' cambiato, zero righe e nessun soldo toccato.
    .eq('delivery_status', order.delivery_status ?? '');
  // 28/11/2026 (onda 3, R18-013) — «CONTANTI NON INCASSATI» STA NELLA SCRITTURA, NON SOLO NELLA LETTURA.
  // Il controllo qui sopra (`contantiIncassati`) guarda l'ordine letto dalla rotta. La conferma del
  // fattorino (lib/cassa/registra-incasso.ts, `scriviIncasso`) scrive cash_confirmed_at e PAID lasciando
  // lo stato OUT_FOR_DELIVERY: se l'amministratore annullava nello stesso istante, la condizione sullo
  // stato passava lo stesso, e l'ordine restava annullato con i contanti in tasca al fattorino (fuori
  // dalla rimessa della sera), la merce di nuovo a scaffale e il credito restituito. Adesso vince una
  // sola delle due: se l'incasso è arrivato prima, zero righe e CONTANTI_INCASSATI (perchéIlTurnoÈPerso).
  // Serve solo dagli stati in cui il contante si può registrare (OUT_FOR_DELIVERY, DELIVERED): da
  // tutti gli altri l'incasso non passa finché lo stato resta quello letto.
  if (order.payment_method === 'cod' && (STATI_IN_CUI_SI_INCASSA as readonly string[]).includes(order.delivery_status ?? '')) {
    turno = turno.is('cash_confirmed_at', null);
  }
  const { data: preso, error: updErr } = await turno.select('id');
  if (updErr) return { ok: false, motivo: 'ANNULLAMENTO_FALLITO', dettaglio: updErr.message };
  if (!preso || preso.length === 0) return perchéIlTurnoÈPerso(admin, order);

  // 5/11/2026 — La merce che non torna a scaffale non deve passare in silenzio:
  // l'ordine e' gia' annullato, un secondo annullo non ci riprova.
  if (merceUscita) {
    logger.info('[annullaERimborsa] merce gia uscita dal negozio: non torna a scaffale', { orderId: order.id });
  } else {
    const merceNonTornata = await rimettiLaMerceDellAnnullo(admin, order.id);
    if (merceNonTornata !== null) {
      logger.error('[annullaERimborsa] merce non rimessa a scaffale dopo l annullo', {
        orderId: order.id, err: merceNonTornata,
      });
      try {
        await notifyAdmins(
          'Merce non rimessa a scaffale dopo un annullo',
          `L'ordine #${order.id.slice(0, 6).toUpperCase()} è annullato, ma i suoi prodotti non sono tornati in magazzino: ` +
            'le quantità in vendita sono più basse del vero. Vanno sistemate a mano dal pannello prodotti del negozio.',
          '/admin/orders',
        );
      } catch (e) {
        logger.error('[annullaERimborsa] avviso agli amministratori non partito', { orderId: order.id, err: e });
      }
    }
  }

  // 30/10/2026 — Coi contanti la consegna dei negozi rimasti si rifà: cambia quanto si paga alla porta.
  const giro = await ricalcolaLaConsegnaDelGiro(admin, order.id);

  const creditoNonTornato = await restituisciCredito();
  await restituisciCoupon();

  // 27/10/2026 — Sulla carta avvisa `refundOrder` («Rimborso emesso»). Qui,
  // contanti o pagamento mai completato, non avvisava nessuno per email.
  // 30/10/2026 — Se la consegna del carrello si è rifatta, la stessa email dice il conto nuovo degli
  // ordini rimasti («alla porta paghi 15 € invece di 13»), e lo dice anche la campanella.
  const come: ComeHaPagato = order.payment_method === 'cod' ? 'contanti' : 'da-pagare';
  await avvisaIlClienteDellAnnullo(
    admin,
    conIlCreditoTornato(creditoNonTornato),
    opts.reason,
    giro?.avviso ? { avviso: giro.avviso, come } : null,
    // 5/11/2026 — chi annulla da solo non legge «Motivo: annullato dal cliente».
    { annullatoDalCliente: opts.metadata?.source === 'buyer_cancel' },
  );
  if (giro?.avviso) await avvisaLaCampanellaDelCarrello(admin, order.user_id, giro.avviso, come);

  return { ok: true, refundId: null, ...(creditoNonTornato > 0 ? { creditoNonTornatoCents: creditoNonTornato } : {}) };
}

/**
 * R04-012 — LA MERCE DELL'ORDINE ANNULLATO TORNA A SCAFFALE: un passo solo per l'annullo (`annullaERimborsa`)
 * e per il giro degli ordini scaduti (app/api/cron/expire-stale-orders), che prima ne avevano una copia
 * ciascuno. Non lancia mai: risponde null se la merce è tornata, il motivo se no. Come dirlo lo decide chi
 * chiama (l'annullo avvisa subito gli amministratori, il giro lo mette nel suo avviso unico per ordine).
 */
export async function rimettiLaMerceDellAnnullo(admin: SupabaseClient, orderId: string): Promise<string | null> {
  try {
    const { error } = await admin.rpc('restore_stock_for_order', { p_order_id: orderId });
    return error ? error.message : null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/**
 * 27/10/2026 — L'ORDINE ANNULLATO SI DICE PER EMAIL ANCHE A CHI PAGA ALLA CONSEGNA.
 *
 * Sulla carta il cliente riceve «Rimborso emesso» da `refundOrder`. Sul
 * contrassegno non c'era niente da rimborsare, quindi niente email: restava la
 * campanella del sito e una push, che arriva solo a chi l'ha accesa. Chi aveva
 * ordinato il pane per la sera restava a casa ad aspettare il fattorino.
 *
 * E' un avviso sul SUO ordine: parte come transazionale, anche senza consenso
 * commerciale. Non lancia mai, perche' l'annullo e' gia' scritto e una posta
 * giu' non deve far credere al chiamante che sia fallito. Ma non tace: se la
 * email non parte, lo scrive nel registro degli errori col motivo.
 * La usano `annullaERimborsa` e il giro degli ordini scaduti.
 */
type OrdineDellEmail = { id: string; user_id: string | null; seller_id?: string | null; wallet_applied_cents?: number | null };
type CarrelloDellEmail = { avviso: AvvisoDelCarrello; come: ComeHaPagato } | null;

/**
 * 20/11/2026 (R05-005) — L'EMAIL DELL'ANNULLO NON FA ASPETTARE LA RICHIESTA, E SE NON PARTE RESTA DA
 * RIPROVARE. Prima la richiesta (il cliente che annulla, il negozio che rifiuta, il giro degli scaduti)
 * aspettava l'invio: fino a due tentativi da dieci secondi. Ora, dentro una richiesta, l'email parte
 * con `after()` di Next, dopo la risposta (la piattaforma tiene viva l'esecuzione finché non ha
 * finito); fuori da una richiesta (script, prove) si aspetta come prima. Un invio fallito non resta
 * solo nel registro: gli amministratori lo ricevono nella campanella, una volta per ordine, per
 * riprovarlo (avvisare il cliente). Prova: tests/unit/riparazione-r05-email-annullo-dopo-la-risposta.test.ts.
 */
export async function avvisaIlClienteDellAnnullo(
  admin: SupabaseClient,
  ordine: OrdineDellEmail,
  motivo: string | null | undefined,
  carrello?: CarrelloDellEmail,
  opzioni?: { annullatoDalCliente?: boolean },
): Promise<void> {
  const lavoro = async () => {
    // Solo l'invio caduto: un indirizzo che non si legge resta nel registro, come prima.
    if ((await spedisciLEmailDellAnnullo(admin, ordine, motivo, carrello, opzioni)) !== 'invio-fallito') return;
    await notifyAdmins(
      'Email di annullo non partita',
      `L'ordine #${ordine.id.slice(0, 6).toUpperCase()} è annullato, ma l'email che lo dice al cliente non è partita ` +
        '(il motivo è nel registro). Avvisa tu il cliente che l\'ordine è annullato e cosa gli torna.',
      '/admin/orders',
      { unaVoltaPer: `email-annullo-${ordine.id}` },
    ).catch((err) => logger.error('[annullo] avviso agli amministratori non partito', { orderId: ordine.id, err }));
  };
  if (!dopoLaRisposta(lavoro)) await lavoro();
}

/**
 * Il lavoro parte con `after()` di Next, dopo la risposta. Fuori da una richiesta `after()` lancia:
 * torna false, e chi chiama aspetta l'invio, come prima.
 *
 * 28/11/2026 (onda 2, R06-012) — IN FILA, NON TUTTE INSIEME. Next fa partire insieme tutti i lavori
 * registrati con `after()`, senza tetto. Il giro degli ordini scaduti ne registra fino a tre per
 * ordine (cliente, rimborso, negozio) su cento ordini: trecento email nello stesso istante, e il
 * limite d'invio della posta ne respingeva molte (con un avviso agli amministratori per ognuna). Le
 * altre email dopo la risposta (lib/api/dopo-la-risposta.ts, R05-003) stavano già in fila: queste no.
 * Ora passano dalla stessa fila (`nellaFila`): ogni lavoro parte quando il precedente ha finito.
 */
function dopoLaRisposta(lavoro: () => Promise<void>): boolean {
  try {
    after(() => nellaFila(lavoro));
    return true;
  } catch {
    return false;
  }
}

/**
 * 21/11/2026 (R02-001) — «RIMBORSO EMESSO» DOPO LA RISPOSTA, E SE NON PARTE LO SA UNA PERSONA.
 *
 * Con la carta l'email dell'annullo è «Rimborso emesso». La mandava `refundOrder` (lib/stripe/payout.ts)
 * dentro la richiesta: il negozio che rifiuta, il cliente che annulla e il giro degli scaduti (cento
 * ordini a giro) aspettavano l'invio, fino a circa venti secondi per ordine, e un invio caduto restava
 * solo nel registro. Ora chi annulla chiede il rimborso con `notifyBuyer: false` e l'email (lo stesso
 * modello, sulla carta, con l'importo che `refundOrder` dice tornato) parte dopo la risposta con
 * `after()` di Next; fuori da una richiesta si aspetta come prima. Se l'invio cade, o l'indirizzo del
 * cliente non si legge per un guasto, gli amministratori lo ricevono nella campanella, una volta per
 * ordine. Solo l'email: i soldi restano tutti in `refundOrder`. I contanti non passano di qui.
 */
export async function avvisaIlClienteDelRimborso(
  admin: SupabaseClient,
  ordine: { id: string; user_id: string | null },
  importoCents: number | null | undefined,
  motivo: string | null | undefined,
  /**
   * 28/11/2026 (onda 2, R06-013) — Il credito MyCity speso sull'ordine e tornato DAVVERO sul saldo
   * (dopo lo storno riuscito): «Rimborso emesso» lo dice insieme alla carta. Senza, con la carta e il
   * credito insieme e il carrello scaduto tutto, nessuna email diceva che il credito era tornato.
   */
  creditoTornatoCents = 0,
): Promise<void> {
  const importo = Number(importoCents ?? 0);
  if (!Number.isFinite(importo) || importo <= 0) return;
  const credito = Number.isFinite(Number(creditoTornatoCents)) ? Math.max(0, Number(creditoTornatoCents)) : 0;
  const lavoro = async () => {
    const esito = await spedisciLEmailDelRimborso(admin, ordine, importo, motivo, credito);
    if (esito !== 'invio-fallito' && esito !== 'indirizzo-non-letto') return;
    await notifyAdmins(
      'Email del rimborso non partita',
      `L'ordine #${ordine.id.slice(0, 6).toUpperCase()} è annullato e il rimborso di ${formatPriceFromCents(importo)} sulla carta è partito, ` +
        `ma l'email «Rimborso emesso» al cliente non è partita (${esito === 'indirizzo-non-letto' ? "l'indirizzo del cliente non si è potuto leggere" : 'il motivo è nel registro'}). ` +
        'Avvisa tu il cliente che il rimborso arriva sulla carta.',
      '/admin/orders',
      { unaVoltaPer: `email-rimborso-${ordine.id}` },
    ).catch((err) => logger.error('[annullo] avviso agli amministratori non partito', { orderId: ordine.id, err }));
  };
  if (!dopoLaRisposta(lavoro)) await lavoro();
}

async function spedisciLEmailDelRimborso(
  admin: SupabaseClient,
  ordine: { id: string; user_id: string | null },
  importoCents: number,
  motivo: string | null | undefined,
  creditoTornatoCents = 0,
): Promise<'partita' | 'senza-indirizzo' | 'indirizzo-non-letto' | 'invio-fallito'> {
  if (!ordine.user_id) return 'senza-indirizzo';
  let email: string | null | undefined;
  try {
    const { data, error } = await admin.auth.admin.getUserById(ordine.user_id);
    if (error) throw new Error(error.message);
    email = data?.user?.email;
  } catch (e) {
    logger.error('[annullo] email del rimborso non spedita: indirizzo non letto', {
      orderId: ordine.id, message: e instanceof Error ? e.message : String(e),
    });
    return 'indirizzo-non-letto';
  }
  if (!email) {
    logger.warn('[annullo] email del rimborso non spedita: il cliente non ha un indirizzo', { orderId: ordine.id });
    return 'senza-indirizzo';
  }
  try {
    const t = refundIssuedTemplate({
      orderId: ordine.id,
      amount: importoCents / 100,
      reason: motivo ?? null,
      modo: 'carta',
      ...(creditoTornatoCents > 0 ? { creditoEuro: creditoTornatoCents / 100 } : {}),
    });
    const res = await sendEmail({ to: email, subject: t.subject, html: t.html, text: t.text });
    if (!res.ok) {
      logger.error('[annullo] email del rimborso NON partita', { orderId: ordine.id });
      return 'invio-fallito';
    }
    return 'partita';
  } catch (e) {
    logger.error('[annullo] email del rimborso NON partita', {
      orderId: ordine.id, error: e instanceof Error ? e.message : String(e),
    });
    return 'invio-fallito';
  }
}

async function spedisciLEmailDellAnnullo(
  admin: SupabaseClient,
  ordine: OrdineDellEmail,
  motivo: string | null | undefined,
  carrello?: CarrelloDellEmail,
  opzioni?: { annullatoDalCliente?: boolean },
): Promise<'partita' | 'senza-indirizzo' | 'invio-fallito'> {
  if (!ordine.user_id) return 'senza-indirizzo';
  let email: string | null | undefined;
  try {
    const { data, error } = await admin.auth.admin.getUserById(ordine.user_id);
    email = data?.user?.email;
    if (error || !email) {
      logger.error('[annullo] email di annullo non spedita: indirizzo non letto', {
        orderId: ordine.id, message: error?.message ?? 'nessun indirizzo',
      });
      return 'senza-indirizzo';
    }
  } catch (e) {
    logger.error('[annullo] email di annullo non spedita: indirizzo non letto', {
      orderId: ordine.id, message: e instanceof Error ? e.message : String(e),
    });
    return 'senza-indirizzo';
  }
  try {
    // 5/11/2026 — Il nome del negozio: in un carrello con più negozi dice quale ordine se ne va.
    // Se la lettura non riesce l'email parte lo stesso, senza nome.
    let storeName: string | null = null;
    if (ordine.seller_id) {
      try {
        const { data: negozio } = await admin.from('profiles').select('store_name').eq('id', ordine.seller_id).maybeSingle();
        storeName = (negozio as { store_name?: string | null } | null)?.store_name ?? null;
      } catch {
        storeName = null;
      }
    }
    // 30/10/2026 — Il carrello rifatto: le righe con le cifre nuove.
    // 5/11/2026 — Dentro il riquadro, prima del pulsante (non piu' sotto il piè
    // di pagina), e con la frase sui soldi giusta per come si era pagato.
    const t = ordineAnnullatoTemplate({
      orderId: ordine.id,
      motivo,
      creditoRestituitoEuro: Number(ordine.wallet_applied_cents ?? 0) / 100,
      come: carrello?.come,
      carrello: carrello
        ? {
            html: htmlDelCarrello(carrello.avviso, carrello.come),
            text: righeDelCarrello(carrello.avviso, carrello.come).join('\n'),
          }
        : null,
      annullatoDalCliente: opzioni?.annullatoDalCliente,
      storeName,
    });
    const html = t.html;
    const text = t.text;
    const res = await sendEmail({
      to: email,
      subject: t.subject,
      html,
      text,
      tipo: 'transazionale',
      tags: [{ name: 'template', value: 'order_canceled' }],
    });
    if (!res.ok) {
      logger.error('[annullo] email di annullo NON partita', {
        orderId: ordine.id,
        motivo: 'reason' in res ? res.reason : 'error' in res ? String(res.error) : 'invio fallito',
      });
      return 'invio-fallito';
    }
    return 'partita';
  } catch (e) {
    logger.error('[annullo] email di annullo NON partita', {
      orderId: ordine.id, error: e instanceof Error ? e.message : String(e),
    });
    return 'invio-fallito';
  }
}

/**
 * R31-023 — ANCHE IL NEGOZIO RICEVE L'EMAIL DELL'ANNULLO.
 *
 * Il negozio sapeva dell'ordine nuovo per email, e dell'annullo solo dalla campanella. Si chiama
 * DOPO l'annullo riuscito, con la stessa frase della campanella. Non lancia mai: l'annullo è già
 * scritto, e una posta giù non deve farlo sembrare fallito. Ma non tace: se l'email non parte, lo
 * scrive nel registro degli errori.
 *
 * 21/11/2026 (R04-005) — Come l'email al cliente: dentro una richiesta parte dopo la risposta (il
 * cliente che annulla, il fattorino, il giro degli scaduti con i suoi cento ordini non aspettano più
 * fino a venti secondi per ordine), e un invio caduto non resta solo nel registro: gli amministratori
 * lo ricevono nella campanella, una volta per ordine, per avvisare il negozio.
 */
export async function avvisaIlNegozioDellAnnullo(
  admin: SupabaseClient,
  ordine: { id: string; seller_id?: string | null },
  frase: string,
): Promise<void> {
  const lavoro = async () => {
    // Solo l'invio caduto: un indirizzo che non si legge resta nel registro, come per il cliente.
    if ((await spedisciLEmailAlNegozio(admin, ordine, frase)) !== 'invio-fallito') return;
    await notifyAdmins(
      'Email di annullo al negozio non partita',
      `L'ordine #${ordine.id.slice(0, 6).toUpperCase()} è annullato, ma l'email che lo dice al negozio non è partita ` +
        "(il motivo è nel registro). Il negozio ha l'avviso nella campanella: se sta già preparando l'ordine, avvisalo tu.",
      '/admin/orders',
      { unaVoltaPer: `email-annullo-negozio-${ordine.id}` },
    ).catch((err) => logger.error('[annullo] avviso agli amministratori non partito', { orderId: ordine.id, err }));
  };
  if (!dopoLaRisposta(lavoro)) await lavoro();
}

async function spedisciLEmailAlNegozio(
  admin: SupabaseClient,
  ordine: { id: string; seller_id?: string | null },
  frase: string,
): Promise<'partita' | 'senza-indirizzo' | 'invio-fallito'> {
  try {
    if (!ordine.seller_id) return 'senza-indirizzo';
    const { data, error } = await admin.auth.admin.getUserById(ordine.seller_id);
    const email = data?.user?.email;
    if (error || !email) {
      logger.error('[annullo] email di annullo al negozio non spedita: indirizzo non letto', {
        orderId: ordine.id, message: error?.message ?? 'nessun indirizzo',
      });
      return 'senza-indirizzo';
    }
    const t = ordineAnnullatoAlNegozioTemplate({ orderId: ordine.id, frase });
    const res = await sendEmail({
      to: email,
      subject: t.subject,
      html: t.html,
      text: t.text,
      tipo: 'transazionale',
      tags: [{ name: 'template', value: 'order_canceled_seller' }],
    });
    if (!res.ok) {
      logger.error('[annullo] email di annullo al negozio NON partita', {
        orderId: ordine.id,
        motivo: 'reason' in res ? res.reason : 'error' in res ? String(res.error) : 'invio fallito',
      });
      return 'invio-fallito';
    }
    return 'partita';
  } catch (e) {
    logger.error('[annullo] email di annullo al negozio NON partita', {
      orderId: ordine.id, error: e instanceof Error ? e.message : String(e),
    });
    return 'invio-fallito';
  }
}

/**
 * 30/10/2026 — LA CAMPANELLA DICE IL CONTO NUOVO DEL CARRELLO.
 *
 * Le rotte che annullano scrivono già la loro campanella («ordine annullato», «rimborso emesso»);
 * questa ne aggiunge una sola quando la consegna degli altri ordini dello stesso carrello si è
 * rifatta, con le cifre. Non lancia mai: l'annullo è già scritto. Ma non tace: se non parte, lo
 * scrive nel registro degli errori.
 */
export async function avvisaLaCampanellaDelCarrello(
  admin: SupabaseClient,
  userId: string | null | undefined,
  avviso: AvvisoDelCarrello | null | undefined,
  come: ComeHaPagato,
): Promise<void> {
  if (!avviso || !userId) return;
  try {
    const { error } = await admin.from('notifications').insert({
      category: 'order',
      user_id: userId,
      title: 'Il conto del tuo carrello è cambiato',
      body: righeDelCarrello(avviso, come).join(' '),
      link: '/orders',
    });
    if (error) logger.error('[annullo] campanella del carrello NON scritta', { orderId: avviso.ordineId, message: error.message });
  } catch (e) {
    logger.error('[annullo] campanella del carrello NON scritta', {
      orderId: avviso.ordineId, error: e instanceof Error ? e.message : String(e),
    });
  }
}

/**
 * 30/10/2026 00:35 — L'ORDINE CHE SE NE VA PRIMA DELLA CONSEGNA RIFÀ LA CONSEGNA DEGLI ALTRI
 * (registro dei fatti, consegna.negozio-che-rifiuta). Il conto sta in `consegnaDopoLAnnullo`
 * (lib/ordini/prezzi.ts); qui si leggono gli ordini dello stesso carrello e si riscrivono.
 *
 * Una funzione sola per tutte le strade che annullano prima della consegna: `annullaERimborsa`
 * (rifiuto del negozio, annullo del cliente e dell'amministrazione) e il giro degli ordini scaduti.
 * Va chiamata PRIMA del rimborso: con la carta l'ordine annullato cede agli ordini rimasti la
 * differenza della consegna, e il rimborso (`refundOrder`, che rilegge l'ordine) rende il totale
 * nuovo. Pane 15 + frutta 12, il forno rifiuta: frutta 3 € di consegna e 3 € al fattorino, totale
 * 15 €; il forno rende 16 € invece di 18.
 *
 * Il carrello con la carta è la sessione di pagamento (`stripe_session_id`); quello in contanti è
 * il tentativo di cassa (`cod_checkout_attempts.order_ids`, gli id nell'ordine del carrello). Un
 * reso DOPO la consegna non passa di qui: la consegna è fatta e resta com'è. Per questo, se un
 * ordine del carrello è già consegnato, non si tocca niente.
 *
 * Non lancia mai: se non riesce a leggere il carrello, l'annullo va avanti com'era (rimborso pieno)
 * e resta l'errore nel registro. Ritorna il totale nuovo dell'ordine annullato, o null.
 *
 * 30/10/2026 (collaudo) — Tre regole, perché i soldi tornino giusti anche con due annulli insieme:
 * ① prima del conto l'ordine che se ne va mette il SEGNO (fattorino a 0): chi legge dopo vede un
 * conto fuori regola e non sposta niente su di lui; ② ogni riga si scrive solo se è ancora come la si
 * è letta, contando le righe toccate: se un altro è arrivato prima, quello già scritto torna indietro
 * e si rilegge; ③ si rende il totale scritto adesso, mai quello che il chiamante aveva in mano (il
 * giro degli scaduti rendeva 13 € invece di 15). Se poi il rimborso non parte, `rimetti` riporta il
 * carrello com'era: l'ordine resta vivo con la sua consegna e il suo fattorino.
 *
 * 20/11/2026 (R05-006) — I SOLDI FRA GLI ORDINI DEL CARRELLO PASSANO IN UNA TRANSAZIONE.
 * Qui c'era il «limite dichiarato»: le scritture erano una per riga, e se una cadeva una
 * compensazione scritta a mano riscriveva quelle già fatte. Se cadeva anche lei (il database giù) o
 * il processo si fermava fra due scritture, il carrello restava a metà: il forno a 1 € di consegna,
 * la frutta ancora a 1 €, 2 € spariti, e la carta rendeva 18 € su un ordine che ne diceva 16.
 * Ora il conto si fa sul carrello letto e TUTTE le scritture (il segno e il conto dell'ordine che se
 * ne va, gli ordini rimasti) passano dalla funzione del database `sposta_la_consegna_nel_carrello`
 * (migrations/620): una transazione sola, che blocca le righe e scrive solo se ognuna — anche quelle
 * che il conto ha letto senza cambiarle — è ancora com'era. Se no, niente scritto e si rilegge
 * (regole ① e ② qui sopra, dentro il database). Anche `rimetti` è una chiamata sola. Le cifre sono
 * quelle di prima: cambia solo che non c'è più un «a metà». Finché la 620 non è applicata
 * (PGRST202) restano le scritture una per riga (`rifaiIlGiroRigaPerRiga`).
 * Prova: tests/unit/riparazione-r05-soldi-in-transazione.test.ts.
 */
const COLONNE_GIRO =
  'id, user_id, delivery_status, total_price, gross_total_cents, wallet_applied_cents, shipping_cost, ' +
  'delivery_fee_cents, rider_fee_cents, discount_amount, delivery_slot, pickup_in_store, stripe_session_id, created_at, ' +
  'refunded_amount_cents, cash_confirmed_at';

type RigaDelGiro = {
  id: string;
  user_id: string;
  delivery_status: string | null;
  total_price: number | string | null;
  gross_total_cents: number | null;
  wallet_applied_cents: number | null;
  shipping_cost: number | string | null;
  delivery_fee_cents: number | null;
  rider_fee_cents: number | null;
  discount_amount: number | string | null;
  delivery_slot: string | null;
  pickup_in_store: boolean | null;
  stripe_session_id: string | null;
  created_at: string | null;
  refunded_amount_cents: number | null;
  cash_confirmed_at?: string | null;
};

/** Le stesse colonne senza quelle della 124: prima della migrazione `lordoDi` rifà il lordo da totale e credito. */
const COLONNE_GIRO_PRIMA_DELLA_124 = senzaColonne(COLONNE_GIRO, CAMPI_124);
type Risposta = { data: unknown; error: unknown };
/** Ogni lettura del giro passa di qui: con la 124 legge il lordo scritto, senza fa lo stesso conto. */
const leggiIlGiro = (dove: string, q: (colonne: string) => PromiseLike<Risposta>) =>
  conRipiegoSchema<Risposta>(`annulla.${dove}`, () => q(COLONNE_GIRO), () => q(COLONNE_GIRO_PRIMA_DELLA_124));

const centesimi = (euro: number | string | null | undefined) => Math.round(Number(euro ?? 0) * 100);
const lordoDi = (r: RigaDelGiro) =>
  r.gross_total_cents != null ? Number(r.gross_total_cents) : centesimi(r.total_price) + Number(r.wallet_applied_cents ?? 0);

async function ordiniDelCarrello(admin: SupabaseClient, o: RigaDelGiro): Promise<RigaDelGiro[] | null> {
  const sessione = o.stripe_session_id?.trim();
  if (sessione) {
    const { data, error } = await leggiIlGiro('carrello-carta', (c) => admin.from('orders').select(c).eq('stripe_session_id', sessione));
    if (error || !Array.isArray(data)) return null;
    return (data as unknown as RigaDelGiro[]).sort(
      (x, y) => String(x.created_at ?? '').localeCompare(String(y.created_at ?? '')) || x.id.localeCompare(y.id),
    );
  }
  const { data: tentativi, error: errT } = await admin
    .from('cod_checkout_attempts')
    .select('order_ids')
    .eq('user_id', o.user_id)
    .contains('order_ids', JSON.stringify([{ id: o.id }]))
    .limit(1);
  if (errT || !Array.isArray(tentativi) || tentativi.length === 0) {
    // 28/11/2026 (R06-009, onda 2) — Senza la riga, la chiave del carrello scritta con l'ordine
    // (migrazione 999p): la regola del negozio che rifiuta scatta lo stesso.
    const dallaChiave = await carrelloDallaChiave(admin, o);
    if (dallaChiave !== undefined) return dallaChiave;
    // 21/11/2026 (R04-007) — Senza la riga (e senza la chiave) non si sposta niente, ma non in silenzio.
    await segnalaIlCarrelloSenzaRiga(admin, o, !!errT);
    return null;
  }
  const elenco = (tentativi[0] as { order_ids: unknown }).order_ids;
  const ids = Array.isArray(elenco)
    ? elenco.map((x) => (x && typeof x === 'object' ? String((x as { id?: unknown }).id ?? '') : String(x))).filter(Boolean)
    : [];
  if (ids.length < 2) return null;
  const { data, error } = await leggiIlGiro('carrello-contanti', (c) => admin.from('orders').select(c).in('id', ids));
  if (error || !Array.isArray(data)) return null;
  const righe = data as unknown as RigaDelGiro[];
  return ids.map((id) => righe.find((r) => r.id === id)).filter((r): r is RigaDelGiro => !!r);
}

/**
 * 28/11/2026 (R06-009, onda 2) — IL CARRELLO IN CONTANTI DALLA CHIAVE SCRITTA SULL'ORDINE.
 *
 * Il carrello in contanti si ritrovava solo dalla riga del tentativo di cassa, che la rotta della
 * cassa scrive dopo gli ordini, a parte. Ora ogni ordine porta la chiave del suo carrello
 * (`orders.cod_cart_key`, scritta nella stessa insert: lib/ordini/chiave-del-carrello.ts). Gli ordini
 * con la stessa chiave e lo stesso cliente sono lo stesso carrello, con certezza: non è un indovinare
 * dai minuti (la regola della regista resta: due carrelli diversi non si uniscono mai).
 *
 * undefined: l'ordine non ha la chiave (nato prima della migrazione, o colonna che non c'è ancora),
 * e chi chiama fa come prima. null: carrello di un ordine solo, o lettura caduta (la consegna resta
 * com'è, rimborso pieno, e resta l'errore nel registro).
 */
async function carrelloDallaChiave(admin: SupabaseClient, o: RigaDelGiro): Promise<RigaDelGiro[] | null | undefined> {
  const chiave = await chiaveDelCarrelloInContanti(admin, o.id, 'ricalcolaLaConsegnaDelGiro');
  if (!chiave) return undefined;
  const { data, error } = await leggiIlGiro('carrello-contanti-chiave', (c) =>
    admin.from('orders').select(c).eq('user_id', o.user_id).eq('cod_cart_key', chiave));
  if (error || !Array.isArray(data)) {
    logger.error('[ricalcolaLaConsegnaDelGiro] carrello in contanti non letto dalla chiave: consegna NON rifatta', { orderId: o.id });
    return null;
  }
  const righe = data as unknown as RigaDelGiro[];
  if (righe.length < 2 || !righe.some((r) => r.id === o.id)) return null;
  return righe.sort((x, y) => String(x.created_at ?? '').localeCompare(String(y.created_at ?? '')) || x.id.localeCompare(y.id));
}

/**
 * 21/11/2026 (R04-007) — IL CARRELLO IN CONTANTI SENZA LA SUA RIGA NON PASSA PIU' IN SILENZIO.
 *
 * Il carrello in contanti si ritrova solo dalla riga del tentativo di cassa: sugli ordini non c'è una
 * chiave del carrello. Se la riga manca (la rotta della cassa non l'ha potuta scrivere) o non si legge,
 * la regola del negozio che rifiuta non scatta, e prima non lo sapeva nessuno.
 *
 * Gli ordini di due carrelli diversi non si uniscono MAI perché sono nati vicini (regola della regista,
 * dopo il collaudo del giro 3: così consegna e compenso del fattorino finivano sull'ordine di un altro
 * carrello). Qui non si sposta niente: si guarda soltanto se lo stesso cliente ha altri ordini in
 * contanti ancora vivi, nati entro due minuti da questo e senza una riga di carrello (chi sta nella riga
 * di un altro carrello è di quel carrello, con certezza). Se ce ne sono, gli amministratori lo sanno,
 * una volta per ordine, con i codici, le cifre di adesso e quelle che la regola darebbe se fossero
 * davvero lo stesso carrello: lo decide e lo sistema una persona.
 */
const VICINI_ENTRO_MS = 2 * 60_000;
const euro = (cents: number) => `${(cents / 100).toFixed(2).replace('.', ',')} €`;
const codiceDi = (id: string) => `#${id.slice(0, 6).toUpperCase()}`;

async function segnalaIlCarrelloSenzaRiga(admin: SupabaseClient, o: RigaDelGiro, rigaNonLetta: boolean): Promise<void> {
  try {
    const nato = Date.parse(String(o.created_at ?? ''));
    if (!Number.isFinite(nato)) return;
    const { data, error } = await leggiIlGiro('carrello-senza-riga', (c) =>
      admin
        .from('orders')
        .select(c)
        .eq('user_id', o.user_id)
        .neq('id', o.id)
        .lt('created_at', new Date(nato + VICINI_ENTRO_MS).toISOString())
        .order('created_at', { ascending: false })
        .limit(20));
    if (error || !Array.isArray(data)) {
      logger.error('[ricalcolaLaConsegnaDelGiro] carrello in contanti senza riga: altri ordini del cliente non letti', { orderId: o.id });
      return;
    }
    const vicini = (data as unknown as RigaDelGiro[]).filter((r) =>
      !r.stripe_session_id?.trim() && !r.pickup_in_store && r.delivery_status !== 'CANCELED' && r.delivery_status !== 'DELIVERED'
      && Math.abs(Date.parse(String(r.created_at ?? '')) - nato) <= VICINI_ENTRO_MS);
    const senzaRiga: RigaDelGiro[] = [];
    for (const r of vicini) {
      const { data: suaRiga, error: errR } = await admin
        .from('cod_checkout_attempts')
        .select('order_ids')
        .eq('user_id', o.user_id)
        .contains('order_ids', JSON.stringify([{ id: r.id }]))
        .limit(1);
      if (!errR && Array.isArray(suaRiga) && suaRiga.length > 0) continue;
      senzaRiga.push(r);
    }
    if (senzaRiga.length === 0) return;
    const gruppo = [o, ...senzaRiga].sort(
      (x, y) => String(x.created_at ?? '').localeCompare(String(y.created_at ?? '')) || x.id.localeCompare(y.id),
    );
    const conto = contoDelCarrello(o, gruppo, o.id);
    const adesso = senzaRiga
      .map((r) => `${codiceDi(r.id)} (${r.delivery_status}: consegna ${euro(Number(r.delivery_fee_cents ?? 0))}, fattorino ${euro(Number(r.rider_fee_cents ?? 0))}, totale ${euro(centesimi(r.total_price))})`)
      .join(', ');
    const seLoStesso = conto
      ? ` Se sono davvero lo stesso carrello, la regola darebbe: ${conto.rimasti
        .map((riga) => {
          const r = senzaRiga.find((x) => x.id === riga.id);
          return `${codiceDi(riga.id)} consegna ${euro(riga.deliveryFeeCents)} e fattorino ${euro(riga.riderFeeCents)}${r ? `, totale ${euro(Math.max(0, centesimi(r.total_price) + riga.deltaCents))}` : ''}`;
        })
        .join('; ')}.`
      : ' Le loro cifre non tornano con un carrello solo: probabilmente sono carrelli diversi, ma guardalo tu.';
    await notifyAdmins(
      'Annullo in contanti: carrello da controllare a mano',
      `L'ordine ${codiceDi(o.id)} è annullato, ma ${rigaNonLetta ? 'la riga del suo carrello non si è potuta leggere' : 'la riga del suo carrello non c’è'}: ` +
        'la consegna degli altri ordini dello stesso carrello NON è stata rifatta, e il sito non li unisce da solo. ' +
        `Lo stesso cliente ha altri ordini in contanti nati entro due minuti e senza una riga di carrello: ${adesso}.${seLoStesso} ` +
        'Se sono lo stesso carrello, sistema tu consegna, fattorino e totale e avvisa il cliente del conto nuovo; se no, non serve fare niente.',
      '/admin/orders',
      { unaVoltaPer: `carrello-senza-riga-${o.id}` },
    );
  } catch (err) {
    logger.error('[ricalcolaLaConsegnaDelGiro] carrello in contanti senza riga: avviso agli amministratori non partito', { orderId: o.id, err });
  }
}

/** Quello che `ricalcolaLaConsegnaDelGiro` consegna a chi annulla. */
export type GiroDelCarrello = {
  /** Il totale dell'ordine che se ne va, come sta scritto adesso: è quanto si rende sulla carta. */
  totaleCents: number;
  differenzaCents: number;
  /**
   * Rimette la consegna del carrello com'era. Va chiamata quando il rimborso non parte e l'ordine
   * resta vivo: senza, resterebbe con 1 € di consegna e il fattorino a 0. Torna false se il carrello
   * è cambiato nel frattempo (un rimborso già scritto, un altro annullo): allora lo dice agli
   * amministratori e non tocca niente.
   */
  rimetti: () => Promise<boolean>;
  /**
   * 30/10/2026 — Le cifre per il cliente e per chi chiude a mano: quanto torna dell'ordine che se ne
   * va e il conto nuovo di ogni ordine rimasto. null se la consegna del carrello non si è rifatta
   * (carrello di un negozio solo, ritiro in negozio, un ordine già consegnato): il testo resta quello di oggi.
   */
  avviso: AvvisoDelCarrello | null;
};

type ConsegnaScritta = { delivery_fee_cents: number; rider_fee_cents: number; gross_total_cents: number; total_price: number };
const consegnaDi = (r: RigaDelGiro): ConsegnaScritta => ({
  delivery_fee_cents: Number(r.delivery_fee_cents ?? 0),
  rider_fee_cents: Number(r.rider_fee_cents ?? 0),
  gross_total_cents: lordoDi(r),
  total_price: centesimi(r.total_price) / 100,
});

/**
 * Scrive una riga solo se è ancora come la si è letta — consegna, fattorino, stato e rimborsato —
 * e conta le righe toccate. Zero righe vuol dire che il carrello è cambiato sotto
 * mano: prima l'update tornava senza errore e si rendeva il totale vecchio.
 */
async function scriviSeUguale(
  admin: SupabaseClient,
  r: RigaDelGiro,
  da: ConsegnaScritta,
  a: ConsegnaScritta,
): Promise<boolean> {
  const scrivi = (valori: Partial<ConsegnaScritta>) => {
    let q = admin
      .from('orders')
      .update(valori)
      .eq('id', r.id)
      .eq('delivery_fee_cents', da.delivery_fee_cents)
      .eq('rider_fee_cents', da.rider_fee_cents);
    if (r.delivery_status != null) q = q.eq('delivery_status', r.delivery_status);
    if (r.refunded_amount_cents != null) q = q.eq('refunded_amount_cents', Number(r.refunded_amount_cents));
    return q.select('id');
  };
  // Prima della 124 il lordo non si scrive (la colonna non c'è): consegna, fattorino e totale sì.
  const { data, error } = await conRipiegoSchema<Risposta>('annulla.scriviSeUguale', () => scrivi(a), () => scrivi(senzaCampi(a, CAMPI_124)));
  if (error) throw new Error(`ordine ${r.id}: ${(error as { message?: string }).message ?? String(error)}`);
  return Array.isArray(data) && data.length > 0;
}

/**
 * Il carrello si rifà solo se ha almeno due ordini, c'è dentro quello che se ne va e niente è chiuso.
 * 5/11/2026 — Chiuso vuol dire anche «contanti gia' incassati»: il fattorino
 * dichiara l'incasso gia' in strada, e il suo compenso trattenuto e l'atteso
 * della cassa si fissano li'. Riscrivere il totale di quell'ordine dopo
 * l'incasso mandava la cassa del fattorino in ammanco.
 */
const nelCarrello = (c: RigaDelGiro[] | null, orderId: string): c is RigaDelGiro[] =>
  !!c && c.length >= 2 && c.some((r) => r.id === orderId) &&
  !c.some((r) => r.delivery_status === 'DELIVERED' || (r.id !== orderId && !!r.cash_confirmed_at));

/** Il conto sul carrello letto; l'ordine che se ne va col conto di prima del segno. */
function contoDelCarrello(ordine: RigaDelGiro, carrello: RigaDelGiro[], orderId: string) {
  const ordini = carrello.map((c) => {
    const r = c.id === orderId ? ordine : c;
    const consegna = Number(r.delivery_fee_cents ?? 0);
    const spedizione = centesimi(r.shipping_cost);
    const merce = lordoDi(r) - consegna - spedizione;
    return {
      id: r.id,
      spesaCents: merce + centesimi(r.discount_amount),
      merceCents: merce,
      shippingCents: spedizione,
      deliveryFeeCents: consegna,
      riderFeeCents: Number(r.rider_fee_cents ?? 0),
      giaAnnullato: r.delivery_status === 'CANCELED' && r.id !== orderId,
    };
  });
  const consegnaVeloce = eConsegnaVeloce({ fascia: ordine.delivery_slot, ritiroInNegozio: false });
  const conto = consegnaDopoLAnnullo({ ordini, annullaId: orderId, consegnaVeloce, pickupInStore: false });
  if (conto || consegnaVeloce || !ordine.stripe_session_id?.trim()) return conto;

  // 27/11/2026 (R06-016) — IL CARRELLO CARTA SPOSTATO DAL FRENO SI RICONOSCE ANCORA.
  // Con la carta il freno della veloce (lib/ordini/veloce-non-confermata.ts) scrive solo la fascia:
  // l'euro della veloce torna sulla carta con un rimborso, ma resta scritto in `delivery_fee_cents`.
  // Qui la fascia nuova diceva «non veloce», il conto scritto era quello della veloce, e il carrello
  // non si riconosceva: dopo un rifiuto i rimasti tenevano consegna e fattorino da negozio in più
  // (1 € invece di 3), e la differenza la pagava MyCity. Si toglie l'euro (`consegnaSenzaLaVeloce`),
  // si rifà il conto della fascia e l'euro si rimette dov'era nelle cifre scritte: è già reso a parte,
  // quindi non si sposta su un altro ordine e non si rende due volte.
  const senza = consegnaSenzaLaVeloce(ordini);
  if (!senza) return null;
  const euro = new Map(senza.righe.map((r) => [r.id, -r.deltaCents]));
  const contoInFascia = consegnaDopoLAnnullo({
    ordini: ordini.map((o) => ({ ...o, deliveryFeeCents: o.deliveryFeeCents - (euro.get(o.id) ?? 0) })),
    annullaId: orderId,
    consegnaVeloce: false,
    pickupInStore: false,
  });
  if (!contoInFascia) return null;
  const conLEuro = <T extends { id: string; deliveryFeeCents: number }>(r: T): T => ({ ...r, deliveryFeeCents: r.deliveryFeeCents + (euro.get(r.id) ?? 0) });
  return { ...contoInFascia, rimasti: contoInFascia.rimasti.map(conLEuro), annullato: conLEuro(contoInFascia.annullato) };
}
type ContoDelGiro = NonNullable<ReturnType<typeof consegnaDopoLAnnullo>>;

/** La riga col conto nuovo: consegna e fattorino della regola, totale e lordo spostati della differenza. */
const verso = (r: RigaDelGiro, da: ConsegnaScritta, riga: RigaRicalcolata): ConsegnaScritta => ({
  delivery_fee_cents: riga.deliveryFeeCents,
  rider_fee_cents: riga.riderFeeCents,
  gross_total_cents: da.gross_total_cents + riga.deltaCents,
  total_price: Math.max(0, centesimi(r.total_price) + riga.deltaCents) / 100,
});

/** A giro scritto: il totale nuovo dell'ordine che se ne va (`lui`) e le cifre per il cliente. */
function giroRifatto(
  ordine: RigaDelGiro,
  conto: ContoDelGiro,
  carrello: RigaDelGiro[] | null,
  lui: ConsegnaScritta,
  dopoDi: (id: string) => ConsegnaScritta | undefined,
  rimetti: () => Promise<boolean>,
): GiroDelCarrello {
  const orderId = ordine.id;
  logger.info('[ricalcolaLaConsegnaDelGiro] consegna rifatta sui negozi rimasti', {
    orderId, differenzaCents: conto.differenzaCents, rimasti: conto.rimasti.length,
  });
  const tornaCents = Math.round(lui.total_price * 100);
  const rimasti = conto.rimasti
    .map((riga) => carrello?.find((c) => c.id === riga.id))
    .filter((r): r is RigaDelGiro => !!r)
    .map((r) => {
      const prima = consegnaDi(r);
      const dopo = dopoDi(r.id) ?? prima;
      return {
        ordineId: r.id,
        consegnaPrimaCents: prima.delivery_fee_cents,
        consegnaCents: dopo.delivery_fee_cents,
        totalePrimaCents: Math.round(prima.total_price * 100),
        totaleCents: Math.round(dopo.total_price * 100),
      };
    });
  const consegnaCents = lui.delivery_fee_cents;
  // La spesa si dice pulita solo senza credito né spedizione: con quelli il totale non è merce + consegna.
  const pulita = Number(ordine.wallet_applied_cents ?? 0) === 0 && centesimi(ordine.shipping_cost) === 0;
  return {
    totaleCents: tornaCents,
    differenzaCents: conto.differenzaCents,
    rimetti,
    avviso: {
      ordineId: orderId,
      pagatoCents: centesimi(ordine.total_price),
      tornaCents,
      consegnaCents,
      spesaCents: pulita ? tornaCents - consegnaCents : null,
      negoziRimasti: conto.rimasti.length,
      rimasti,
    },
  };
}

/** La funzione del database che scrive il giro in una transazione sola (migrations/620). */
const FUNZIONE_DEL_GIRO = 'sposta_la_consegna_nel_carrello';

/** Una riga per la funzione: com'era letta (`da`) e, se va scritta, come diventa (`a`). */
type RigaDellaTransazione = {
  id: string;
  da: {
    delivery_fee_cents: number | null;
    rider_fee_cents: number | null;
    delivery_status: string | null;
    refunded_amount_cents: number | null;
    incassato: boolean;
  };
  a?: ConsegnaScritta;
};

/** La riga come l'ha letta il conto: la funzione scrive solo se è ancora così. */
const letta = (r: RigaDelGiro): RigaDellaTransazione['da'] => ({
  delivery_fee_cents: r.delivery_fee_cents ?? null,
  rider_fee_cents: r.rider_fee_cents ?? null,
  delivery_status: r.delivery_status ?? null,
  refunded_amount_cents: r.refunded_amount_cents ?? null,
  incassato: !!r.cash_confirmed_at,
});

/** La funzione non c'è (ancora): PostgREST risponde PGRST202, PostgreSQL 42883 col suo nome. */
function funzioneDelGiroMancante(e: { code?: string; message?: string }): boolean {
  return e.code === 'PGRST202' || (e.code === '42883' && (e.message ?? '').includes(FUNZIONE_DEL_GIRO));
}

/**
 * Tutte le righe insieme, o nessuna. 'SCRITTO' = scritte tutte. 'CAMBIATO' = niente scritto: una riga
 * non era più com'era letta, oppure la chiamata non è andata (un paletto sui soldi, la rete). Su una
 * risposta persa la scrittura può anche esserci stata: per questo chi riceve 'CAMBIATO' rilegge e
 * decide da quello che il database ha davvero, e non rifà mai i conti sulla lettura vecchia.
 * 'SENZA_FUNZIONE' = la 620 non è applicata, o il client non ha `rpc`, o la risposta non è un
 * booleano (la funzione vera risponde solo true o false: un NULL vuol dire che non è lei).
 */
async function scriviInsieme(
  admin: SupabaseClient,
  orderId: string,
  righe: RigaDellaTransazione[],
): Promise<'SCRITTO' | 'CAMBIATO' | 'SENZA_FUNZIONE'> {
  if (typeof (admin as { rpc?: unknown }).rpc !== 'function') return 'SENZA_FUNZIONE';
  try {
    const { data, error } = await admin.rpc(FUNZIONE_DEL_GIRO, { p_righe: righe });
    // La 620 ha solo RETURN true / RETURN false (o un errore): non può mai rispondere NULL.
    if (!error) return data === true ? 'SCRITTO' : data === false ? 'CAMBIATO' : 'SENZA_FUNZIONE';
    if (funzioneDelGiroMancante(error)) return 'SENZA_FUNZIONE';
    logger.error('[ricalcolaLaConsegnaDelGiro] scrittura del carrello non passata: niente a metà, si rilegge', {
      orderId, code: error.code, err: error.message,
    });
  } catch (err) {
    logger.error('[ricalcolaLaConsegnaDelGiro] scrittura del carrello non passata: niente a metà, si rilegge', {
      orderId, err: err instanceof Error ? err.message : String(err),
    });
  }
  return 'CAMBIATO';
}

/**
 * Un giro solo, in una transazione: 'CAMBIATO' se un'altra scrittura è arrivata prima o la
 * scrittura non è passata (niente resta scritto); 'SENZA_FUNZIONE' se la 620 non c'è ancora.
 */
async function rifaiIlGiro(
  admin: SupabaseClient,
  orderId: string,
): Promise<GiroDelCarrello | null | 'CAMBIATO' | 'SENZA_FUNZIONE'> {
  const { data: lui, error } = await leggiIlGiro('ordine', (c) => admin.from('orders').select(c).eq('id', orderId).maybeSingle());
  if (error || !lui || typeof lui !== 'object') return null;
  const ordine = lui as unknown as RigaDelGiro;
  // Niente da rifare: si rende il totale letto adesso, non quello che il chiamante aveva in mano.
  const comE: GiroDelCarrello = { totaleCents: centesimi(ordine.total_price), differenzaCents: 0, rimetti: async () => true, avviso: null };
  if (ordine.pickup_in_store || ordine.delivery_status === 'DELIVERED') return comE;
  const carrello = await ordiniDelCarrello(admin, ordine);
  if (!nelCarrello(carrello, orderId)) return comE;

  // Il segno (fattorino a 0) e il conto dell'ordine che se ne va, poi i rimasti che cambiano.
  // Niente da spostare: resta il segno (l'ordine se ne va comunque), che `rimetti` toglie.
  const comEra = consegnaDi(ordine);
  const segno: ConsegnaScritta = { ...comEra, rider_fee_cents: 0 };
  const conto = contoDelCarrello(ordine, carrello, orderId);
  const passi: Array<{ r: RigaDelGiro; prima: ConsegnaScritta; dopo: ConsegnaScritta }> = [
    { r: ordine, prima: comEra, dopo: conto ? verso(ordine, segno, conto.annullato) : segno },
  ];
  for (const riga of conto?.rimasti ?? []) {
    const r = carrello.find((c) => c.id === riga.id);
    if (r && (riga.deltaCents !== 0 || riga.riderFeeCents !== Number(r.rider_fee_cents ?? 0))) {
      passi.push({ r, prima: consegnaDi(r), dopo: verso(r, consegnaDi(r), riga) });
    }
  }
  // Le righe che il conto ha letto senza cambiarle si controllano soltanto: se una è cambiata, il
  // conto non vale più e non si scrive niente.
  const avanti = await scriviInsieme(admin, orderId, [
    ...passi.map((p) => ({ id: p.r.id, da: letta(p.r), a: p.dopo })),
    ...carrello.filter((c) => !passi.some((p) => p.r.id === c.id)).map((c) => ({ id: c.id, da: letta(c) })),
  ]);
  if (avanti !== 'SCRITTO') return avanti;

  // All'indietro, sempre in una chiamata sola: o il carrello torna tutto com'era o resta tutto col
  // conto nuovo, mai a metà.
  const rimetti = async (): Promise<boolean> => {
    if (passi.length === 0) return true;
    const tornato = await scriviInsieme(
      admin,
      orderId,
      passi.map((p) => ({
        id: p.r.id,
        da: { ...letta(p.r), delivery_fee_cents: p.dopo.delivery_fee_cents, rider_fee_cents: p.dopo.rider_fee_cents },
        a: p.prima,
      })),
    );
    if (tornato === 'SCRITTO') {
      passi.length = 0;
      return true;
    }
    logger.error('[ricalcolaLaConsegnaDelGiro] consegna del carrello NON rimessa com era', { orderId, esito: tornato });
    await notifyAdmins(
      'Carrello da sistemare a mano',
      `L'annullo dell'ordine #${orderId.slice(0, 6).toUpperCase()} non è andato a buon fine, ma la consegna degli altri ordini dello stesso carrello ` +
        "era già stata spostata e non si è potuta rimettere com'era (un ordine del carrello è cambiato nel frattempo, o la scrittura non è passata). " +
        'Il carrello è tutto col conto nuovo, niente a metà: controlla consegna, fattorino e totale degli ordini del carrello prima che il negozio li accetti.',
      '/admin/orders',
    ).catch((err) => logger.error('[ricalcolaLaConsegnaDelGiro] avviso agli amministratori non partito', { orderId, err }));
    return false;
  };
  if (!conto) return { ...comE, rimetti };
  return giroRifatto(ordine, conto, carrello, passi[0].dopo, (id) => passi.find((p) => p.r.id === id)?.dopo, rimetti);
}

/**
 * Il giro di prima della 620, una scrittura per riga con la compensazione a mano: resta solo come
 * ripiego finché la funzione del database non è applicata. Qui un database che cade a metà, anche
 * durante la compensazione, lascia il carrello a metà (lo dice l'avviso agli amministratori).
 */
async function rifaiIlGiroRigaPerRiga(admin: SupabaseClient, orderId: string): Promise<GiroDelCarrello | null | 'CAMBIATO'> {
  const { data: lui, error } = await leggiIlGiro('ordine', (c) => admin.from('orders').select(c).eq('id', orderId).maybeSingle());
  if (error || !lui || typeof lui !== 'object') return null;
  const ordine = lui as unknown as RigaDelGiro;
  // Niente da rifare: si rende il totale letto adesso, non quello che il chiamante aveva in mano.
  const comE: GiroDelCarrello = { totaleCents: centesimi(ordine.total_price), differenzaCents: 0, rimetti: async () => true, avviso: null };
  if (ordine.pickup_in_store || ordine.delivery_status === 'DELIVERED') return comE;
  if (!nelCarrello(await ordiniDelCarrello(admin, ordine), orderId)) return comE;

  const scritte: Array<{ r: RigaDelGiro; prima: ConsegnaScritta; dopo: ConsegnaScritta }> = [];
  // Per primo il conto dell'ordine che se ne va: se il suo rimborso è già scritto
  // (`refunded_amount_cents` cambiato) la sua riga non torna e il resto non si tocca.
  // Poi i rimasti all'indietro, per ultimo il segno.
  const rimetti = async (): Promise<boolean> => {
    for (const s of [scritte[1], ...scritte.slice(2).reverse(), scritte[0]].filter((x) => !!x)) {
      const tornata = await scriviSeUguale(admin, s.r, s.dopo, s.prima).catch((err) => {
        logger.error('[ricalcolaLaConsegnaDelGiro] scrittura per rimettere il carrello caduta', { orderId, riga: s.r.id, err });
        return false;
      });
      if (tornata) continue;
      logger.error('[ricalcolaLaConsegnaDelGiro] consegna del carrello NON rimessa com era', { orderId, riga: s.r.id });
      await notifyAdmins(
        'Carrello da sistemare a mano',
        `L'annullo dell'ordine #${orderId.slice(0, 6).toUpperCase()} non è andato a buon fine, ma la consegna degli altri ordini dello stesso carrello ` +
          `era già stata spostata e non si è potuta rimettere com'era (l'ordine #${s.r.id.slice(0, 6).toUpperCase()} è cambiato nel frattempo). ` +
          'Controlla consegna, fattorino e totale degli ordini del carrello prima che il negozio li accetti.',
        '/admin/orders',
      ).catch((err) => logger.error('[ricalcolaLaConsegnaDelGiro] avviso agli amministratori non partito', { orderId, err }));
      return false;
    }
    scritte.length = 0;
    return true;
  };
  const passo = async (r: RigaDelGiro, da: ConsegnaScritta, a: ConsegnaScritta): Promise<boolean> => {
    if (!(await scriviSeUguale(admin, r, da, a))) return false;
    scritte.push({ r, prima: da, dopo: a });
    return true;
  };

  let tutto = false;
  let conto: ReturnType<typeof consegnaDopoLAnnullo> = null;
  let carrello: RigaDelGiro[] | null = null;
  try {
    // 1. IL SEGNO, PRIMA DEL CONTO: il fattorino a 0 sull'ordine che se ne va. Ogni altro annullo
    //    dello stesso carrello che legge dopo vede un conto che non è quello della regola e non
    //    tocca niente; chi aveva letto prima trova la riga cambiata e rilegge. Senza, due annulli
    //    quasi insieme si leggevano a vicenda e il secondo rendeva 13 € invece di 15.
    const comEra = consegnaDi(ordine);
    const segno: ConsegnaScritta = { ...comEra, rider_fee_cents: 0 };
    if (!(await passo(ordine, comEra, segno))) return 'CAMBIATO';

    // 2. Il conto sul carrello letto DOPO il segno; l'ordine che se ne va col conto di prima.
    carrello = await ordiniDelCarrello(admin, ordine);
    if (nelCarrello(carrello, orderId)) conto = contoDelCarrello(ordine, carrello, orderId);
    // Niente da spostare: resta il segno (l'ordine se ne va comunque), che `rimetti` toglie.
    if (!conto) return { ...comE, rimetti };

    // 3. Prima l'ordine che se ne va (il rimborso scende), poi quelli che restano.
    tutto = await passo(ordine, segno, verso(ordine, segno, conto.annullato));
    for (const riga of conto.rimasti) {
      if (!tutto) break;
      const r = carrello?.find((c) => c.id === riga.id);
      if (r && (riga.deltaCents !== 0 || riga.riderFeeCents !== Number(r.rider_fee_cents ?? 0))) {
        tutto = await passo(r, consegnaDi(r), verso(r, consegnaDi(r), riga));
      }
    }
  } catch (err) {
    // Una scrittura a metà non resta: si torna indietro, e si rende il totale com'era.
    logger.error('[ricalcolaLaConsegnaDelGiro] consegna del carrello NON rifatta: rimborso pieno', { orderId, err });
    return (await rimetti()) ? comE : null;
  }
  if (!tutto || !conto) return (await rimetti()) ? 'CAMBIATO' : null;
  return giroRifatto(ordine, conto, carrello, scritte[1].dopo, (id) => scritte.find((s) => s.r.id === id)?.dopo, rimetti);
}

export async function ricalcolaLaConsegnaDelGiro(admin: SupabaseClient, orderId: string): Promise<GiroDelCarrello | null> {
  try {
    // Se un altro annullo dello stesso carrello scrive fra la lettura e la scrittura, si rilegge.
    let rigaPerRiga = false;
    for (let volta = 0; volta < 3; volta++) {
      let esito: GiroDelCarrello | null | 'CAMBIATO' | 'SENZA_FUNZIONE' = 'SENZA_FUNZIONE';
      if (!rigaPerRiga) esito = await rifaiIlGiro(admin, orderId);
      if (esito === 'SENZA_FUNZIONE') {
        if (!rigaPerRiga) {
          logger.warn('[ricalcolaLaConsegnaDelGiro] migrazione 620 non ancora applicata: il carrello si scrive una riga alla volta', { orderId });
        }
        rigaPerRiga = true;
        esito = await rifaiIlGiroRigaPerRiga(admin, orderId);
      }
      if (esito !== 'CAMBIATO') return esito;
    }
    logger.error('[ricalcolaLaConsegnaDelGiro] il carrello cambia a ogni lettura (o la scrittura non passa): consegna NON rifatta', { orderId });
    const { data } = await admin.from('orders').select('total_price').eq('id', orderId).maybeSingle();
    if (!data) return null;
    return {
      totaleCents: centesimi((data as { total_price: number | string | null }).total_price),
      differenzaCents: 0,
      rimetti: async () => true,
      avviso: null,
    };
  } catch (err) {
    logger.error('[ricalcolaLaConsegnaDelGiro] consegna del carrello NON rifatta: rimborso pieno', { orderId, err });
    return null;
  }
}

/** Il codice sconto dell'ordine torna disponibile, una volta sola e solo se nessun altro ordine del carrello lo tiene. */
async function tieneIlCodice(
  admin: SupabaseClient,
  order: { id: string; user_id?: string | null; stripe_session_id?: string | null },
  codice: string,
): Promise<boolean> {
  const carrello = order.stripe_session_id?.trim();
  try {
    // R06-010 — Coi contanti il carrello è la riga del tentativo di cassa; senza la riga, come prima.
    const fratelli = carrello ? null : await fratelliInContanti(admin, order);
    if (!carrello && !fratelli) return false;
    const domanda = admin.from('orders').select('id');
    const { data, error } = await (carrello ? domanda.eq('stripe_session_id', carrello) : domanda.in('id', fratelli ?? []))
      .eq('coupon_code', codice)
      .neq('id', order.id)
      .neq('delivery_status', 'CANCELED')
      .limit(1);
    if (error) {
      // Non si sa: si restituisce come prima. Un uso in piu' e' un costo
      // nostro, un buono perso e' un cliente che non ricompra.
      logger.warn('[annullaERimborsa] fratelli del carrello non letti', { orderId: order.id, err: error.message });
      return false;
    }
    return (data ?? []).length > 0;
  } catch (err) {
    logger.warn('[annullaERimborsa] fratelli del carrello non letti', { orderId: order.id, err });
    return false;
  }
}

/**
 * R06-010 — Gli altri ordini del carrello in contanti, dalla riga del tentativo di cassa
 * (`cod_checkout_attempts.order_ids`, come `ordiniDelCarrello`). null se la riga non c'è o non si legge.
 */
async function fratelliInContanti(admin: SupabaseClient, order: { id: string; user_id?: string | null }): Promise<string[] | null> {
  if (!order.user_id) return null;
  const { data, error } = await admin
    .from('cod_checkout_attempts')
    .select('order_ids')
    .eq('user_id', order.user_id)
    .contains('order_ids', JSON.stringify([{ id: order.id }]))
    .limit(1);
  if (error) {
    logger.warn('[annullaERimborsa] carrello in contanti non letto: il codice torna come prima', { orderId: order.id, err: error.message });
    return null;
  }
  if (!Array.isArray(data) || data.length === 0) {
    // 28/11/2026 (R06-009, onda 2) — Senza la riga, gli ordini con la stessa chiave del carrello.
    const chiave = await chiaveDelCarrelloInContanti(admin, order.id, 'annullaERimborsa');
    if (!chiave) return null;
    const { data: stessi, error: errStessi } = await admin
      .from('orders').select('id').eq('user_id', order.user_id).eq('cod_cart_key', chiave).neq('id', order.id);
    if (errStessi || !Array.isArray(stessi)) return null;
    const fratelli = (stessi as Array<{ id: string }>).map((r) => r.id).filter(Boolean);
    return fratelli.length > 0 ? fratelli : null;
  }
  const elenco = (data[0] as { order_ids: unknown }).order_ids;
  const ids = Array.isArray(elenco)
    ? elenco.map((x) => (x && typeof x === 'object' ? String((x as { id?: unknown }).id ?? '') : String(x))).filter((id) => !!id && id !== order.id)
    : [];
  return ids.length > 0 ? ids : null;
}

export async function restituisciIlCodiceDellOrdine(
  admin: SupabaseClient,
  order: { id: string; user_id?: string | null; coupon_code?: string | null; stripe_session_id?: string | null },
): Promise<void> {
  const unAltroOrdineDelCarrelloTieneIlCodice = (codice: string) => tieneIlCodice(admin, order, codice);
  const codice = order.coupon_code?.trim();
  if (!codice) return;
  if (await unAltroOrdineDelCarrelloTieneIlCodice(codice)) {
    logger.info('[annullaERimborsa] codice sconto non restituito: un altro ordine dello stesso carrello lo tiene', {
      orderId: order.id,
    });
    return;
  }
  try {
    const { error: cErr } = await admin.rpc('release_coupon', { p_code: codice, p_order_id: order.id });
    if (!cErr) return;

    // La versione con la chiave per ordine non c'è ancora (migrazione non
    // applicata): si restituisce comunque, una volta sola, con la firma
    // vecchia. Perdere il buono senza aver comprato niente è il difetto R121,
    // e non deve tornare mentre si aspetta la firma sulla migrazione.
    //
    // Solo su PGRST202 («funzione inesistente»): è un errore di FORMA della
    // chiamata, quindi non può aver scritto niente. Su ogni altro errore non
    // si ritenta — un errore di rete può aver scalato l'uso davvero, e
    // riprovare lo scalerebbe due volte: esattamente il danno di cui sopra.
    if ((cErr as { code?: string }).code !== 'PGRST202') {
      logger.warn('[annullaERimborsa] codice sconto non restituito', { orderId: order.id, err: cErr.message });
      return;
    }
    const { error: senzaChiave } = await admin.rpc('release_coupon', { p_code: codice });
    if (senzaChiave) {
      logger.warn('[annullaERimborsa] codice sconto non restituito', { orderId: order.id, err: senzaChiave.message });
    }
  } catch (err) {
    logger.warn('[annullaERimborsa] codice sconto non restituito', { orderId: order.id, err });
  }
}
