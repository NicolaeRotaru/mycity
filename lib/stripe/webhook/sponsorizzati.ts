/**
 * Spazi sponsorizzati comprati dai venditori.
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
import type Stripe from 'stripe';
import { getStripe } from '@/lib/stripe/client';
import { getAdminSupabase } from '@/lib/supabase/server';
import { giornoLocale } from '@/lib/tempo/giorno-locale';
import { logger } from '@/lib/logger';
import { notifyAdmins } from './comune';
import { scritturaFacoltativa } from './esito';

/**
 * 16/11/2026 (R28-016) — LA SPONSORIZZAZIONE RIMBORSATA O CONTESTATA IN BANCA SI SPEGNE.
 *
 * Il pagamento di una sponsorizzazione non ha ordini: il rimborso pieno e la contestazione passavano
 * dai rami «senza ordini» dei gestori (rimborsi.ts, dispute.ts), che guardavano solo i buoni regalo.
 * La vetrina restava «In primo piano» fino all'ultimo giorno anche coi soldi tornati al negozio o
 * ripresi dalla banca. La sponsorizzazione si riconosce dalla sua sessione di cassa
 * (`stripe_session_id`), che Stripe ritrova dal pagamento. Come il buono regalo, si spegne subito: il
 * rimborso pieno la chiude ('ended'); la contestazione vera la mette in pausa ('paused') e lo dice
 * agli amministratori, che la riaccendono da /admin/sponsored se la contestazione è vinta. La
 * scrittura tocca solo le righe ancora accese: ripetuta, non trova più niente da spegnere.
 * Torna vero se il pagamento era quello di una sponsorizzazione.
 */
export async function spegniLaSponsorizzazioneDelPagamento(
  paymentIntent: string,
  perche: 'rimborsata' | 'contestata',
  contestazione: string | null = null,
): Promise<boolean> {
  const { data: sessioni } = await getStripe().checkout.sessions.list({ payment_intent: paymentIntent, limit: 1 });
  const sessione = sessioni?.[0]?.id;
  if (!sessione) return false;
  const admin = getAdminSupabase();
  const { data, error } = await admin
    .from('sponsored_listings')
    .update({ status: perche === 'rimborsata' ? 'ended' : 'paused' })
    .eq('stripe_session_id', sessione)
    .in('status', perche === 'rimborsata' ? ['active', 'paused'] : ['active'])
    .select('id');
  // Una scrittura caduta lancia: Stripe riprova l'avviso.
  if (error) throw new Error(`[stripe] sponsorizzazione del pagamento ${paymentIntent} non spenta: ${error.message}`);
  const spente = ((data ?? []) as Array<{ id: string }>).map((r) => r.id);
  if (spente.length === 0) return true;
  logger.warn('[stripe] sponsorizzazione spenta: il suo pagamento è tornato indietro', { paymentIntent, perche, spente });
  if (perche === 'contestata') {
    await notifyAdmins(
      'Sponsorizzazione in pausa per una contestazione',
      `Il pagamento della sponsorizzazione ${spente.join(', ')} è contestato in banca${contestazione ? ` (${contestazione})` : ''}: ` +
        "la sponsorizzazione è in pausa. Se la contestazione è vinta, va riaccesa a mano da /admin/sponsored.",
      '/admin/sponsored',
      { unaVoltaPer: `sponsorizzazione-contestata:${paymentIntent}` },
    );
  }
  return true;
}

/**
 * Pagamento sponsorizzazione riuscito → crea la `sponsored_listing` attiva
 * (server-side, service role). Idempotente sullo stripe_session_id.
 */
export async function handleSponsoredPurchase(session: Stripe.Checkout.Session) {
  const admin = getAdminSupabase();
  const m = session.metadata ?? {};
  const sellerId = m.seller_id || null;
  const productId = m.product_id || null;
  const days = parseInt(m.days ?? '0', 10);
  const placement = m.placement || 'search_top';
  const amountCents = parseInt(m.amount_cents ?? '0', 10);

  if (!sellerId || !productId || !Number.isFinite(days) || days <= 0) {
    logger.error('[stripe] sponsored metadata incompleti', { sessionId: session.id });
    throw new Error(`sponsorizzazione con dati incompleti (sessione ${session.id})`);
  }

  /**
   * 6/9/2026 — LA VETRINA COMPRATA DI NOTTE PARTIVA DAL GIORNO PRIMA.
   *
   * `toISOString()` dà il giorno di Greenwich. Fra mezzanotte e le due di
   * notte (l'una d'inverno) a Piacenza è già domani e a Greenwich è ancora
   * ieri: chi comprava sette giorni di vetrina alle 00:30 se li vedeva
   * scritti come iniziati il giorno prima, e finiti un giorno prima del
   * dovuto. Poco denaro, ma è il torto che il negoziante nota e racconta.
   *
   * `giornoLocale()` è la stessa funzione con cui si quadra la cassa del
   * fattorino (lib/tempo/giorno-locale.ts): la giornata è una sola per tutti.
   */
  // 12/11/2026 (R12-019) — LA SETTIMANA DURAVA OTTO GIORNI. La vetrina conta
  // entrambi gli estremi (`start_date <= oggi <= end_date`, lib/queries/fasce-prodotti.ts):
  // con la fine a «oggi + 7» lunedì 16 durava fino a lunedì 23 compreso, otto
  // giorni di calendario per una settimana venduta. Ora l'ultimo giorno è
  // «oggi + (giorni − 1)»: 16 → 22. L'avviso «fino al …» usa la stessa data.
  // Collaudo del 12/11 — i giorni si contano sul calendario, non in millisecondi:
  // a cavallo del cambio d'ora «+ 6 × 24 ore» dava 6 o 8 giorni di vetrina.
  const oggi = new Date();
  const startStr = giornoLocale(oggi);
  const [anno, mese, giorno] = startStr.split('-').map(Number);
  const endStr = new Date(Date.UTC(anno, mese - 1, giorno + days - 1)).toISOString().slice(0, 10);

  /**
   * E LA SPESA È QUELLA CHE STRIPE HA DAVVERO INCASSATO.
   *
   * `amount_cents` arriva dai metadati della sessione, cioè da quello che
   * avevamo chiesto; `amount_total` è quello che è entrato in cassa. Se i due
   * divergono — un prezzo cambiato mentre la cassa era aperta, un buono
   * applicato da Stripe — il rendiconto della sponsorizzazione racconterebbe
   * una cifra che nessuno ha pagato. Comanda la cassa; i metadati restano
   * come ripiego se Stripe non manda il totale, e la differenza resta scritta.
   */
  const incassato = typeof session.amount_total === 'number' ? session.amount_total : null;
  const speso = incassato ?? amountCents;
  if (incassato !== null && incassato !== amountCents) {
    logger.warn('[stripe] sponsorizzazione: importo incassato diverso dai metadati', {
      sessionId: session.id, incassato, metadati: amountCents,
    });
  }
  const perDay = days > 0 ? Math.round(speso / days) : speso;

  const { error } = await admin.from('sponsored_listings').insert({
    product_id: productId,
    seller_id: sellerId,
    placement,
    category_slug: null,
    start_date: startStr,
    end_date: endStr,
    daily_budget_cents: perDay,
    spent_cents: speso,
    status: 'active',
    stripe_session_id: session.id,
  });

  if (error) {
    if (error.code === '23505') {
      logger.info('[stripe] sponsored già creata per questa sessione, skip', { sessionId: session.id });
      return;
    }
    logger.error(error, { context: 'stripe-sponsored-insert', sessionId: session.id });
    throw new Error(`sponsorizzazione non creata (sessione ${session.id}): ${error.message}`);
  }

  // Avviso di contorno (R81): la sponsorizzazione è già attiva.
  scritturaFacoltativa(
    await admin.from('notifications').insert({
      // #33 — la categoria decide se la persona vuole ancora ricevere
      // questo tipo di avviso: senza, gli interruttori non spegnevano niente.
      // 28/11/2026 (onda 3, CUC-R17-006) — 'system', non 'order': non è un aggiornamento d'ordine, e
      // chi spegne gli aggiornamenti d'ordine non deve perdere la conferma di una sponsorizzazione pagata.
      category: 'system',
      user_id: sellerId,
      title: 'Sponsorizzazione attiva',
      body: `Il tuo prodotto è "In primo piano" nella ricerca fino al ${endStr}.`,
      link: '/seller/promote',
    }),
    'avviso sponsorizzazione attiva',
  );
}
