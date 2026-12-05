import Stripe from 'stripe';
import { env } from '@/lib/env';
import { logger } from '@/lib/logger';
import { MARKETPLACE_FEE_BPS, commissioneCents } from '@/lib/constants';
import { VOCE_CONSEGNA } from '@/lib/promesse-pubbliche';
import { createHash } from 'node:crypto';
import { contoSconosciutoAStripe, eChiaveDiProva } from '@/lib/stripe/conto-di-prova';

let _stripe: Stripe | null = null;

/**
 * Il minimo che Stripe accetta per `expires_at` è mezz'ora. Teniamo un minuto
 * di margine perché fra il conto e la chiamata passa del tempo.
 */
export const MINIMO_SCADENZA_STRIPE_SEC = 31 * 60;

/**
 * ALLA RISERVA RESTA MENO DI QUANTO STRIPE PERMETTA DI TENERE APERTA LA CASSA.
 *
 * Non è un errore nostro da nascondere: è il carrello scaduto. Chi la riceve
 * rimette la merce in vendita, restituisce il codice sconto e dice al cliente
 * di rifare l'ordine — invece di aprire una cassa che sopravvive alla merce.
 */
export class RiservaTroppoCorta extends Error {
  readonly name = 'RiservaTroppoCorta';
  constructor(readonly secondiRimasti: number) {
    super(
      `Alla riserva della merce restano ${Math.max(0, Math.round(secondiRimasti / 60))} minuti: ` +
        'Stripe non accetta una cassa che scade prima di mezz\'ora.',
    );
  }
}

/**
 * Lazy-init di Stripe. Lancia se chiamata senza chiave configurata.
 * Da usare SOLO server-side (API routes, server actions). Non
 * importare mai questo modulo dal client.
 */
export function getStripe(): Stripe {
  if (_stripe) return _stripe;
  const key = env.stripeSecretKey();
  if (!key) throw new Error('Stripe non configurato (STRIPE_SECRET_KEY mancante).');
  const fuoriPosto = chiaveStripeFuoriPosto(key);
  if (fuoriPosto) throw new Error(`Stripe non configurato: ${fuoriPosto}.`);
  _stripe = new Stripe(key, {
    apiVersion: '2024-06-20',
    typescript: true,
    appInfo: { name: 'MyCity', version: '1.0.0' },
    // #241 — Senza questi due parametri la libreria aspetta ottanta secondi e
    // riprova due volte da sola: quasi tre minuti col cliente fermo sulla
    // rotella, e la nostra istanza occupata. Dieci secondi sono gia' generosi
    // per Stripe, e trasformano un'attesa infinita in un errore rapido che si
    // puo' mostrare («riprova») invece di lasciare la gente appesa.
    timeout: 10_000,
    maxNetworkRetries: 2,
  });
  return _stripe;
}

/**
 * 5/11/2026 — LA CHIAVE DEVE ESSERE DELL'AMBIENTE GIUSTO.
 * La regola del lancio: le chiavi di prova solo nell'anteprima, mai sul sito
 * vero. Prima qualunque chiave presente andava bene: il sito vero poteva girare
 * con `sk_test_` (pagamenti finti, merce consegnata) e l'anteprima con
 * `sk_live_` (soldi veri da un sito di prova). Torna il motivo, o null.
 */
export function chiaveStripeFuoriPosto(
  chiave: string | undefined | null,
  ambiente: string | undefined = process.env.VERCEL_ENV,
): string | null {
  if (!chiave) return null;
  if (ambiente === 'production' && /^(sk|rk)_test_/.test(chiave)) return 'chiave di prova sul sito vero';
  if (ambiente === 'preview' && /^(sk|rk)_live_/.test(chiave)) return 'chiave vera nell anteprima';
  return null;
}

let avvisoChiaveDato = false;

/** Verifica se Stripe e' attivabile (chiave presente, e dell'ambiente giusto). */
export function isStripeConfigured(): boolean {
  const chiave = env.stripeSecretKey();
  if (!chiave) return false;
  const fuoriPosto = chiaveStripeFuoriPosto(chiave);
  if (fuoriPosto) {
    if (!avvisoChiaveDato) {
      avvisoChiaveDato = true;
      logger.error('[stripe] chiave Stripe rifiutata: ' + fuoriPosto, { ambiente: process.env.VERCEL_ENV });
    }
    return false;
  }
  return true;
}

/**
 * Tipi di payload per la creazione di una Checkout Session multi-seller.
 *
 * Pattern (Separate Charges and Transfers — SCT):
 *  - Il buyer paga il totale a MyCity (account piattaforma).
 *  - Al webhook checkout.session.completed vengono creati N ordini DB
 *    (uno per ciascun seller) con payout_status=HELD.
 *  - I transfer ai seller partono DOPO DELIVERED via cron automatico
 *    (app/api/cron/release-payouts, consegna + ORE_ATTESA_BONIFICO, oggi 1h:
 *    lib/stripe/tempi-bonifico.ts). In banca arrivano dopo, col calendario
 *    dei versamenti di Stripe. I rimborsi/recessi
 *    tardivi sono recuperati dal venditore via reversal (claw-back).
 *  - Ogni transfer usa source_transaction=charge_id per legare la
 *    liquidità a quella specifica charge (vedi /api/stripe/payout).
 *
 * https://stripe.com/docs/connect/separate-charges-and-transfers
 */
export type CheckoutLineItem = {
  productId: string;
  name: string;
  quantity: number;
  unitAmountCents: number;
  imageUrl?: string;
};

export type CheckoutGroup = {
  sellerId: string;
  storeName: string;
  items: CheckoutLineItem[];
};

export type CreateCheckoutInput = {
  pendingCheckoutId: string;
  groups: CheckoutGroup[];
  /** Spedizione per ciascun gruppo, in centesimi. Stesso ordine di `groups`. */
  shippingPerGroupCents: number[];
  /** Fee di consegna piattaforma per ciascun gruppo, in centesimi. Stesso ordine di `groups`. */
  deliveryFeePerGroupCents: number[];
  /** Sconto totale (coupon + ritiro in negozio) da applicare in Checkout, in centesimi. */
  totalDiscountCents: number;
  buyerEmail: string;
  buyerUserId: string;
  successUrl: string;
  cancelUrl: string;
  /**
   * Quando scade la riserva della merce (millisecondi). La sessione di pagamento
   * scade insieme a lei: vedi il commento in `sessions.create`.
   */
  pendingExpiresAt?: number;
  /**
   * 30/8/2026 (R166) — L'identificativo del BROWSER per Google Analytics, letto
   * dal cookie `_ga` in questa richiesta.
   *
   * Viaggia dentro le etichette della sessione e torna indietro nel webhook,
   * che i cookie non li ha: e' l'unico modo di far arrivare a Google l'acquisto
   * con l'identificativo giusto. Senza, Google apre un utente nuovo e mette la
   * vendita sotto «diretto», cioe' toglie il merito alla campagna che l'ha
   * portata.
   */
  gaClientId?: string | null;
};

/**
 * Crea una Stripe Checkout Session che supporta nativamente più seller.
 *
 * Implementazione:
 *  - line_items: 1 per ogni prodotto + 1 "Spedizione" per ogni gruppo con
 *    spesa > 0 (mostra al buyer come si compone il totale).
 *  - discounts: se totalDiscountCents > 0, crea uno Stripe Coupon ad-hoc
 *    `amount_off` e lo passa alla session. Stripe gestisce il display.
 *  - client_reference_id + metadata.pending_checkout_id: ancora il webhook
 *    al record-of-intent salvato su public.pending_checkouts.
 *  - payment_intent_data.transfer_group: condiviso da tutti gli ordini
 *    derivati = riconciliazione SCT semplice.
 *
 * NOTA: payment_method_types include 'card' che su Stripe Checkout abilita
 * automaticamente Apple Pay e Google Pay (Payment Request API). Per
 * aggiungere SEPA / Klarna / PayPal serve estendere qui ED abilitarli sul
 * Dashboard Stripe.
 */
export async function createMultiSellerCheckoutSession(
  input: CreateCheckoutInput,
): Promise<Stripe.Checkout.Session> {
  if (input.groups.length === 0) {
    throw new Error('createMultiSellerCheckoutSession: groups vuoto');
  }
  if (input.groups.length !== input.shippingPerGroupCents.length) {
    throw new Error('createMultiSellerCheckoutSession: shippingPerGroupCents non allineato a groups');
  }
  if (input.groups.length !== input.deliveryFeePerGroupCents.length) {
    throw new Error('createMultiSellerCheckoutSession: deliveryFeePerGroupCents non allineato a groups');
  }

  const stripe = getStripe();

  const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [];
  for (let i = 0; i < input.groups.length; i++) {
    const g = input.groups[i];
    for (const it of g.items) {
      lineItems.push({
        quantity: it.quantity,
        price_data: {
          currency: 'eur',
          unit_amount: it.unitAmountCents,
          product_data: {
            name: it.name,
            images: it.imageUrl ? [it.imageUrl] : undefined,
            metadata: { seller_id: g.sellerId, product_id: it.productId },
          },
        },
      });
    }
    const shippingCents = input.shippingPerGroupCents[i];
    if (shippingCents > 0) {
      lineItems.push({
        quantity: 1,
        price_data: {
          currency: 'eur',
          unit_amount: shippingCents,
          product_data: {
            name: `Spedizione — ${g.storeName}`,
            metadata: { seller_id: g.sellerId, kind: 'shipping' },
          },
        },
      });
    }
    const deliveryFeeCents = input.deliveryFeePerGroupCents[i];
    if (deliveryFeeCents > 0) {
      lineItems.push({
        quantity: 1,
        price_data: {
          currency: 'eur',
          unit_amount: deliveryFeeCents,
          product_data: {
            // 5/11/2026 — Lo stesso nome della cassa e delle pagine (VOCE_CONSEGNA).
            name: `${VOCE_CONSEGNA} — ${g.storeName}`,
            metadata: { seller_id: g.sellerId, kind: 'delivery_fee' },
          },
        },
      });
    }
  }

  // Sconto come Stripe Coupon ad-hoc.
  // max_redemptions=1 + duration=once = non riusabile dopo il primo check-out.
  let discounts: Stripe.Checkout.SessionCreateParams.Discount[] | undefined;
  if (input.totalDiscountCents > 0) {
    const coupon = await stripe.coupons.create({
      amount_off: input.totalDiscountCents,
      currency: 'eur',
      duration: 'once',
      name: 'Sconto MyCity',
      max_redemptions: 1,
      metadata: { pending_checkout_id: input.pendingCheckoutId },
    });
    discounts = [{ coupon: coupon.id }];
  }

  // La sessione di pagamento scade quando scade la riserva della merce.
  //
  // Il difetto: la riserva dura due ore (`pending_checkouts.expires_at`), e dopo
  // quelle due ore un lavoro periodico rimette la merce in vendita. La sessione
  // Stripe, invece, non aveva scadenza: durava le 24 ore di default. Chi pagava
  // dopo tre ore riusciva a pagare, e il webhook creava l'ordine di merce che
  // nel frattempo era stata rimessa a magazzino — e magari venduta a un altro.
  // Stripe accetta un minimo di 30 minuti e un massimo di 24 ore.
  //
  // 6/9/2026 — IL `Math.max` FACEVA VIVERE LA CASSA PIÙ A LUNGO DELLA MERCE.
  //
  // Quando alla riserva restava meno del minimo di Stripe, la vecchia riga
  // alzava la scadenza al minimo e creava la sessione lo stesso: con dieci
  // minuti di riserva la pagina di pagamento moriva ventuno minuti DOPO che la
  // merce era già tornata in vendita. In quella finestra il giro periodico
  // rimette il pezzo a magazzino e restituisce il codice sconto, e intanto il
  // cliente può ancora pagarlo: nasce l'ordine di una cosa già venduta a un
  // altro. Oggi la riserva nasce a due ore e il caso non capita, ma è una rete
  // che non tiene: basta accorciare la riserva sul fresco per aprirla.
  //
  // Adesso i due tempi o coincidono o non si parte: sotto il minimo la sessione
  // non nasce e chi ha chiamato rimette a posto merce e codice sconto.
  const oraSec = Math.floor(Date.now() / 1000);
  const scadenzaRiservaSec = Math.floor((input.pendingExpiresAt ?? 0) / 1000);
  const minimoSec = oraSec + MINIMO_SCADENZA_STRIPE_SEC;
  const massimoSec = oraSec + 23 * 60 * 60;
  let expiresAt: number | undefined;
  if (scadenzaRiservaSec > 0) {
    if (scadenzaRiservaSec < minimoSec) throw new RiservaTroppoCorta(scadenzaRiservaSec - oraSec);
    // Il taglio verso l'alto è il verso sicuro: la cassa muore prima della
    // riserva, mai dopo. Resta una traccia perché i due tempi divergono.
    expiresAt = Math.min(scadenzaRiservaSec, massimoSec);
    if (expiresAt !== scadenzaRiservaSec) {
      logger.warn('[stripe] la cassa scade prima della riserva (tetto 23 ore di Stripe)', {
        scadenzaRiservaSec,
        expiresAt,
      });
    }
  }

  return await stripe.checkout.sessions.create({
    mode: 'payment',
    payment_method_types: ['card'],
    line_items: lineItems,
    discounts,
    customer_email: input.buyerEmail,
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    ...(expiresAt ? { expires_at: expiresAt } : {}),
    client_reference_id: input.pendingCheckoutId,
    metadata: {
      buyer_user_id: input.buyerUserId,
      pending_checkout_id: input.pendingCheckoutId,
      seller_count: String(input.groups.length),
      // R166 — Torna indietro nel webhook, che i cookie non li ha.
      ...(input.gaClientId ? { ga_client_id: input.gaClientId } : {}),
    },
    payment_intent_data: {
      transfer_group: `mc_${input.pendingCheckoutId}`,
      metadata: {
        buyer_user_id: input.buyerUserId,
        pending_checkout_id: input.pendingCheckoutId,
        seller_count: String(input.groups.length),
      },
    },
    automatic_tax: { enabled: false },
    billing_address_collection: 'required',
    locale: 'it',
  });
}

/**
 * R11-020 — LA CHIAVE DEL CONTO CONNECT CAMBIA CON QUELLO CHE SI CHIEDE A STRIPE.
 *
 * Era `connect_${sellerId}`, fissa per persona, mentre email e capacita'
 * cambiano con l'account e col ruolo. Se il primo tentativo si interrompeva e
 * poi cambiavano email o ruolo, Stripe riceveva la stessa chiave con parametri
 * diversi e rispondeva errore per 24 ore: negozio e fattorino leggevano «Errore
 * Stripe» a ogni nuovo tentativo. Ora la chiave porta anche ruolo ed email (in
 * forma di impronta, non in chiaro): lo stesso tentativo ripetuto resta lo
 * stesso conto, un tentativo con parametri nuovi e' una richiesta nuova.
 */
export function chiaveDelContoConnect(personaId: string, email: string, ruolo: 'venditore' | 'fattorino'): string {
  const impronta = createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 16);
  return `connect_${personaId}_${ruolo}_${impronta}`;
}

/**
 * 26/11/2026 — IL CONTO SALVATO SUL PROFILO NON SI SOSTITUISCE CON UNO DI PROVA.
 * La chiave di prova non lo conosce, ma puo' essere il conto vero del negozio.
 */
export class ContoSconosciutoAllaChiaveDiProva extends Error {
  readonly name = 'ContoSconosciutoAllaChiaveDiProva';
  constructor(readonly accountId: string) {
    super(
      `Il conto Stripe salvato sul profilo (${accountId}) non esiste per la chiave di prova in uso: ` +
        'non lo sostituisco con un conto di prova, potrebbe essere il conto vero del negozio. ' +
        'Se il database e\' di prova, togli il conto dal profilo e riprova.',
    );
  }
}

/**
 * Crea un Connect Account "Express" e ritorna l'URL di onboarding (KYC, IBAN,
 * accordo TOS Stripe). La usano sia i negozi sia i fattorini: da chiamare
 * quando la verifica su MyCity e' completa e prima del primo pagamento.
 */
export async function createConnectOnboardingLink(args: {
  sellerEmail: string;
  sellerId: string;
  existingAccount?: string | null;
  returnUrl: string;
  refreshUrl: string;
  /**
   * 30/8/2026 (R048) — CHI E', PERCHE' CAMBIA COSA GLI CHIEDE STRIPE.
   *
   * Prima non c'era: la stessa richiesta partiva identica per il negozio e per
   * il fattorino, e chiedeva a tutti e due anche `card_payments`, cioe' il
   * permesso di incassare carte dai clienti. Il fattorino non incassera' mai
   * niente da nessuno — nel modello scelto (Separate Charges & Transfers)
   * l'incasso lo fa la piattaforma, a lui serve solo poter RICEVERE un
   * bonifico — ma quella capacita' gli fa affrontare una verifica molto piu'
   * pesante: piu' attrito, piu' abbandoni, compenso fermo.
   */
  ruolo: 'venditore' | 'fattorino';
  /**
   * 5/11/2026 — Salva l'id del conto appena nato, PRIMA del link. Se lancia, il
   * link non si crea. Prima l'id si salvava solo alla fine, senza guardare
   * l'esito: un link fallito o una scrittura caduta lasciavano un conto su
   * Stripe che il profilo non conosceva, e il tentativo dopo richiamava
   * accounts.create con la stessa chiave e parametri diversi (email, ruolo):
   * «Errore Stripe» per 24 ore.
   */
  salvaConto?: (accountId: string) => Promise<void>;
}): Promise<{ accountId: string; url: string }> {
  const stripe = getStripe();

  let accountId = args.existingAccount;
  // 5/11/2026 — UN CONTO CHE QUESTE CHIAVI NON CONOSCONO SI RIFA'.
  // Un id nato con chiavi di prima (altro conto Stripe, o modalita' di prova)
  // dava «No such account» a ogni tentativo, e dal sito non si ripartiva. Se
  // Stripe dice che il conto non esiste, se ne crea uno nuovo (e lo si salva).
  if (accountId) {
    try {
      await stripe.accounts.retrieve(accountId);
    } catch (err) {
      const codice = (err as { code?: string; statusCode?: number }).code;
      if (!contoSconosciutoAStripe(err)) throw err;
      // 26/11/2026 — MA NON CON UNA CHIAVE DI PROVA. Una chiave di prova non
      // conosce i conti veri: dall'anteprima collegata al database vero il conto
      // vero del negozio risultava «sconosciuto», e al suo posto si creava e si
      // salvava un conto di prova. Il negozio non riceveva piu' i bonifici. Qui
      // ci si ferma e lo si dice.
      // 28/11/2026 (onda 2, R05-009) — Il freno valeva solo con VERCEL_ENV === 'preview': lo sviluppo in
      // locale o un ambiente di prova con la chiave di prova e il database vero sostituivano il conto
      // vero lo stesso. Adesso vale per ogni chiave di prova: un conto che lei non conosce non si
      // sostituisce mai da sola (con una chiave vera, un conto sconosciuto si rifà come prima).
      if (eChiaveDiProva()) {
        throw new ContoSconosciutoAllaChiaveDiProva(accountId);
      }
      logger.warn('[stripe] conto Connect del profilo sconosciuto a queste chiavi: se ne crea uno nuovo', {
        sellerId: args.sellerId, accountId, codice,
      });
      accountId = null;
    }
  }
  if (!accountId) {
    // 181 — Senza chiave di idempotenza, ogni errore di rete fra la creazione
    // del conto e il salvataggio dell'id lasciava un conto Connect orfano su
    // Stripe: nessuno lo cancella, e alla verifica antiriciclaggio quei conti
    // fantasma sono un problema di chi li ha creati. Con la chiave, riprovare
    // restituisce SEMPRE lo stesso conto.
    /**
     * 30/8/2026 (R048) — IL TIPO DI ATTIVITA' NON LO DECIDIAMO NOI.
     *
     * Qui c'era `business_type: 'individual'`, fisso, per tutti. Un negozio
     * costituito in societa' — a Piacenza sono tanti: SRL, SNC — nasceva
     * dichiarato come persona fisica, e nella verifica si trovava a dover
     * dichiarare dati che non gli corrispondono. L'onboarding si arena, e
     * finche' non e' completo l'ordine resta in PENDING_SELLER_ONBOARDING:
     * il negozio ha consegnato e non viene pagato.
     *
     * Senza questo campo il tipo lo chiede Stripe durante la verifica, che e'
     * l'unico momento in cui la persona giusta puo' rispondere.
     */
    const account = await stripe.accounts.create({
      type: 'express',
      country: 'IT',
      email: args.sellerEmail,
      capabilities: {
        // Al fattorino serve solo ricevere. Al negozio si tiene anche
        // `card_payments`: cambiare quello a chi ha gia' un conto aperto
        // vorrebbe dire rimettergli in mezzo una verifica, e non e' questo il
        // difetto da riparare.
        ...(args.ruolo === 'venditore' ? { card_payments: { requested: true } } : {}),
        transfers: { requested: true },
      },
      metadata: { seller_id: args.sellerId },
    }, { idempotencyKey: chiaveDelContoConnect(args.sellerId, args.sellerEmail, args.ruolo) });
    accountId = account.id;
    if (args.salvaConto) await args.salvaConto(accountId);
  }

  const link = await stripe.accountLinks.create({
    account: accountId,
    refresh_url: args.refreshUrl,
    return_url: args.returnUrl,
    type: 'account_onboarding',
  });

  return { accountId, url: link.url };
}

/**
 * Genera un login link monouso verso la Dashboard Express ospitata da
 * Stripe per un Connect account già onboarded. Il seller la usa per
 * gestire saldo, payout reali, IBAN, documenti d'identità (KYC) e dati
 * fiscali — tutto mantenuto da Stripe.
 *
 * Il link è single-use e a breve scadenza: va generato on-demand a ogni
 * click, mai persistito.
 *
 * Lancia se l'account non ha completato l'onboarding (nessuna dashboard
 * da aprire): il chiamante dovrebbe esporre il bottone solo quando
 * charges/payouts sono abilitati.
 *
 * https://stripe.com/docs/connect/express-dashboard
 */
export async function createConnectLoginLink(accountId: string): Promise<{ url: string }> {
  const stripe = getStripe();
  const link = await stripe.accounts.createLoginLink(accountId);
  return { url: link.url };
}

/**
 * Aliquota commissione marketplace (10%; come si scrive l'IVA lo dice
 * app/seller/earnings/commissione.ts, IVA_SULLA_COMMISSIONE: sospesa finché il commercialista
 * non conferma il regime).
 * Funzione PURA: applica solo la percentuale all'importo passato. La BASE
 * imponibile (SOLO il subtotale prodotti, MAI spedizione/consegna) è decisa da
 * computeOrderSplit. La costante è centralizzata in lib/constants (client-safe)
 * e qui ri-esportata per compatibilità.
 */
export { MARKETPLACE_FEE_BPS };

export function computeApplicationFeeCents(amountCents: number): number {
  // La formula vive in lib/constants (`commissioneCents`): la cassa la usa per sapere quanto
  // resta alla piattaforma, e deve contare lo stesso centesimo che conta il payout.
  return commissioneCents(amountCents);
}

/**
 * Split del denaro di UN ordine (centesimi interi). Fonte di verità UNICA:
 * webhook (carta), COD e backfill la usano tutte, così non possono divergere.
 *
 * DECISIONE DI REVENUE: la commissione (10%) grava SOLO sul SUBTOTALE prodotti
 * — NON sulla spedizione né sulla fee di consegna. Il venditore incassa quindi
 * un netto pulito pari al 90% di ciò che vende.
 *
 * Il totale pagato dal buyer si scompone in quote che non si sovrappongono:
 *   subtotale prodotti = netto venditore (90%) + commissione piattaforma (10%);
 *   + fee di consegna trattenuta dalla piattaforma;
 *   + spedizione, che resta alla piattaforma.
 * La spedizione NON fa parte del netto venditore.
 *
 * Il compenso del fattorino NON e' una di queste quote: e' una cifra fissa
 * (COMPENSO_RIDER_CENTS) che la piattaforma paga a parte, via
 * releaseRiderPayout. Prima era la spedizione stessa, e li' stava il guasto:
 * sopra i 30 euro la spedizione e' zero, quindi il fattorino non veniva pagato.
 * Adesso il compenso e' coperto dalla fee di consegna, che vale quanto lui.
 * Col codice «Spedizione gratuita» (27/10/2026) la fee scende, ma mai sotto
 * compenso meno commissione (`prezziDelCarrello`): netto + compenso restano
 * dentro l'addebito, che e' quello da cui partono i due bonifici.
 *
 * Invariante: sellerPayout + applicationFee + deliveryFee + shipping === total + scontoMyCity
 *
 * 5/12/2026 (R14-006) — LO SCONTO DI MYCITY NON È DEL NEGOZIO: IL CONTO LO SA FARE.
 * `totalCents` arriva già scontato (lib/ordini/prezzi.ts). Con `scontoMyCityCents` (la quota del
 * codice sconto di QUESTO ordine, `PrezzoDiGruppo.couponPortionCents`) la base torna il prezzo dei
 * prodotti prima dello sconto di MyCity: 20 € di pane con 5 € di codice → commissione 2 €, negozio
 * 18 € (e non 13,50 €). Gli sconti che fa il negozio stanno già nel prezzo dei suoi prodotti
 * (`subtotalCents` del gruppo) e restano suoi; il credito MyCity non entra mai (i contanti passano
 * il lordo prima del credito); lo sconto del ritiro (oggi 0%) qui non entra.
 *
 * Le due strade (lib/stripe/webhook/ordini.ts, app/api/orders/cod/route.ts) NON lo passano ancora:
 * con lo sconto a carico di MyCity la quota del negozio supera quello che il cliente ha pagato, e
 * oggi tre cose fuori da qui lo rifiutano o lo sbagliano:
 *   · carta: il bonifico al negozio parte con `source_transaction` (lib/stripe/payout.ts), e Stripe
 *     non versa da un addebito più di quanto ha incassato (18 € al negozio + 3 € al fattorino su
 *     18 € pagati): la differenza va versata dal saldo della piattaforma;
 *   · contanti: il paletto `orders_payout_venditore_sensato` (migrazione 146) vuole la quota del
 *     negozio non oltre il totale lordo pagato dal cliente (col ritiro: 18 € su 15 € pagati), e l'ordine non nasce;
 *   · ritiro pagato al banco: il bonifico del lunedì (`segna_bonifico_manuale`, migrazione 916, e
 *     app/admin/payouts/page.tsx) conta «credito − commissione» e lo sconto non lo restituisce.
 * Finché non ci sono, i codici restano spenti (CODICI_SCONTO_IN_CASSA) e la porta la tiene
 * tests/unit/onda3-r13-001-chi-paga-lo-sconto.test.ts. Prova: tests/unit/riparazione-r14-sconto-mycity.test.ts.
 */
export function computeOrderSplit(args: {
  totalCents: number;
  deliveryFeeCents: number;
  shippingCents: number;
  /** La quota del codice sconto di MyCity su questo ordine: la paga MyCity, non il negozio. */
  scontoMyCityCents?: number;
}): { subtotalCents: number; applicationFeeCents: number; sellerPayoutCents: number } {
  const { totalCents, deliveryFeeCents, shippingCents } = args;
  const scontoMyCityCents = Number.isFinite(args.scontoMyCityCents) ? Math.max(0, args.scontoMyCityCents as number) : 0;
  const subtotalCents = Math.max(0, totalCents - deliveryFeeCents - shippingCents) + scontoMyCityCents;
  const applicationFeeCents = computeApplicationFeeCents(subtotalCents);
  const sellerPayoutCents = Math.max(0, subtotalCents - applicationFeeCents);
  return { subtotalCents, applicationFeeCents, sellerPayoutCents };
}

/**
 * Netto del venditore per UN ordine. Scorciatoia su computeOrderSplit, mantenuta
 * per compatibilità con i chiamanti/test esistenti.
 */
export function computeSellerPayoutCents(args: {
  totalCents: number;
  deliveryFeeCents: number;
  shippingCents: number;
}): number {
  return computeOrderSplit(args).sellerPayoutCents;
}
