/**
 * Abbonamento del venditore: attivazione, cambi di stato, fattura non pagata.
 *
 * #12 — Perché sta qui e non in `app/api/stripe/webhook/route.ts`.
 *
 * Quel file era uno solo, da mille righe, con dentro otto mestieri senza
 * rapporto fra loro: creazione ordini, buoni regalo, spazi sponsorizzati,
 * abbonamenti, rimborsi, contestazioni, storni, esiti dei pagamenti. Ogni
 * modifica ai buoni regalo si portava dietro il rischio di toccare la
 * creazione degli ordini, perché stavano nello stesso file e la revisione
 * mostrava un diff dentro un blocco da mille righe. È la strada su cui
 * passano tutti i soldi del marketplace: è l'ultimo posto dove si vuole una
 * revisione difficile da leggere.
 *
 * Nessuna logica è cambiata in questo spostamento: le prove esistenti sul
 * webhook sono la dimostrazione che non si è rotto niente.
 */
import { PERCORSO_ABBONAMENTO } from '@/lib/agenzia/indirizzi-servizi';
import type Stripe from 'stripe';
import { getStripe } from '@/lib/stripe/client';
import { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { PREZZO_ABBONAMENTO_MESE } from '@/app/seller/earnings/commissione';
import { scritturaFacoltativa, scritturaObbligatoria } from './esito';
import { KIND_SERVIZI } from './tipi-abbonamento';

/**
 * 28/11/2026 (onda3 R17-006) — GLI AVVISI DELL'ABBONAMENTO SONO AVVISI DI SERVIZIO, NON D'ORDINE.
 *
 * Si scrivevano con `category: 'order'`, e il giro delle notifiche push tratta 'order' come
 * «Aggiornamenti ordini» (`vuole_notifica`, migrazione 115): il negoziante che spegneva gli
 * aggiornamenti d'ordine non riceveva più nemmeno «Pagamento abbonamento non riuscito», l'avviso
 * che gli dice che fra poco la vetrina si ferma. 'system' è la categoria degli avvisi di servizio,
 * che non si spengono: abbonamento attivo, pagamento rifiutato, due abbonamenti.
 */
const CATEGORIA_DEGLI_AVVISI_DELL_ABBONAMENTO = 'system';

/** Mappa lo stato Stripe della subscription sul nostro enum profili. */
export function mapSubscriptionStatus(status: Stripe.Subscription.Status): 'active' | 'past_due' | 'canceled' {
  switch (status) {
    case 'active':
    case 'trialing':
      return 'active';
    case 'past_due':
    case 'unpaid':
    case 'incomplete':
      return 'past_due';
    default: // canceled, incomplete_expired
      return 'canceled';
  }
}

/**
 * 16/10/2026 (quinto riesame del lotto) — L'AVVISO VECCHIO NON RISCRIVE LO STATO NUOVO.
 *
 * Gli avvisi degli abbonamenti scrivevano lo stato che portavano dentro. Da
 * quando una scrittura caduta fa riprovare Stripe (R81), un avviso vecchio può
 * arrivare DOPO uno nuovo. Un caso: alle 10:00 arriva «in ritardo» e la
 * scrittura va in timeout; alle 10:30 il negozio aggiorna la carta e arriva
 * «attivo», che passa; alle 11:00 Stripe riprova l'avviso delle 10:00 e il
 * negozio che ha pagato torna «in ritardo di pagamento» fino al rinnovo dopo.
 * Al contrario, un pagamento dell'abbonamento riprovato dopo la disdetta lo
 * rimetteva «attivo».
 *
 * Adesso i tre gestori chiedono a Stripe com'è l'abbonamento in questo momento
 * e scrivono quello: l'ordine in cui arrivano gli avvisi non conta più.
 */
export async function statoDaStripe(
  subscriptionId: string,
): Promise<{ subscription_status: 'active' | 'past_due' | 'canceled'; subscription_renews_at: string | null }> {
  const attuale = await getStripe().subscriptions.retrieve(subscriptionId);
  return {
    subscription_status: mapSubscriptionStatus(attuale.status),
    subscription_renews_at: attuale.current_period_end ? new Date(attuale.current_period_end * 1000).toISOString() : null,
  };
}

/**
 * L'abbonamento per cui è stata fatta la fattura. Stripe lo scrive in
 * `invoice.subscription` fino alla versione 2024-06-20 delle sue risposte, e in
 * `invoice.parent.subscription_details.subscription` da quelle più nuove: gli
 * avvisi arrivano nella versione impostata sul cruscotto, non in quella del
 * codice, quindi si guardano tutti e due.
 */
export function abbonamentoDellaFattura(invoice: Stripe.Invoice): string | null {
  const diretto = (invoice as { subscription?: string | { id?: string } | null }).subscription;
  const dalGenitore = (invoice as { parent?: { subscription_details?: { subscription?: string | { id?: string } | null } | null } | null })
    .parent?.subscription_details?.subscription;
  for (const s of [diretto, dalGenitore]) {
    if (typeof s === 'string' && s) return s;
    if (s && typeof s === 'object' && s.id) return s.id;
  }
  return null;
}

/** L'abbonamento salvato sul profilo del negozio di quel cliente Stripe, se c'è. */
async function abbonamentoDelNegozio(customerId: string): Promise<string | null> {
  const { data, error } = await getAdminSupabase()
    .from('profiles')
    .select('stripe_subscription_id')
    .eq('stripe_customer_id', customerId);
  // Una lettura caduta non è «nessun abbonamento»: Stripe riprova.
  if (error) throw new Error(`[stripe] abbonamento del negozio non letto: ${error.message}`);
  const riga = ((data ?? []) as Array<{ stripe_subscription_id?: string | null }>).find((r) => !!r.stripe_subscription_id);
  return riga?.stripe_subscription_id ?? null;
}

/**
 * Checkout abbonamento venditore riuscito (mode=subscription). Salva i
 * riferimenti Stripe Customer/Subscription sul profilo e attiva l'abbonamento.
 * Idempotente: una re-delivery riscrive gli stessi valori.
 */
export async function handleSellerSubscription(session: Stripe.Checkout.Session) {
  const admin = getAdminSupabase();
  const sellerId = session.metadata?.seller_id || null;
  const customerId = typeof session.customer === 'string' ? session.customer : (session.customer?.id ?? null);
  const subscriptionId = typeof session.subscription === 'string'
    ? session.subscription
    : (session.subscription?.id ?? null);

  if (!sellerId || !subscriptionId) {
    logger.error('[stripe] seller_subscription metadata incompleti', { sessionId: session.id });
    throw new Error(`abbonamento con dati incompleti (sessione ${session.id})`);
  }

  // 16/10/2026 (quinto riesame del lotto) — Lo stato si rilegge da Stripe
  // adesso, non si scrive «attivo» a occhi chiusi: se questo avviso è un
  // ritentativo arrivato dopo la disdetta, l'abbonamento è già cancellato e
  // «attivo» sarebbe una bugia (vedi `statoDaStripe`). Se Stripe non risponde,
  // si lancia e Stripe riprova: meglio qualche minuto di ritardo che uno stato inventato.
  const { subscription_status: stato, subscription_renews_at: renewsAt } = await statoDaStripe(subscriptionId);

  // R33-008 — DUE SCHEDE, DUE ABBONAMENTI: IL SECONDO NON LASCIA ORFANO IL PRIMO.
  // Se il profilo ha già un ALTRO abbonamento ancora in corso su Stripe, scriverci sopra
  // il nuovo staccava il primo dal sito: pagato ogni mese, e i suoi cambi di stato non
  // trovavano più il negozio. Adesso il primo resta sul profilo (salvo che sia in ritardo
  // di pagamento e il nuovo sia pagato: allora resta il nuovo). Niente si annulla da solo:
  // il negozio riceve l'avviso che c'è un abbonamento in più e lo disdice da «Gestisci
  // abbonamento» (la cassa usa un solo cliente Stripe per negozio, quindi il portale li
  // mostra tutti e due); il rimborso del doppione resta una decisione a mano.
  const { data: giaSalvato, error: erroreLettura } = await admin
    .from('profiles')
    .select('stripe_subscription_id')
    .eq('id', sellerId)
    .maybeSingle();
  // Una lettura caduta non vale «nessun abbonamento»: Stripe riprova.
  if (erroreLettura) throw new Error(`[stripe] abbonamento del negozio non letto: ${erroreLettura.message}`);
  const precedente = (giaSalvato as { stripe_subscription_id?: string | null } | null)?.stripe_subscription_id ?? null;
  if (precedente && precedente !== subscriptionId) {
    let statoPrecedente: 'active' | 'past_due' | 'canceled' | null = null;
    try {
      statoPrecedente = (await statoDaStripe(precedente)).subscription_status;
    } catch (err) {
      // Stripe non sa dire com'è il precedente: si attiva il nuovo, pagato, e l'admin guarda.
      logger.error('[stripe] abbonamento precedente non letto: si attiva il nuovo, controlla a mano il precedente', {
        sellerId, precedente, nuovo: subscriptionId, sessionId: session.id, err,
      });
    }
    if (statoPrecedente !== null && statoPrecedente !== 'canceled') {
      const tieniIlNuovo = statoPrecedente === 'past_due' && stato === 'active';
      logger.error('[stripe] abbonamento doppio sullo stesso negozio: niente annullato, il doppione va disdetto e rimborsato a mano', {
        sellerId, precedente, nuovo: subscriptionId, tenuto: tieniIlNuovo ? subscriptionId : precedente, sessionId: session.id,
      });
      if (stato !== 'canceled') {
        scritturaFacoltativa(
          await admin.from('notifications').insert({
            category: CATEGORIA_DEGLI_AVVISI_DELL_ABBONAMENTO,
            user_id: sellerId,
            title: '⚠️ Hai due abbonamenti',
            body: `Risultano due abbonamenti venditore (${PREZZO_ABBONAMENTO_MESE}/mese). Disdici quello in più da «Gestisci abbonamento» e scrivici per il rimborso.`,
            link: '/seller/dashboard',
          }),
          'avviso abbonamento doppio',
        );
      }
      if (!tieniIlNuovo) return;
    }
  }

  // R81 — Il negozio ha pagato 50 €: se l'attivazione non si scrive, Stripe
  // deve riprovare. Prima il gestore finiva «bene» e l'abbonamento pagato
  // restava spento. Riscrivere gli stessi valori a ogni tentativo è innocuo.
  scritturaObbligatoria(
    await admin
      .from('profiles')
      .update({
        stripe_customer_id: customerId,
        stripe_subscription_id: subscriptionId,
        subscription_status: stato,
        subscription_renews_at: renewsAt,
      })
      .eq('id', sellerId),
    'attivazione abbonamento venditore',
  );
  // Un ritentativo vecchio su un abbonamento che non è più attivo: niente «grazie, è attivo».
  if (stato !== 'active') return;

  // Avviso di contorno: l'abbonamento è già attivo, una campanella mancata non
  // vale un nuovo giro di Stripe.
  scritturaFacoltativa(
    await admin.from('notifications').insert({
      // #33 — la categoria decide se la persona vuole ancora ricevere
      // questo tipo di avviso: senza, gli interruttori non spegnevano niente.
      category: CATEGORIA_DEGLI_AVVISI_DELL_ABBONAMENTO,
      user_id: sellerId,
      title: '✅ Abbonamento attivo',
      body: `Il tuo abbonamento venditore (${PREZZO_ABBONAMENTO_MESE}/mese) è attivo. Grazie!`,
      link: '/seller/dashboard',
    }),
    'avviso abbonamento attivo',
  );
}

/**
 * customer.subscription.updated / .deleted → sincronizza subscription_status e
 * subscription_renews_at sul profilo del venditore (lookup per subscription id).
 */
export async function handleSubscriptionChanged(sub: Stripe.Subscription) {
  const admin = getAdminSupabase();
  // 24/11/2026 — L'abbonamento dei servizi (MyCity tramite SDG) vive nella sua tabella, mai sul profilo.
  if (sub.metadata?.kind === KIND_SERVIZI) {
    const adesso = await statoDaStripe(sub.id);
    scritturaObbligatoria(
      await admin
        .from('abbonamenti_servizi')
        .update({ stato: adesso.subscription_status, rinnovo_il: adesso.subscription_renews_at, aggiornato_il: new Date().toISOString() })
        .eq('stripe_subscription_id', sub.id),
      'stato abbonamento dei servizi',
    );
    return;
  }
  // Lo stato di ADESSO, non la fotografia dentro l'avviso (vedi `statoDaStripe`).
  scritturaObbligatoria(
    await admin
      .from('profiles')
      .update(await statoDaStripe(sub.id))
      .eq('stripe_subscription_id', sub.id),
    'stato abbonamento venditore',
  );
}

/**
 * invoice.payment_failed → la carta del venditore è stata rifiutata: marca
 * l'abbonamento past_due (lookup per customer id) e avvisa il venditore.
 */
export async function handleInvoicePaymentFailed(invoice: Stripe.Invoice) {
  const customerId = typeof invoice.customer === 'string' ? invoice.customer : (invoice.customer?.id ?? null);
  if (!customerId) return;
  // 24/11/2026 — Prima si guarda se è un abbonamento dei servizi: in quel caso la vetrina non si tocca.
  if (await fatturaServiziRifiutata(abbonamentoDellaFattura(invoice))) return;
  const admin = getAdminSupabase();
  // 16/10/2026 (quinto riesame del lotto) — La fattura rifiutata può essere un
  // ritentativo di Stripe arrivato dopo che il negozio ha già pagato: si chiede
  // a Stripe com'è l'abbonamento adesso, e se non è più in ritardo non si
  // scrive niente e non si avvisa (vedi `statoDaStripe`).
  const subscriptionId = abbonamentoDellaFattura(invoice) ?? (await abbonamentoDelNegozio(customerId));
  if (subscriptionId) {
    const adesso = await statoDaStripe(subscriptionId);
    if (adesso.subscription_status !== 'past_due') {
      logger.info('[stripe] fattura rifiutata, ma l abbonamento oggi non è in ritardo: niente da scrivere', {
        invoiceId: invoice.id, subscriptionId, stato: adesso.subscription_status,
      });
      return;
    }
  }
  // R81 — Se la scrittura falliva, `rows` restava vuoto e il gestore lo
  // leggeva come «nessun negozio da avvisare»: abbonamento ancora «attivo» su
  // una carta rifiutata, e Stripe non riprovava.
  const { data: rows } = scritturaObbligatoria(
    await admin
      .from('profiles')
      .update({ subscription_status: 'past_due' })
      .eq('stripe_customer_id', customerId)
      .select('id'),
    'abbonamento in ritardo di pagamento',
  );
  for (const r of rows ?? []) {
    scritturaFacoltativa(
      await admin.from('notifications').insert({
        // #33 — la categoria decide se la persona vuole ancora ricevere
        // questo tipo di avviso: senza, gli interruttori non spegnevano niente.
        category: CATEGORIA_DEGLI_AVVISI_DELL_ABBONAMENTO,
        user_id: r.id,
        title: '⚠️ Pagamento abbonamento non riuscito',
        body: 'Non siamo riusciti ad addebitare l’abbonamento mensile. Aggiorna il metodo di pagamento.',
        link: '/seller/dashboard',
      }),
      'avviso pagamento abbonamento non riuscito',
    );
  }
}

/**
 * 24/11/2026 — Una fattura rifiutata di un abbonamento dei servizi: lo segna in ritardo nella sua
 * tabella e avvisa il negozio, e risponde `true`. Risponde `false` se non è dei servizi (o la
 * tabella non c'è ancora, migrazione 706): allora decide il gestore della vetrina, come prima.
 */
export async function fatturaServiziRifiutata(subscriptionId: string | null): Promise<boolean> {
  if (!subscriptionId) return false;
  const admin = getAdminSupabase();
  const { data, error } = await admin
    .from('abbonamenti_servizi')
    .select('seller_id, fascia')
    .eq('stripe_subscription_id', subscriptionId)
    .maybeSingle();
  if (error && ['42P01', 'PGRST205'].includes(String(error.code))) return false;
  if (error) throw new Error(`[stripe] abbonamento dei servizi non letto: ${error.message}`);
  if (!data) return false;
  const adesso = await statoDaStripe(subscriptionId);
  if (adesso.subscription_status !== 'past_due') return true; // già pagato nel frattempo: niente da dire
  scritturaObbligatoria(
    await admin.from('abbonamenti_servizi').update({ stato: 'past_due', aggiornato_il: new Date().toISOString() }).eq('stripe_subscription_id', subscriptionId),
    'abbonamento dei servizi in ritardo',
  );
  scritturaFacoltativa(
    await admin.from('notifications').insert({
      category: CATEGORIA_DEGLI_AVVISI_DELL_ABBONAMENTO,
      user_id: (data as { seller_id: string }).seller_id,
      title: '⚠️ Pagamento dell’abbonamento non riuscito',
      body: 'Non siamo riusciti ad addebitare l’abbonamento dei servizi di questo mese. Scrivici dall’Aiuto e lo sistemiamo insieme.',
      link: PERCORSO_ABBONAMENTO,
    }),
    'avviso pagamento abbonamento servizi non riuscito',
  );
  return true;
}

