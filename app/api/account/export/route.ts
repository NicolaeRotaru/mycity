import { NextResponse } from 'next/server';
import { schedaComeLaVedeIlNegozio } from '@/lib/agenzia/scheda-del-negozio';
import { leggiAnalisiCanali } from '@/lib/agenzia/analisi';
import { getAdminSupabase } from '@/lib/supabase/server';
import { withAuthRateLimit } from '@/lib/api/middleware';
import { sullaPortaDeiDiritti } from '@/lib/privacy/porta-dei-diritti';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';

/**
 * 5/11/2026 — Trentatré tabelle si leggevano intere, senza nessun tetto: su un cliente
 * storico (o un negozio con anni di ordini) la richiesta poteva non finire dentro il tempo
 * della funzione. Ogni sezione si legge fino a questo numero di righe; se ci arriva, il file
 * lo dice in «sezioni_al_tetto» e si dichiara incompleto, invece di spacciarsi per intero.
 */
const TETTO_PER_SEZIONE = 5000;

/**
 * 12/11/2026 (R02-004) — IL DATABASE NE DÀ MILLE PER VOLTA.
 * Ogni sezione chiedeva `.limit(5000)`, ma l'interfaccia del database restituisce al massimo
 * `max_rows` righe (1000, supabase/config.toml): il file si fermava a mille e si diceva completo,
 * perché il controllo «righe ≥ 5000» non scattava mai. Adesso si legge a finestre di mille fino
 * al tetto, e «al tetto» vuol dire che dopo il tetto c'è davvero almeno un'altra riga.
 */
const FINESTRA = 1000;
// Le finestre sono richieste separate (OFFSET): senza un ordine stabile Postgres può restituire le
// righe in un ordine diverso da una richiesta all'altra, con doppioni o buchi fra un blocco e
// l'altro. Ogni sezione si legge quindi ordinata per la sua chiave (id, o la chiave vera della
// tabella quando non ha un id).

/** Una risposta di Supabase ridotta all'osso: i dati, l'eventuale guasto e se si è fermata al tetto. */
type Lettura = { data: unknown; error: unknown; alTetto?: boolean };

/**
 * 10/12/2026 — Una tabella che la sua migrazione non ha ancora creato (42P01 da Postgres, PGRST205 da PostgREST):
 * lì non c'è niente della persona, e l'elenco vuoto è la verità. Ogni altro guasto resta un guasto.
 */
const vuotaSeNonCeAncora = (l: Lettura): Lettura =>
  ['42P01', 'PGRST205'].includes(String((l.error as { code?: unknown } | null)?.code)) ? { data: [], error: null, alTetto: false } : l;

async function tutta(
  chiedi: (da: number, a: number) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<Lettura> {
  const righe: unknown[] = [];
  for (let da = 0; da < TETTO_PER_SEZIONE; da += FINESTRA) {
    const a = Math.min(da + FINESTRA, TETTO_PER_SEZIONE) - 1;
    const { data, error } = await chiedi(da, a);
    if (error) return { data: null, error };
    const blocco = Array.isArray(data) ? data : [];
    righe.push(...blocco);
    if (blocco.length < a - da + 1) return { data: righe, error: null, alTetto: false };
  }
  // Mille per mille fino al tetto: c'è qualcosa dopo?
  const dopo = await chiedi(TETTO_PER_SEZIONE, TETTO_PER_SEZIONE);
  if (dopo.error) return { data: righe, error: null, alTetto: true };
  return { data: righe, error: null, alTetto: Array.isArray(dopo.data) && dopo.data.length > 0 };
}

/**
 * 27/10/2026 — Senza la chiave di servizio «Servizio non configurato» lasciava la persona
 * davanti a un muro: il diritto alla portabilità resta, cambia solo la strada (503 con la
 * strada a mano). Prima chi sei (`withAuth`, 401 se nessuno), poi la chiave. Prova:
 * tests/unit/prima-chi-sei-poi-la-chiave-sulle-porte-dei-diritti.test.ts
 *
 * R23-002 (13/11/2026) — La risposta senza chiave stava copiata qui e nella cancellazione, e le
 * copie si erano separate: questa riga d'errore non diceva chi aveva chiesto. Adesso è una sola
 * (lib/privacy/porta-dei-diritti.ts), e nella porta non c'è più il `catch` sulla chiave che
 * non scattava mai: la chiave l'ha già chiesta `withAuth`.
 */
const SENZA_CHIAVE = sullaPortaDeiDiritti('[account-export] esportazione automatica spenta', 'Scaricare i tuoi dati');

/**
 * GDPR Art. 20 — Portabilità dei dati.
 *
 * Esporta in JSON tutti i dati personali dell'utente corrente:
 *  - profilo
 *  - indirizzi salvati
 *  - ordini (come buyer)
 *  - ordini venduti (come seller, se applicabile)
 *  - ordini consegnati (come rider, se applicabile)
 *  - recensioni lasciate (prodotti, store, rider)
 *  - preferiti
 *  - referral (sia come referrer sia come referred)
 *  - notifiche
 *
 * Restituisce un file `mycity-data-{userId}-{date}.json` scaricabile.
 *
 * Onestà: se una sezione non si riesce a leggere, il file NON la spaccia per
 * vuota — vale `null`, compare in `letture_fallite`, `export_completo` diventa
 * false e il nome del file finisce in `-INCOMPLETO`.
 *
 * Sicurezza: richiede Bearer token; userId derivato dal token.
 */
// 026 — Nessun freno su una rotta che legge diecimila righe e le impacchetta in
// memoria: bastava un ciclo per tenere occupata l'istanza. Esportare i propri
// dati è un diritto, e come tutti i diritti si esercita qualche volta, non
// trecento al minuto. Tre al giorno.
const scarica = withAuthRateLimit(
  { name: 'account-export', max: 3, windowMs: 24 * 60 * 60_000, ...SENZA_CHIAVE },
  async ({ user }): Promise<NextResponse> => {
  const userId = user.id;
  const userEmail = user.email ?? null;

  const admin = getAdminSupabase();

  // Query parallele
  const [
    profile,
    addresses,
    ordersAsBuyer,
    ordersAsSeller,
    ordersAsRider,
    productReviews,
    storeReviews,
    riderReviews,
    favorites,
    referralsOut,
    referralsIn,
    notifications,
    conversations,
    chatMessages,
    contactMessages,
    activityEvents,
    recentlyViewed,
    productViews,
    pushSubscriptions,
    newsletter,
    returns,
    disputes,
    consents,
  ] = await Promise.all([
    admin.from('profiles').select('*').eq('id', userId).single(),
    tutta((da, a) => admin.from('user_addresses').select('*').eq('user_id', userId).order('id').range(da, a)),
    tutta((da, a) => admin.from('orders').select('*, order_items(*)').eq('user_id', userId).order('id').range(da, a)),
    tutta((da, a) => admin.from('orders').select('id, created_at, total_price, delivery_status').eq('seller_id', userId).order('id').range(da, a)),
    tutta((da, a) => admin.from('orders').select('id, created_at, delivered_at, shipping_cost').eq('rider_id', userId).order('id').range(da, a)),
    tutta((da, a) => admin.from('reviews').select('*').eq('user_id', userId).order('id').range(da, a)),
    // 🟡-13: store_reviews/rider_reviews usano user_id (non reviewer_id): prima
    // l'export interrogava una colonna inesistente e ometteva queste recensioni.
    tutta((da, a) => admin.from('store_reviews').select('*').eq('user_id', userId).order('id').range(da, a)),
    tutta((da, a) => admin.from('rider_reviews').select('*').eq('user_id', userId).order('id').range(da, a)),
    tutta((da, a) => admin.from('favorites').select('*').eq('user_id', userId).order('product_id').range(da, a)),
    tutta((da, a) => admin.from('referrals').select('*').eq('referrer_id', userId).order('id').range(da, a)),
    tutta((da, a) => admin.from('referrals').select('*').eq('referred_id', userId).order('id').range(da, a)),
    tutta((da, a) => admin.from('notifications').select('*').eq('user_id', userId).order('id').range(da, a)),
    // 🟡-13: chat e contact form fanno parte dei dati personali (Art. 15/20).
    tutta((da, a) => admin.from('conversations').select('*').or(`buyer_id.eq.${userId},seller_id.eq.${userId}`).order('id').range(da, a)),
    tutta((da, a) => admin.from('messages').select('*').eq('sender_id', userId).order('id').range(da, a)),
    tutta((da, a) => admin.from('contact_messages').select('*').eq('user_id', userId).order('id').range(da, a)),
    // Mancavano all'appello, e sono i dati con cui una persona viene profilata:
    // il registro delle azioni (con indirizzo di rete e browser), le cose
    // guardate, i dispositivi registrati per le notifiche, l'iscrizione alle
    // novità, i resi, le contestazioni e lo storico dei consensi.
    tutta((da, a) => admin.from('activity_events').select('*').or(`user_id.eq.${userId},actor_id.eq.${userId}`).order('id').range(da, a)),
    tutta((da, a) => admin.from('recently_viewed').select('*').eq('user_id', userId).order('product_id').range(da, a)),
    tutta((da, a) => admin.from('product_views').select('*').eq('user_id', userId).order('id').range(da, a)),
    tutta((da, a) => admin.from('push_subscriptions').select('*').eq('user_id', userId).order('id').range(da, a)),
    tutta((da, a) => admin.from('newsletter_subscribers').select('*').eq('email', userEmail ?? '').order('id').range(da, a)),
    tutta((da, a) => admin.from('returns').select('*').eq('buyer_id', userId).order('id').range(da, a)),
    tutta((da, a) => admin.from('disputes').select('*').or(`opener_id.eq.${userId},against_id.eq.${userId}`).order('id').range(da, a)),
    tutta((da, a) => admin.from('consent_log').select('*').eq('user_id', userId).order('id').range(da, a)),
  ]);

  /**
   * 6/9/2026 — L'EXPORT SALTAVA VENTICINQUE TABELLE.
   *
   * L'elenco delle tabelle viveva scritto a mano qui dentro e si aggiornava
   * solo quando qualcuno se ne ricordava — i commenti «🟡-13» e «mancavano
   * all'appello» qui sopra sono la prova che è già successo due volte. Ogni
   * tabella nuova nasceva fuori dall'export: restavano fuori il credito del
   * portafoglio, i punti fedeltà, i buoni regalo comprati, le domande scritte
   * sui prodotti e perfino gli SOS del fattorino.
   *
   * Chi chiede «i miei dati» e non ci trova il proprio credito ha in mano una
   * risposta incompleta a una richiesta fatta per legge (art. 15 e 20).
   *
   * LA RIPARAZIONE VERA NON È QUESTO ELENCO, È LA PROVA CHE LO SORVEGLIA:
   * tests/unit/scarica-i-miei-dati-non-salta-nessuna-tabella.test.ts legge le
   * chiavi esterne verso `profiles` e `auth.users` nelle migrazioni e diventa
   * rossa se una tabella non è né qui né fra le esclusioni motivate. La
   * prossima tabella nuova non può più nascere fuori dall'export in silenzio.
   */
  const altreTabelle = {
    portafoglio: tutta((da, a) => admin.from('wallet_ledger').select('*').eq('user_id', userId).order('id').range(da, a)),
    punti_fedelta: tutta((da, a) => admin.from('loyalty_accounts').select('*').eq('user_id', userId).order('user_id').range(da, a)),
    punti_movimenti: tutta((da, a) => admin.from('loyalty_transactions').select('*').eq('user_id', userId).order('id').range(da, a)),
    buoni_regalo: tutta((da, a) => admin.from('gift_cards').select('*').or(`buyer_id.eq.${userId},redeemed_by.eq.${userId}`).order('code').range(da, a)),
    // 28/11/2026 (R08-012) — Il buono comprato e non ancora pagato (migrazione 999j): destinatario e
    // messaggio stanno qui finché il pagamento non arriva. Senza la chiave del tentativo, che è tecnica.
    // Finché la migrazione non è applicata la tabella non c'è: lì non c'è niente di suo, e l'elenco vuoto
    // è la verità (non una lettura caduta che renda il file «incompleto»).
    buoni_regalo_in_attesa: tutta((da, a) => admin.from('gift_card_in_attesa').select('id, amount_cents, recipient_name, recipient_email, message, created_at').eq('buyer_id', userId).order('id').range(da, a))
      .then((l): Lettura => (['42P01', 'PGRST205'].includes(String((l.error as { code?: unknown } | null)?.code)) ? { data: [], error: null, alTetto: false } : l)),
    // 9/12/2026 — Le richieste che il negozio scrive all'AD (migrazione 999zs): il suo testo, lo stato e cosa è entrato
    // nella vetrina. Senza la proposta interna, la fotografia e le note fra l'AD e Nicola. Finché la migrazione non è
    // applicata la tabella non c'è: lì non c'è niente di suo, come per i buoni in attesa qui sopra.
    richieste_all_ad: tutta((da, a) => admin.from('richieste_negozi').select('id, testo, stato, esito, creata_il, decisa_il').eq('seller_id', userId).order('id').range(da, a))
      .then((l): Lettura => (['42P01', 'PGRST205'].includes(String((l.error as { code?: unknown } | null)?.code)) ? { data: [], error: null, alTetto: false } : l)),
    domande_sui_prodotti: tutta((da, a) => admin
      .from('product_questions')
      .select('*')
      .or(`author_id.eq.${userId},answered_by.eq.${userId}`).order('id').range(da, a)),
    sos_del_fattorino: tutta((da, a) => admin.from('rider_sos_events').select('*').eq('rider_id', userId).order('id').range(da, a)),
    carrello_salvato: tutta((da, a) => admin.from('user_carts').select('*').eq('user_id', userId).order('user_id').range(da, a)),
    carrelli_abbandonati: tutta((da, a) => admin.from('abandoned_carts').select('*').eq('user_id', userId).order('user_id').range(da, a)),
    iscrizioni_agli_eventi: tutta((da, a) => admin.from('event_rsvps').select('*').eq('user_id', userId).order('event_id').range(da, a)),
    negozi_seguiti: tutta((da, a) => admin.from('follows').select('*').eq('user_id', userId).order('store_id').range(da, a)),
    liste_di_prodotti: tutta((da, a) => admin.from('product_lists').select('*').eq('owner_id', userId).order('id').range(da, a)),
    ordini_di_gruppo: tutta((da, a) => admin
      .from('group_orders')
      .select('*')
      .or(`organizer_id.eq.${userId},seller_id.eq.${userId}`).order('id').range(da, a)),
    partecipazioni_di_gruppo: tutta((da, a) => admin.from('group_participants').select('*').eq('user_id', userId).order('id').range(da, a)),
    ordini_ricorrenti: tutta((da, a) => admin
      .from('subscription_orders')
      .select('*')
      .or(`user_id.eq.${userId},seller_id.eq.${userId}`).order('id').range(da, a)),
    // 24/11/2026 — Gli abbonamenti dei servizi (MyCity tramite SDG), migrazione 706.
    // 26/11/2026 — Dal più recente, come la dashboard: con due abbonamenti attivi la fascia è la stessa (scheda-del-negozio.ts).
    abbonamenti_dei_servizi: tutta((da, a) => admin.from('abbonamenti_servizi').select('*').eq('seller_id', userId).order('creato_il', { ascending: false }).order('id').range(da, a)),
    // 24/11/2026 — La scheda del locale mandata da n8n e il preventivo col link (migrazione 708).
    // Del link non si esporta il codice: è una chiave, non un dato della persona.
    // 26/11/2026 — La scheda esce come la vede il negozio (revisione di sicurezza di mycity#336): prima del
    // pagamento senza il rapporto intero, dopo solo con le parti del suo abbonamento (lib/agenzia/scheda-del-negozio.ts).
    // Si legge come le altre sezioni; le regole della dashboard si applicano sotto, con `schedaComeLaVedeIlNegozio`.
    scheda_del_locale: tutta((da, a) => admin.from('schede_clienti').select('id_attivita, scheda, origine, ricevuta_il, aggiornata_il').eq('id_attivita', userId).order('id_attivita').range(da, a)),
    // 24/11/2026 — L'analisi del business (sito e canali) e la bozza del sito scritta dall'AD (migrazione 711).
    analisi_del_negozio: tutta((da, a) => admin.from('analisi_negozi').select('*').eq('id_attivita', userId).order('id_attivita').range(da, a)),
    bozza_del_sito: tutta((da, a) => admin.from('bozze_sito').select('*').eq('id_attivita', userId).order('id_attivita').range(da, a)),
    preventivo_col_link: tutta((da, a) => admin.from('preventivi_con_codice').select('seller_id, stato, fascia_scelta, creato_il, accettato_il, condizioni_accettate_il').eq('seller_id', userId).order('seller_id').range(da, a)),
    // 29/11/2026 — Le archiviazioni dell'attività (migrazione 999zi): quando, il motivo e la nota scritti dall'admin,
    // quando è stata riaperta e quando sono stati tolti i dati dopo 6 mesi. Senza chi ha premuto il tasto (è un'altra persona).
    archiviazioni: tutta((da, a) => admin.from('attivita_archiviate').select('id_attivita, archiviata_il, motivo, nota, riaperta_il, persona_tolta_il').eq('id_attivita', userId).order('archiviata_il').range(da, a)),
    // 27/11/2026 — L'ordine di servizio per SDG (migrazione 999c): abbonamento, canone, visita e date. Senza l'email
    // dell'agente (è di un'altra persona) e senza il piano editoriale (è il lavoro di SDG, non un dato della persona).
    ordine_di_servizio_sdg: tutta((da, a) => admin.from('ordini_sdg').select('seller_id, nome_attivita, fascia, canone_centesimi, primo_mese_centesimi, visita_il, accettato_il, creato_il').eq('seller_id', userId).order('seller_id').range(da, a)),
    // 26/11/2026 — Se la persona è un agente (migrazione 865): la sua riga, cioè email, stato e date.
    agente: tutta((da, a) => admin.from('agenti').select('user_id, email, attivo, creato_il, sospeso_il').eq('user_id', userId).order('user_id').range(da, a)),
    // 28/11/2026 — Se la persona è un agente: i clienti che ha preso e quelli a cui ha segnato lo stato (migrazione 999i).
    clienti_presi_da_agente: tutta((da, a) => admin.from('clienti_da_visitare').select('osm, nome, prenotata_il, stato, stato_il').eq('prenotata_da', userId).order('osm').range(da, a)),
    clienti_segnati_da_agente: tutta((da, a) => admin.from('clienti_da_visitare').select('osm, nome, stato, stato_il').eq('stato_da', userId).order('osm').range(da, a)),
    tentativi_di_pagamento: tutta((da, a) => admin.from('payment_attempts').select('*').eq('user_id', userId).order('id').range(da, a)),
    casse_aperte: tutta((da, a) => admin.from('pending_checkouts').select('*').eq('buyer_id', userId).order('id').range(da, a)),
    casse_contanti: tutta((da, a) => admin.from('cod_checkout_attempts').select('*').eq('user_id', userId).order('chiave').range(da, a)),
    email_in_coda: tutta((da, a) => admin.from('email_queue').select('*').eq('user_id', userId).order('id').range(da, a)),
    segnalazioni_fatte: tutta((da, a) => admin.from('segnalazioni').select('*').eq('segnalante_id', userId).order('id').range(da, a)),
    cashback_riscosso: tutta((da, a) => admin.from('cashback_redemptions').select('*').eq('user_id', userId).order('campaign_id').order('order_id').range(da, a)),
    codici_di_zona_usati: tutta((da, a) => admin.from('zone_code_uses').select('*').eq('user_id', userId).order('id').range(da, a)),
    recensioni_votate_utili: tutta((da, a) => admin.from('review_helpful').select('*').eq('user_id', userId).order('review_id').range(da, a)),
    storie_guardate: tutta((da, a) => admin.from('seller_story_views').select('*').eq('user_id', userId).order('story_id').order('viewed_at').range(da, a)),
    voti_negozio_del_mese: tutta((da, a) => admin.from('shop_of_month_votes').select('*').eq('voter_id', userId).order('id').range(da, a)),
    traguardi: tutta((da, a) => admin.from('user_achievements').select('*').eq('user_id', userId).order('achievement_id').range(da, a)),
    // 12/11/2026 (R02-025) — IL FATTORINO. Le recensioni che RICEVE stanno su rider_id (quelle
    // che scrive su user_id, già in «reviews.riders»), e le sue giornate di cassa sono dati suoi:
    // chi ha consegnato, quanto contante, quando l'ha rimesso. Delle recensioni ricevute non esce
    // chi le ha scritte (user_id): è un dato di un'altra persona (art. 15.4 GDPR).
    recensioni_ricevute_come_fattorino: tutta((da, a) => admin.from('rider_reviews').select('id, rider_id, order_id, rating, comment, created_at').eq('rider_id', userId).order('id').range(da, a)),
    giornate_di_cassa_del_fattorino: tutta((da, a) => admin.from('cod_reconciliations').select('*').eq('rider_id', userId).order('id').range(da, a)),
    // 4/12/2026 — Le fondamenta delle dodici voci europee (migrations/999zq). Prima della migrazione le tabelle non ci
    // sono: la sezione esce dichiarata come non letta, come le altre. Le note escono dalla parte di chi le ha scritte (il
    // negozio); se debbano uscire anche al cliente di cui parlano è una scelta legale ancora aperta (chi ne è titolare).
    note_scritte_sui_clienti: tutta((da, a) => admin.from('note_sui_clienti').select('cliente_id, nota, aggiornato_il').eq('seller_id', userId).order('cliente_id').range(da, a)),
    numeri_dichiarati_dal_negozio: tutta((da, a) => admin.from('numeri_del_negozio_dichiarati').select('*').eq('seller_id', userId).order('seller_id').range(da, a)),
    collaboratori_invitati: tutta((da, a) => admin.from('collaboratori_del_negozio').select('email, stato, invitato_il, accettato_il').eq('seller_id', userId).order('id').range(da, a)),
    inviti_ricevuti_da_un_negozio: tutta((da, a) => admin.from('collaboratori_del_negozio').select('seller_id, email, stato, invitato_il, accettato_il').eq('collaboratore_id', userId).order('id').range(da, a)),
    vendite_al_banco: tutta((da, a) => admin.from('vendite_al_banco').select('*').eq('seller_id', userId).order('giorno').order('origine').range(da, a)),
    strumenti_usati: tutta((da, a) => admin.from('strumenti_usati_dal_negozio').select('*').eq('seller_id', userId).order('strumento').range(da, a)),
    // 09/12/2026 — Il sito dal pulsante «Genera il mio sito» (migrations/999zt): il sito online e l'ultima richiesta,
    // i siti di prima finiti in archivio, e le richieste fatte (quando, se con l'abbonamento, se sono partite). Senza
    // il codice del lavoro mandato all'AD: è un codice tecnico, non un dato della persona. I motivi sono già in parole
    // semplici (quelli tecnici restano nei log). 10/12 (collaudo): finché la 999zt non è applicata le tabelle non ci
    // sono, e lì non c'è niente di suo: elenco vuoto, come i buoni in attesa qui sopra (R08-012), non un file «incompleto».
    sito_dal_pulsante: tutta((da, a) => admin.from('siti_dal_pulsante').select('seller_id, nome_attivita, nome_richiesto, fascia, sito, sito_stato, sito_errore, sito_il, creato_il, aggiornato_il').eq('seller_id', userId).order('seller_id').range(da, a)).then(vuotaSeNonCeAncora),
    siti_dal_pulsante_in_archivio: tutta((da, a) => admin.from('siti_dal_pulsante_archivio').select('nome_attivita, sito, online_dal, archiviato_il').eq('seller_id', userId).order('id').range(da, a)).then(vuotaSeNonCeAncora),
    richieste_di_sito_dal_pulsante: tutta((da, a) => admin.from('richieste_sito_dal_pulsante').select('chiesta_il, giorno, abbonato, stato, motivo').eq('seller_id', userId).order('id').range(da, a)).then(vuotaSeNonCeAncora),
    // 11/12/2026 (999zu) — «Rifai» su un pezzo solo: i ritocchi chiesti e la chat con l'AD. Mai i codici dei lavori.
    ritocchi_del_sito: tutta((da, a) => admin.from('ritocchi_sito_dal_pulsante').select('pezzo, stato, domande, creato_il, aggiornato_il').eq('seller_id', userId).order('id').range(da, a)).then(vuotaSeNonCeAncora),
    chat_dei_ritocchi_del_sito: tutta((da, a) => admin.from('messaggi_ritocco_sito').select('chi, testo, scritto_il').eq('seller_id', userId).order('id').range(da, a)).then(vuotaSeNonCeAncora),
  };

  /**
   * 6/9/2026 — UNA LETTURA CADUTA NON PUÒ TRAVESTIRSI DA ELENCO VUOTO.
   *
   * Qui il campo `error` della risposta finiva nel cestino: una tabella che
   * non rispondeva usciva nel file come `"portafoglio": []`, identico a «non
   * hai niente». Chi esercita il diritto di accesso (art. 15 e 20 GDPR) si
   * portava a casa un file che dice il falso, e non aveva nessun modo di
   * accorgersene. Un adempimento che risponde una bugia è peggio di un
   * adempimento che fallisce.
   *
   * Adesso una sezione che non si è riusciti a leggere esce `null` — mai una
   * lista vuota — finisce elencata in `letture_fallite`, il file si dichiara
   * incompleto in testa e perfino il nome del file lo dice.
   */
  const letture_fallite: { sezione: string; motivo: string }[] = [];
  // 5/11/2026 — Le sezioni arrivate al tetto: il file lo dice, non le spaccia per intere.
  const sezioni_al_tetto: string[] = [];

  /**
   * Traduce una lettura in una sezione dell'export. Elenco se è andata bene,
   * `null` + riga in `letture_fallite` se è caduta. Mai `[]` per un guasto.
   */
  function sezione(nome: string, esito: Lettura): unknown[] | null {
    const guasto = esito.error;
    if (guasto) {
      // Il perché tecnico resta nei log, per chi deve ripararlo: il messaggio
      // grezzo del database non si mette in mano al cliente. A lui serve
      // sapere QUALE pezzo manca e che ha diritto a riaverlo.
      logger.error(guasto, { context: 'account-export', sezione: nome });
      letture_fallite.push({
        sezione: nome,
        motivo: 'non siamo riusciti a leggere questa sezione: riprova più tardi',
      });
      return null;
    }
    const righe = (esito.data as unknown[] | null) ?? [];
    if (esito.alTetto) sezioni_al_tetto.push(nome);
    return righe;
  }

  const altre: Record<string, unknown[] | null> = {};
  await Promise.all(
    Object.entries(altreTabelle).map(async ([chiave, domanda]) => {
      // Una tabella che non risponde non fa cadere tutto l'export: la sua
      // sezione esce dichiarata come non letta, invece di negare l'intera
      // richiesta — e senza fingersi vuota.
      altre[chiave] = sezione(chiave, (await domanda) as Lettura);
    }),
  );

  // 26/11/2026 — La scheda del locale esce come la vede il negozio (revisione di sicurezza di mycity#336): prima del
  // pagamento senza il rapporto intero, dopo solo con le parti del suo abbonamento (lib/agenzia/scheda-del-negozio.ts).
  if (Array.isArray(altre.scheda_del_locale)) {
    const abbonamenti = (Array.isArray(altre.abbonamenti_dei_servizi) ? altre.abbonamenti_dei_servizi : []) as Array<{ fascia?: unknown; stato?: unknown }>;
    const visibile = (profile.data as Record<string, unknown> | null)?.visibile_senza_abbonamento;
    altre.scheda_del_locale = altre.scheda_del_locale.map((riga) => {
      const r = riga as Record<string, unknown>;
      return { ...r, scheda: schedaComeLaVedeIlNegozio(r.scheda, { visibileSenzaAbbonamento: visibile, abbonamenti }) };
    });
  }

  // 26/11/2026 — L'analisi dei canali esce ripulita come nella pagina: della scheda Google letta da n8n niente voto né
  // recensioni (parere legale; anche dalle righe salvate prima).
  if (Array.isArray(altre.analisi_del_negozio)) {
    altre.analisi_del_negozio = altre.analisi_del_negozio.map((riga) => {
      const r = riga as Record<string, unknown>;
      return 'canali' in r ? { ...r, canali: leggiAnalisiCanali(r.canali) } : r;
    });
  }

  // Il profilo: «nessuna riga» (PGRST116) vuol dire davvero che non c'è, ed è
  // un'informazione vera. Un errore diverso vuol dire che non siamo riusciti a
  // leggerlo: le due cose non possono uscire uguali dal file.
  const profiloLetto = profile as { error: { message?: string; code?: string } | null };
  if (profiloLetto.error && profiloLetto.error.code !== 'PGRST116') {
    logger.error(profiloLetto.error, { context: 'account-export', sezione: 'profile' });
    letture_fallite.push({
      sezione: 'profile',
      motivo: 'non siamo riusciti a leggere questa sezione: riprova più tardi',
    });
  }

  // Anonimizza/maschera campi sensibili anche nell'export
  const profileClean = profile.data ? {
    ...profile.data,
    // Non esportare hash password (non c'è qui, ma per principio nessun secret)
  } : null;

  // 5/11/2026 — Le sezioni si leggono PRIMA di scrivere la testata: «export_completo» e
  // il nome del file guardano letture_fallite e sezioni_al_tetto, che si riempiono qui.
  // Prima la testata si calcolava per prima e non vedeva i guasti delle sezioni principali.
  const sezioni = {
    profile: profileClean,
    addresses: sezione('addresses', addresses),
    orders_as_buyer: sezione('orders_as_buyer', ordersAsBuyer),
    orders_as_seller: sezione('orders_as_seller', ordersAsSeller),
    orders_as_rider: sezione('orders_as_rider', ordersAsRider),
    reviews: {
      products: sezione('reviews.products', productReviews),
      stores: sezione('reviews.stores', storeReviews),
      riders: sezione('reviews.riders', riderReviews),
    },
    favorites: sezione('favorites', favorites),
    referrals: {
      as_referrer: sezione('referrals.as_referrer', referralsOut),
      as_referred: sezione('referrals.as_referred', referralsIn),
    },
    notifications: sezione('notifications', notifications),
    chat: {
      conversations: sezione('chat.conversations', conversations),
      messages_sent: sezione('chat.messages_sent', chatMessages),
    },
    contact_messages: sezione('contact_messages', contactMessages),
    registro_attivita: sezione('registro_attivita', activityEvents),
    guardati_di_recente: sezione('guardati_di_recente', recentlyViewed),
    prodotti_visti: sezione('prodotti_visti', productViews),
    dispositivi_notifiche: sezione('dispositivi_notifiche', pushSubscriptions),
    newsletter: sezione('newsletter', newsletter),
    resi: sezione('resi', returns),
    contestazioni: sezione('contestazioni', disputes),
    consensi: sezione('consensi', consents),
    ...altre,
  };

  const payload = {
    export_metadata: {
      generated_at: new Date().toISOString(),
      gdpr_article: 20,
      user_id: userId,
      email: userEmail,
      export_completo: letture_fallite.length === 0 && sezioni_al_tetto.length === 0,
      note:
        sezioni_al_tetto.length > 0 && letture_fallite.length === 0
          ? `ATTENZIONE: questo file NON è completo. Le sezioni in «sezioni_al_tetto» hanno più di ${TETTO_PER_SEZIONE} righe e qui trovi solo le prime ${TETTO_PER_SEZIONE}. Scrivici: hai diritto a riceverle tutte.`
          : letture_fallite.length === 0
          ? 'Questo file contiene tutti i dati personali associati al tuo account. Conservato in formato JSON strutturato e leggibile come previsto dall\'art. 20 GDPR.'
          : 'ATTENZIONE: questo file NON è completo. Alcune sezioni non siamo riusciti a leggerle: le trovi in «letture_fallite», e nel file valgono null. Null non vuol dire «non hai niente»: vuol dire «non lo sappiamo». Riprova più tardi o scrivici, hai diritto a riceverle.' +
            (sezioni_al_tetto.length > 0 ? ` Inoltre le sezioni in «sezioni_al_tetto» contengono solo le prime ${TETTO_PER_SEZIONE} righe.` : ''),
    },
    letture_fallite,
    sezioni_al_tetto,
    ...sezioni,
  };

  const today = new Date().toISOString().slice(0, 10);
  // Il nome del file lo dice prima ancora che tu lo apra.
  const filename =
    letture_fallite.length === 0 && sezioni_al_tetto.length === 0
      ? `mycity-data-${userId}-${today}.json`
      : `mycity-data-${userId}-${today}-INCOMPLETO.json`;

  return new NextResponse(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="${filename}"`,
      'cache-control': 'no-store',
    },
  });
  },
);

export const GET = scarica;
