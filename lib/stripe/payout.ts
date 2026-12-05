import type Stripe from 'stripe';
import { getStripe } from './client';
import { eChiaveDiProva } from './conto-di-prova';
import { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { sendEmail } from '@/lib/email/client';
import { bonificoDaFareTemplate, refundIssuedTemplate } from '@/lib/email/templates';
import { indirizzoContatto } from '@/lib/contatti-pubblici';
import { escapeHtml } from '@/lib/html-escape';
import { COLONNE_124, COLONNE_126_DEI_TURNI, conRipiegoSchema, senzaCampi, senzaColonne } from '@/lib/db/migrazione-124';
import { compensoDalContante } from '@/lib/shipping';
import { formatPriceFromCents } from '@/lib/format';
import { giornoPiacenza, inizioGiornoPiacenza } from '@/lib/tempo-piacenza';
// La merce che torna a scaffale ha una casa sola: la decisione è pura e
// verificabile, qui si usa e basta (lib/ordini/rimessa-a-scaffale.ts).
import { rimettiLaMerceAScaffale } from '@/lib/ordini/rimessa-a-scaffale';
import { bonificoDellaChiave, elencoDaScrivere, rimborsiGiaScritti, segnoDelBonifico } from '@/lib/stripe/elenco-dei-rimborsi';
// R043 — l'avviso agli amministratori e' lo stesso che usa il webhook dei
// rimborsi: una casa sola, cosi' i due percorsi non divergono.
import { avvisoGiaScritto, notifyAdmins, togliLAvvisoAgliAmministratori } from '@/lib/stripe/webhook/comune';
// R71 · R76 · R84 — quanto si restituisce, in che modo, e cosa e' «pieno»:
// una regola sola, pura, che le prove eseguono (lib/rimborsi/).
import {
  lordoDellOrdine,
  motivoNienteDaRestituire,
  quantoSiPuoRestituire,
  ripartoDelRimborso,
  tipoDiPagamento,
  type ModoDelRimborso,
  type RipartoDelRimborso,
} from '@/lib/rimborsi/regole-del-rimborso';
import { avvisoDelBonificoDaFare } from '@/lib/rimborsi/bonifici-da-fare';
import { linkAlControlloDelCredito } from '@/lib/rimborsi/credito-da-controllare';
// 16/10 (terzo riesame) — la stessa domanda dell'annullo e del giro degli ordini scaduti: una casa sola.
// Onda 3, R14-005 — dal file della pausa, che non importa niente del sito: prima passava per
// rimborsi-da-dividere.ts → webhook/rimborsi-da-fuori.ts, che importa questo file (un giro di import).
import { ilCarrelloAspettaLaDivisione } from '@/lib/stripe/pausa-della-divisione';

/**
 * Logica condivisa di payout / reversal / refund per il modello SCT
 * (Separate Charges & Transfers).
 *
 * Casa unica usata da:
 *  - app/api/stripe/payout/route.ts        → releaseOrderPayout (trigger manuale/admin)
 *  - app/api/cron/release-payouts/route.ts → releaseOrderPayout (il giro che
 *    paga un'ora dopo la consegna: le ore stanno in lib/stripe/tempi-bonifico.ts.
 *    R051 — qui c'era scritto «+3gg», e non era vero)
 *  - app/api/returns/[id]/decide/route.ts  → refundOrder
 *  - app/api/admin/disputes/[id]/resolve   → refundOrder
 *  - app/api/stripe/webhook (charge.refunded / charge.dispute.*) → reverseOrderTransfer
 *
 * Tutte le funzioni ritornano oggetti-risultato (mai NextResponse), così le
 * route HTTP e i cron possono consumarle in modo diverso.
 */

/**
 * Riflette su `profiles` i flag di stato di un Connect account leggendoli da
 * un oggetto Stripe.Account. Fonte di verità unica usata sia dal webhook
 * `account.updated` sia dalla route di refresh manuale, così lo stato resta
 * corretto anche se il webhook non viene consegnato.
 */
export async function applyConnectAccountStatus(
  acct: Stripe.Account,
): Promise<{ error: unknown; righe: number | null }> {
  const admin = getAdminSupabase();
  // R81 — l'esito torna a chi chiama: il webhook `account.updated` deve poter
  // far riprovare Stripe se la scrittura non passa.
  // 5/11/2026 — e quante righe ha toccato: zero vuol dire che nessun profilo
  // porta quel conto (l'id non era stato salvato), e il negozio resterebbe
  // «non collegato» senza che nessuno lo sappia.
  const { data, error } = await admin
    .from('profiles')
    .update({
      stripe_charges_enabled: !!acct.charges_enabled,
      stripe_payouts_enabled: !!acct.payouts_enabled,
      stripe_details_submitted: !!acct.details_submitted,
    })
    .eq('stripe_account_id', acct.id)
    .select('id');
  return { error, righe: error ? null : Array.isArray(data) ? data.length : null };
}

/**
 * 28/11/2026 (onda 3, R18-001) — UN CONTO CHE STRIPE NON CONOSCE PIÙ NON RESTA «COLLEGATO».
 *
 * Il caso: un collaudo con le chiavi di prova lascia sul profilo di Pane Quotidiano un conto di prova
 * con i versamenti attivi; con le chiavi vere quel conto non esiste. Il bonifico guardava solo
 * `stripe_payouts_enabled` sul profilo, Stripe rispondeva «No such destination», l'ordine tornava
 * HELD e il giro ci riprovava ogni 15 minuti, senza fine; «Aggiorna stato» rispondeva «Errore Stripe»
 * e il tasto «Collega Stripe» (l'unica strada che rifà il conto, lib/stripe/client.ts) il negozio coi
 * flag accesi non lo vedeva. Adesso, quando Stripe dice che il conto non c'è (o non è più nostro),
 * i flag del profilo si spengono: il bonifico aspetta in PENDING_SELLER_ONBOARDING e il negozio rivede
 * «Collega Stripe». L'id del conto resta sul profilo: con le chiavi vere il collegamento lo riconosce
 * sconosciuto e ne crea uno nuovo (client.ts), e nessun dato si perde.
 *
 * MAI CON UNA CHIAVE DI PROVA (lo stesso freno di R05-009, lib/stripe/conto-di-prova.ts): una chiave
 * di prova non conosce i conti veri, e da un'anteprima collegata al database vero spegnerebbe i
 * versamenti di un negozio vero. Lì non si tocca niente. Ritorna quante righe ha spento (0 se saltato).
 */
export async function spegniIlContoNonValido(accountId: string | null | undefined): Promise<number> {
  if (!accountId || eChiaveDiProva()) return 0;
  try {
    const { data, error } = await getAdminSupabase()
      .from('profiles')
      .update({ stripe_charges_enabled: false, stripe_payouts_enabled: false, stripe_details_submitted: false })
      .eq('stripe_account_id', accountId)
      .select('id');
    if (error) {
      logger.error('[stripe] conto non valido: flag del profilo non spenti', { accountId, message: error.message });
      return 0;
    }
    const righe = Array.isArray(data) ? data.length : 0;
    logger.warn('[stripe] conto Connect sconosciuto a queste chiavi: flag del profilo spenti, il negozio deve ricollegarsi', { accountId, righe });
    return righe;
  } catch (err) {
    logger.error('[stripe] conto non valido: flag del profilo non spenti', { accountId, err });
    return 0;
  }
}

/**
 * Il bonifico è stato rifiutato perché il conto di destinazione non esiste per queste chiavi, o non
 * è più collegato alla piattaforma. Un errore permanente: ritentarlo non serve finché il negozio non
 * si ricollega. «No such …» su altro (per esempio l'addebito di `source_transaction`) non lo è.
 */
export function destinazioneNonValida(err: unknown): boolean {
  const e = (err ?? {}) as { code?: string; param?: string; message?: string; raw?: { code?: string; param?: string; message?: string } };
  const codice = e.code ?? e.raw?.code;
  const campo = e.param ?? e.raw?.param;
  const testo = String(e.message ?? e.raw?.message ?? '');
  if (codice === 'account_invalid') return true;
  return codice === 'resource_missing' && (campo === 'destination' || /no such destination/i.test(testo));
}

export type PayoutResult =
  | { ok: true; transferId: string }
  // 046 — Rimborsato per intero prima che il pagamento partisse: non c'è niente
  // da versare, e non è un errore.
  | { ok: true; code: 'NOTHING_TO_PAY'; reason: string }
  | {
      ok: false;
      code: 'NOT_FOUND' | 'NOT_DELIVERED' | 'BAD_STATE' | 'INVALID_AMOUNT' | 'SELLER_NOT_READY' | 'RIDER_NOT_READY' | 'TRANSFER_FAILED' | 'NOTHING_TO_PAY';
      reason: string;
    };

/**
 * Rilascia il payout (transfer SCT) al venditore per UN ordine DELIVERED.
 *
 * Guardie (idempotenza inclusa): l'ordine deve essere DELIVERED e in stato
 * payout HELD o PENDING_SELLER_ONBOARDING; una doppia chiamata è no-op
 * (`code: 'BAD_STATE'`). Se il Connect del seller non è pronto, l'ordine resta
 * PENDING_SELLER_ONBOARDING e verrà ritentato al prossimo giro di cron.
 *
 * source_transaction = stripe_charge_id lega il transfer alla charge specifica
 * (cruciale per multi-seller e per evitare fallimenti con balance basso).
 */
/** La variabile d'ambiente col giorno da cui i bonifici dei contanti li fa Stripe (AAAA-MM-GG). */
export const VAR_CONTANTI_DA_STRIPE = 'PAGAMENTI_CONTANTI_DA_STRIPE_DAL';

/** L'unico formato accettato: `AAAA-MM-GG`, il giorno e basta. */
const FORMATO_GIORNO_CONTANTI = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 31/10/2026 (collaudo, secondo giro) — IL GIORNO D'INIZIO SI SCRIVE IN UN MODO SOLO.
 *
 * Qui si leggeva la variabile con `Date.parse`, che prende quasi tutto e lo
 * legge a modo suo. «01/12/2026», cioè il primo dicembre scritto all'italiana,
 * per `Date.parse` è il 12 gennaio: un contrassegno consegnato il 10 novembre e
 * già girato a mano da Nicola risultava «dopo l'inizio», e Stripe lo pagava una
 * seconda volta dal saldo della piattaforma. E anche «2026-12-01» valeva
 * dall'una di notte di Piacenza (mezzanotte di Greenwich): una consegna delle
 * 00:30 del primo dicembre restava fuori da tutti e due i giri.
 *
 * Adesso vale SOLO `AAAA-MM-GG`, un giorno che esiste davvero, dalla
 * mezzanotte di Piacenza (Europe/Rome, ora legale compresa). Tutto il resto —
 * vuota, «01/12/2026», «2026-12-01T00:00», una parola, il 30 febbraio — vale
 * come «non messa»: nessun contrassegno passa da Stripe, e il log dice il
 * valore letto, così chi l'ha scritta male lo vede.
 *
 * Restituisce l'istante (millisecondi) da cui i contrassegni li paga Stripe,
 * oppure `null`.
 */
export function inizioContantiDaStripe(
  dal: string | undefined = process.env[VAR_CONTANTI_DA_STRIPE],
): number | null {
  const valoreLetto = dal ?? null;
  const giorno = (dal ?? '').trim();
  if (!giorno) {
    logger.warn(`[stripe] ${VAR_CONTANTI_DA_STRIPE} non messa: i bonifici dei contanti restano a mano`, { valoreLetto });
    return null;
  }
  const valido =
    FORMATO_GIORNO_CONTANTI.test(giorno) && giornoPiacenza(inizioGiornoPiacenza(giorno)) === giorno;
  if (!valido) {
    logger.error(
      `[stripe] ${VAR_CONTANTI_DA_STRIPE} non è un giorno AAAA-MM-GG: vale come non messa, nessun bonifico dei contanti parte da Stripe`,
      { valoreLetto },
    );
    return null;
  }
  return inizioGiornoPiacenza(giorno).getTime();
}

/**
 * Un contrassegno si può pagare al negozio da Stripe? Solo se il giorno
 * d'inizio è valido (`inizioContantiDaStripe`) e la consegna è da quella
 * mezzanotte di Piacenza in poi. Tutto il resto — variabile vuota o storta,
 * consegna senza data — vuol dire «lo ha pagato o lo paga Nicola a mano»: no.
 */
export function contantiPagabiliDaStripe(
  consegnatoIl: string | null | undefined,
  dal: string | undefined = process.env[VAR_CONTANTI_DA_STRIPE],
): boolean {
  const inizio = inizioContantiDaStripe(dal);
  if (inizio === null) return false;
  const consegna = consegnatoIl ? Date.parse(consegnatoIl) : Number.NaN;
  return !Number.isNaN(consegna) && consegna >= inizio;
}

/**
 * 13/11/2026 (R17-017) — IL BONIFICO DI QUESTO TENTATIVO C'E' GIA' SU STRIPE?
 *
 * La chiave di idempotenza Stripe la tiene 24 ore: dopo, un bonifico partito con la risposta persa
 * e ritentato (l'ordine torna HELD, il turno appeso torna in coda) ne crea un secondo. L'elenco dei
 * bonifici del gruppo dell'ordine invece Stripe lo tiene per sempre: si guarda prima di ogni
 * bonifico, al negozio e al fattorino, e quello dello stesso tentativo si registra invece di rifarlo.
 *
 * E se l'elenco non risponde? Decide il database: `turnoDiPrima` è l'ora del turno di un giro
 * precedente (`payout_claimed_at`, `rider_payout_claimed_at`), scritta PRIMA di chiamare Stripe.
 * Se c'è, una richiesta di bonifico può essere arrivata a Stripe: non se ne fa un'altra alla cieca,
 * si lancia e l'ordine torna in coda per il giro dopo. Se non c'è, nessun bonifico può esistere e
 * la chiave basta.
 */
async function bonificoGiaFatto(
  stripe: ReturnType<typeof getStripe>,
  q: { gruppo: string; ordineId: string; tentativo: number; delFattorino: boolean; turnoDiPrima: string | null },
): Promise<{ id: string; amount: number | null } | null> {
  try {
    const esistenti = await stripe.transfers.list({ transfer_group: q.gruppo, limit: 100 });
    const trovato = (esistenti.data ?? []).find(
      (t) =>
        t.metadata?.order_id === q.ordineId &&
        (t.metadata?.kind === 'rider_fee') === q.delFattorino &&
        (t.metadata?.tentativo ?? '0') === String(q.tentativo),
    );
    return trovato ? { id: trovato.id, amount: typeof trovato.amount === 'number' ? trovato.amount : null } : null;
  } catch (e) {
    if (q.turnoDiPrima) {
      throw new Error(`elenco dei bonifici non consultabile dopo un turno di prima: non rifaccio il bonifico alla cieca (${q.ordineId})`);
    }
    logger.warn('[stripe] elenco bonifici non consultabile prima del versamento', { orderId: q.ordineId, e });
    return null;
  }
}

export async function releaseOrderPayout(orderId: string): Promise<PayoutResult> {
  const admin = getAdminSupabase();
  // 046 — serve anche quanto è già stato addebitato al venditore: il payout
  // deve versare il residuo, non il netto pieno.
  // Il ripiego copre la finestra fra l'unione del codice e la firma sulla
  // migrazione 124: senza, una `select` che nomina una colonna inesistente
  // fallisce e nessun pagamento partirebbe (lib/db/migrazione-124.ts).
  // R17-017 — `payout_claimed_at`: dice se un turno di prima ha già chiesto un bonifico (vedi `bonificoGiaFatto`).
  const COLONNE_PAYOUT = 'id, seller_id, payout_status, seller_payout_cents, seller_payout_reversed_cents, payout_tentativo, payout_claimed_at, stripe_charge_id, stripe_transfer_group, delivery_status, payment_method, delivered_at';
  // 14/11/2026 (R17-017 correzione) — IL RIPIEGO A DUE GRADINI. Per leggere `payout_claimed_at` (126) il
  // ripiego toglieva in un colpo solo anche le colonne della 124, `payout_tentativo` compreso: su un
  // database con la 124 ma senza la 126 il tentativo letto diventava 0, e `bonificoGiaFatto` scambiava il
  // vecchio bonifico già stornato (tentativo 0) per quello di adesso. Prima si toglie solo la 126; la 124
  // si toglie solo se manca anche lei.
  const { data: order, error } = await conRipiegoSchema(
    'orders.select (payout venditore)',
    () => admin.from('orders').select(COLONNE_PAYOUT).eq('id', orderId).single(),
    () =>
      conRipiegoSchema(
        'orders.select (payout venditore) senza la 126',
        () => admin.from('orders').select(senzaColonne(COLONNE_PAYOUT, COLONNE_126_DEI_TURNI)).eq('id', orderId).single(),
        () => admin.from('orders').select(senzaColonne(COLONNE_PAYOUT, [...COLONNE_124, ...COLONNE_126_DEI_TURNI])).eq('id', orderId).single(),
      ),
  );

  if (error || !order) return { ok: false, code: 'NOT_FOUND', reason: 'Ordine non trovato' };
  if (order.delivery_status !== 'DELIVERED') {
    return { ok: false, code: 'NOT_DELIVERED', reason: 'Ordine non ancora consegnato' };
  }
  if (order.payout_status !== 'HELD' && order.payout_status !== 'PENDING_SELLER_ONBOARDING') {
    return { ok: false, code: 'BAD_STATE', reason: `Payout in stato ${order.payout_status}, no-op` };
  }
  if (!order.seller_payout_cents || order.seller_payout_cents <= 0) {
    return { ok: false, code: 'INVALID_AMOUNT', reason: 'Importo payout non valido' };
  }
  // 31/10/2026 — I CONTANTI PAGATI A MANO NON SI PAGANO UNA SECONDA VOLTA.
  // Al lancio il bonifico al negozio dei contanti lo fa Nicola a mano
  // (registro dei fatti, `pagamenti.al-lancio`), e l'ordine resta HELD: il sito
  // non ha un modo di segnarlo «pagato con bonifico». Il giorno in cui la
  // chiave Stripe entra su Vercel, il giro li avrebbe pagati tutti di nuovo dal
  // saldo della piattaforma. Adesso un contrassegno passa da qui solo se è
  // stato consegnato dal giorno scritto in PAGAMENTI_CONTANTI_DA_STRIPE_DAL:
  // senza quella data, nessuno.
  if (order.payment_method === 'cod' && !contantiPagabiliDaStripe(order.delivered_at)) {
    return {
      ok: false,
      code: 'BAD_STATE',
      reason: `Contanti: bonifico al negozio a mano per le consegne prima di ${VAR_CONTANTI_DA_STRIPE}`,
    };
  }

  const { data: seller } = await admin
    .from('profiles')
    .select('stripe_account_id, stripe_payouts_enabled')
    .eq('id', order.seller_id)
    .single();

  if (!seller?.stripe_account_id || !seller.stripe_payouts_enabled) {
    // Seller pagato ma Connect non completato: trattieni i fondi e marca lo
    // stato così il prossimo cron riprova dopo account.updated.
    await admin.from('orders').update({ payout_status: 'PENDING_SELLER_ONBOARDING' }).eq('id', order.id);
    return { ok: false, code: 'SELLER_NOT_READY', reason: "Seller non ha completato l'onboarding Stripe Connect" };
  }

  // Claim atomico: solo UNA esecuzione concorrente passa da HELD/PENDING a PROCESSING.
  // Elimina il doppio payout quando il cron si sovrappone o coincide col trigger manuale.
  //
  // 22/8/2026 — IL TURNO SI DATA, ALTRIMENTI NON SI PUO' RIPRENDERE.
  // Senza `payout_claimed_at` un processo morto fra il turno e la fine lasciava
  // l'ordine in PROCESSING per sempre: i candidati del giro dopo sono solo HELD
  // e PENDING_SELLER_ONBOARDING, quindi nessuno lo ripescava piu'. Restava solo
  // un avviso che segnalava e non riparava.
  // Il turno resta stretto — solo da HELD/PENDING si passa a PROCESSING, come
  // prima — perche' e' quello che impedisce il doppio bonifico. Cambia solo che
  // adesso il turno porta la sua ora: i turni appesi li rimette in coda il giro
  // (app/api/cron/release-payouts), che e' l'unico posto dove si puo' decidere
  // che «vecchio» vuol dire «chi l'aveva preso e' morto».
  const valoriTurno = { payout_status: 'PROCESSING', payout_claimed_at: new Date().toISOString() };
  // 13/11/2026 (R17-015) — Il turno restituisce anche gli importi: vedi `importiDelTurno` qui sotto.
  const COLONNE_DEL_TURNO = 'id, seller_payout_cents, seller_payout_reversed_cents';
  const { data: claimed, error: claimErr } = await conRipiegoSchema(
    'orders.update (turno del bonifico)',
    () =>
      admin
        .from('orders')
        .update(valoriTurno)
        .eq('id', order.id)
        .in('payout_status', ['HELD', 'PENDING_SELLER_ONBOARDING'])
        .select(COLONNE_DEL_TURNO),
    () =>
      admin
        .from('orders')
        .update(senzaCampi(valoriTurno, ['payout_claimed_at']))
        .eq('id', order.id)
        .in('payout_status', ['HELD', 'PENDING_SELLER_ONBOARDING'])
        .select(COLONNE_DEL_TURNO),
  );
  if (claimErr) {
    // Un errore DB qui (es. violazione di constraint) NON va mascherato da no-op:
    // i fondi resterebbero bloccati in HELD in silenzio. Logga (→ Sentry) e segnala.
    logger.error('[stripe] payout seller: claim update fallito', claimErr);
    return { ok: false, code: 'TRANSFER_FAILED', reason: `Claim payout fallito: ${claimErr.message}` };
  }
  if (!claimed || claimed.length === 0) {
    return { ok: false, code: 'BAD_STATE', reason: 'Payout già in lavorazione o completato, no-op' };
  }

  /**
   * 13/11/2026 (R17-015) — L'IMPORTO SI LEGGE DALLA RIGA PRESA COL TURNO.
   *
   * L'ordine si leggeva all'inizio, poi il profilo del negozio, poi si prendeva il turno: e il
   * bonifico partiva col residuo della PRIMA lettura. Un rimborso scritto in mezzo (il webhook del
   * cruscotto, o la quota che `refundOrder` toglie dal bonifico da fare) trovava lo stato ancora
   * HELD e passava; il turno passava lo stesso, e il bonifico usciva col netto di prima. Un caso:
   * netto 18,00 €, il rimborso toglie 1,94 € nello stesso istante, partivano 18,00 €, e quei 1,94 €
   * non li riprendeva più nessuno. La scrittura del turno restituisce la riga com'è DOPO, con gli
   * importi di adesso: si versa quello.
   */
  const presoColTurno = (claimed[0] ?? {}) as Record<string, unknown>;
  const importiDelTurno: ReversibleOrder = {
    ...(order as unknown as ReversibleOrder),
    ...('seller_payout_cents' in presoColTurno ? { seller_payout_cents: presoColTurno.seller_payout_cents as number | null } : {}),
    ...('seller_payout_reversed_cents' in presoColTurno
      ? { seller_payout_reversed_cents: presoColTurno.seller_payout_reversed_cents as number | null }
      : {}),
  };

  try {
    const stripe = getStripe();
    // 046 — Prima qui si trasferiva `seller_payout_cents`, cioè il netto pieno
    // dell'ordine, anche quando una parte era già stata rimborsata al cliente
    // PRIMA che il payout partisse. In quel caso lo storno non aveva niente da
    // stornare (nessun transfer ancora inviato) e il venditore incassava
    // comunque il cento per cento: la differenza la metteva la piattaforma.
    // `residuoRecuperabile` toglie dal netto quanto è già stato messo a carico
    // del venditore, ed è la stessa funzione che governa gli storni.
    const daVersare = residuoRecuperabile(importiDelTurno);
    if (daVersare <= 0) {
      const { error: errNulla } = await admin
        .from('orders')
        .update({ payout_status: 'REVERSED', payout_at: new Date().toISOString() })
        .eq('id', order.id);
      if (errNulla) logger.error('[stripe] payout a zero non registrato', errNulla);
      return { ok: true, code: 'NOTHING_TO_PAY', reason: 'Rimborsato per intero prima del pagamento: niente da versare' };
    }

    const tentativo = (order as { payout_tentativo?: number }).payout_tentativo ?? 0;

    /**
     * 27/8/2026 (R050) — SE LA CHIAVE CAMBIA, LA PROTEZIONE VA RIMESSA A MANO.
     *
     * Mettere l'importo nella chiave sblocca l'ordine che rimbalzava
     * all'infinito, ma toglie anche la rete che Stripe tendeva da sola: con una
     * chiave nuova, un bonifico che era PASSATO davvero e la cui risposta si e'
     * persa per strada verrebbe rifatto. Sono soldi che escono due volte.
     * Si guarda se per QUESTO tentativo un bonifico esiste gia' e, se c'e', lo
     * si registra invece di farne un altro. Il numero del tentativo sta
     * nell'etichetta del bonifico apposta: dopo una contestazione vinta quel
     * numero sale, e il bonifico vecchio — che era stato stornato — non viene
     * scambiato per quello nuovo.
     *
     * 13/11/2026 (R17-017) — SEMPRE, NON SOLO QUANDO L'IMPORTO E' CAMBIATO.
     * Il controllo girava solo con una quota gia' tolta al negozio: nel caso
     * comune l'unica difesa era la chiave, che Stripe tiene 24 ore. Bonifico
     * partito con la risposta persa, ordine tornato HELD, un reso aperto lo
     * ferma fino a mercoledi': il giro di mercoledi' ne faceva un secondo. Ora
     * l'elenco di Stripe si guarda prima di ogni bonifico (`bonificoGiaFatto`).
     */
    const gia = await bonificoGiaFatto(stripe, {
      gruppo: order.stripe_transfer_group ?? `order_${order.id}`,
      ordineId: order.id,
      tentativo,
      delFattorino: false,
      turnoDiPrima: (order as { payout_claimed_at?: string | null }).payout_claimed_at ?? null,
    });
    if (gia) {
      logger.warn('[stripe] bonifico al negozio gia esistente: registrato invece di rifarlo', {
        orderId: order.id, transferId: gia.id,
      });
      return await registraIlBonificoAlNegozio(order.id, gia.id, gia.amount ?? daVersare);
    }

    const transfer = await stripe.transfers.create(
      {
        amount: daVersare,
        currency: 'eur',
        destination: seller.stripe_account_id,
        ...(order.stripe_charge_id ? { source_transaction: order.stripe_charge_id } : {}),
        transfer_group: order.stripe_transfer_group ?? `order_${order.id}`,
        // Il tentativo nell'etichetta: e' cosi' che il controllo qui sopra
        // distingue un bonifico di adesso da uno vecchio gia' stornato.
        metadata: { order_id: order.id, seller_id: order.seller_id, tentativo: String(tentativo) },
      },
      // Idempotency-Key: anche se DB/processo falliscono e si ritenta, Stripe
      // restituisce lo stesso transfer e NON ne crea un secondo.
      //
      // 158 — Il numero del tentativo fa parte della chiave. Senza, dopo una
      // contestazione VINTA il bonifico non ripartiva: era gia' stato stornato
      // e Stripe, con la stessa chiave, restituiva quello vecchio. Il negozio
      // vinceva la causa e non veniva pagato lo stesso.
      //
      // R050 — E l'importo entra nella chiave insieme al tentativo. Il numero
      // versato e' il RESIDUO del netto, e cala ogni volta che un rimborso
      // parziale ne mette una parte a carico del negozio: con la chiave vecchia
      // un ordine gia' fallito una volta ritentava con lo stesso nome e un
      // importo diverso, Stripe rifiutava, il giro lo rimetteva in HELD e
      // rimbalzava all'infinito. Il ritentativo con lo STESSO importo tiene la
      // stessa chiave, quindi la protezione dal doppio bonifico resta intera.
      { idempotencyKey: `payout_seller_${order.id}_t${tentativo}_c${daVersare}` },
    );

    return await registraIlBonificoAlNegozio(order.id, transfer.id, daVersare);
  } catch (err) {
    logger.error('[stripe] transfer failed', err);
    // 28/11/2026 (onda 3, R18-001) — Il conto di destinazione non esiste (o non è più nostro): non è
    // un guasto da ritentare ogni 15 minuti. L'ordine aspetta il nuovo collegamento come chi non l'ha
    // mai fatto (PENDING_SELLER_ONBOARDING), e con le chiavi vere i flag del profilo si spengono, così
    // il negozio rivede «Collega Stripe» e il giro non ci riprova finché non si ricollega. Nessun soldo
    // è uscito: il bonifico è stato rifiutato.
    if (destinazioneNonValida(err)) {
      await admin.from('orders').update({ payout_status: 'PENDING_SELLER_ONBOARDING' }).eq('id', order.id).eq('payout_status', 'PROCESSING');
      await spegniIlContoNonValido(seller.stripe_account_id);
      return { ok: false, code: 'SELLER_NOT_READY', reason: 'Il conto Stripe del negozio non esiste più per queste chiavi: va ricollegato' };
    }
    // Ripristina HELD: il prossimo cron ritenterà con lo stesso idempotencyKey (safe).
    // R17-025 — solo se il turno è ancora nostro: un rimborso pieno arrivato nel frattempo ha chiuso
    // il bonifico (REFUNDED), e rimetterlo HELD lo farebbe pagare al giro dopo.
    await admin.from('orders').update({ payout_status: 'HELD' }).eq('id', order.id).eq('payout_status', 'PROCESSING');
    return { ok: false, code: 'TRANSFER_FAILED', reason: 'Transfer failed' };
  }
}

/**
 * 13/11/2026 (R17-025) — IL BONIFICO E' PARTITO: LO SI SCRIVE SOLO SE IL TURNO E' ANCORA NOSTRO.
 *
 * Qui si scriveva TRANSFERRED filtrando solo per id. Ma mentre il bonifico partiva, un rimborso pieno
 * (dal cruscotto, o `refundOrder`) poteva aver già chiuso il bonifico al negozio scrivendo REFUNDED: la
 * scrittura ci passava sopra, la cliente riprendeva 30 € e il forno teneva i suoi 27, senza un avviso.
 * Adesso TRANSFERRED si scrive solo su PROCESSING. Se l'ordine è cambiato si rilegge:
 *  · tornato HELD (il giro ha rimesso in coda un turno che credeva appeso): nessuno l'ha chiuso, il
 *    bonifico vale e si registra;
 *  · REFUNDED: un rimborso pieno l'ha chiuso prima che partisse, al negozio non spetta niente: il
 *    bonifico si storna tutto e l'ordine passa a REVERSED (bonifico partito e ripreso), come uno storno;
 *  · altro: non lo indovino, lo dico agli amministratori con l'id del bonifico.
 * Non lancia: il bonifico è già uscito, e chi chiama non deve rimetterlo in coda.
 */
/**
 * 13/11/2026 (R17-025) — IL BONIFICO PARTITO SU UN ORDINE CHE UN RIMBORSO PIENO AVEVA GIA' CHIUSO.
 *
 * L'ordine dice REFUNDED (il bonifico al negozio chiuso da un rimborso pieno, prima che partisse) ma
 * il bonifico `transferId` è uscito lo stesso, perché le due cose sono successe nello stesso momento.
 * Al negozio di un ordine rimborsato tutto non spetta niente: il bonifico si storna per quello che ne
 * resta (`importoCents`, oppure chiesto a Stripe), e l'ordine passa a REVERSED — bonifico partito e
 * ripreso, con tutto il netto ripreso — come dopo uno storno pieno: se poi la banca respinge il
 * rimborso, il bonifico si rifà da capo con un tentativo nuovo (lib/stripe/rimborso-respinto.ts).
 * Lo storno che non riesce si segna (REVERSAL_FAILED) e si dice agli amministratori. Non lancia.
 * La usano il giro dei bonifici e `refundOrder` (il webhook del rimborso pieno storna con `reverseOrderTransfer`).
 */
async function stornaIlBonificoDellOrdineRimborsato(
  orderId: string,
  transferId: string,
  importoCents: number | null = null,
): Promise<'stornato' | 'niente' | 'fallito'> {
  const admin = getAdminSupabase();
  let reversalId: string | null = null;
  let motivo: string | null = null;
  let quanto = importoCents ?? 0;
  /**
   * 28/11/2026 (onda 3, R14-009) — LA CIFRA LA DICE STRIPE, E LA CHIAVE PORTA QUELLO CHE STRIPE HA DETTO.
   *
   * La chiave era una sola per bonifico (`reversal_<ordine>_bonifico_<bonifico>`), ma la cifra no: il
   * giro passava l'importo che credeva di aver versato, `refundOrder` chiedeva a Stripe quello che
   * restava. Due chiamate con la stessa chiave e due importi diversi: Stripe rifiuta la seconda, e
   * agli amministratori arrivava «storno non riuscito» su un bonifico già ripreso tutto. Adesso:
   *  · la cifra è sempre quello che resta del bonifico su Stripe (importo meno già stornato); solo se
   *    Stripe non risponde si usa quella di chi chiama;
   *  · la chiave porta il già stornato letto: chi legge lo stesso stato fa la stessa richiesta (Stripe
   *    la fa una volta), chi legge dopo trova zero da stornare;
   *  · uno storno che non riesce si ricontrolla su Stripe: se il bonifico è già ripreso tutto (da
   *    un'altra chiamata, o con la risposta persa) non è un guasto, e non parte nessun avviso.
   */
  const restaDelBonifico = async (): Promise<{ resta: number; giaStornato: number } | null> => {
    try {
      const t = await getStripe().transfers.retrieve(transferId);
      if (!t || typeof t.amount !== 'number') return null;
      const giaStornato = typeof t.amount_reversed === 'number' ? t.amount_reversed : 0;
      return { resta: Math.max(0, t.amount - giaStornato), giaStornato };
    } catch {
      return null;
    }
  };
  try {
    const stripe = getStripe();
    const suStripe = await restaDelBonifico();
    if (suStripe) quanto = suStripe.resta;
    else if (importoCents === null) throw new Error('bonifico non letto su Stripe');
    if (quanto <= 0) {
      // Onda 3, R03-005 (collaudo) — Stripe dice che il bonifico è già tutto stornato (uno storno di questo
      // stesso rimborso, arrivato prima): l'ordine è un bonifico partito e ripreso, REVERSED, non REFUNDED
      // col bonifico in mano. Solo quando la cifra l'ha detta Stripe.
      // Onda 3, R14-007 (collaudo) — anche dal giro (che passa la cifra versata): se Stripe dice che il
      // bonifico è già tutto ripreso, l'ordine resta REFUNDED senza il bonifico scritto. La scrittura è
      // condizionata a REFUNDED: se un'altra chiamata ha già scritto l'esito, non tocca niente.
      if (suStripe) {
        const { data: o } = await admin.from('orders').select('seller_payout_cents').eq('id', orderId).single();
        const nettoTutto = (o as { seller_payout_cents?: number | null } | null)?.seller_payout_cents ?? 0;
        const { error: errGia } = await admin
          .from('orders')
          .update({ stripe_transfer_id: transferId, payout_status: 'REVERSED', seller_payout_reversed_cents: nettoTutto })
          .eq('id', orderId)
          .eq('payout_status', 'REFUNDED');
        if (errGia) logger.error('[stripe] bonifico già stornato: stato non scritto', { orderId, transferId, message: errGia.message });
      }
      return 'niente';
    }
    const reversal = await stripe.transfers.createReversal(
      transferId,
      { amount: quanto, metadata: { order_id: orderId } },
      { idempotencyKey: `reversal_${orderId}_bonifico_${transferId}_r${suStripe?.giaStornato ?? 0}` },
    );
    reversalId = reversal.id;
  } catch (e) {
    motivo = e instanceof Error ? e.message : 'errore sconosciuto';
    const dopo = await restaDelBonifico();
    if (dopo && dopo.resta <= 0) {
      logger.warn('[stripe] storno del bonifico di un ordine rimborsato: Stripe lo dà già ripreso tutto', { orderId, transferId, motivo });
      motivo = null;
      reversalId = '';
    }
  }
  const { data: ora } = await admin.from('orders').select('seller_payout_cents').eq('id', orderId).single();
  const netto = (ora as { seller_payout_cents?: number | null } | null)?.seller_payout_cents ?? 0;
  const { error } = await admin
    .from('orders')
    .update(
      reversalId !== null
        ? {
            stripe_transfer_id: transferId,
            ...(reversalId ? { stripe_reversal_id: reversalId } : {}),
            payout_status: 'REVERSED',
            payout_at: new Date().toISOString(),
            seller_payout_reversed_cents: netto,
          }
        : { stripe_transfer_id: transferId, payout_status: 'REVERSAL_FAILED', reversal_error: (motivo ?? '').slice(0, 500) },
    )
    .eq('id', orderId)
    .eq('payout_status', 'REFUNDED');
  if (error) {
    logger.error('[stripe] bonifico di un ordine rimborsato: esito dello storno non scritto', { orderId, transferId, reversalId, message: error.message });
  }
  if (reversalId !== null) {
    if (reversalId) logger.spesa('[stripe] rimborso pieno arrivato mentre partiva il bonifico: bonifico stornato', { orderId, transferId, centesimi: quanto });
    return 'stornato';
  }
  logger.error('[stripe] bonifico partito su un ordine rimborsato per intero: storno non riuscito', { orderId, transferId, motivo });
  await notifyAdmins(
    'Bonifico partito su un ordine rimborsato per intero',
    `Il bonifico ${transferId} al negozio dell'ordine ${orderId} è partito mentre l'ordine veniva rimborsato per intero, ` +
      `e lo storno non è riuscito (${motivo}). Prima di riprenderlo a mano guarda su Stripe (Connect → il bonifico → Storni) se lo storno c'è già.`,
    '/admin/orders',
  ).catch(() => undefined);
  return 'fallito';
}

/**
 * 28/11/2026 (onda 3, R03-005) — LA QUOTA TOLTA MENTRE IL BONIFICO PARTIVA SI RIPRENDE DAL BONIFICO.
 *
 * Il giro legge l'importo quando prende il turno (PROCESSING) e versa quello. Un rimborso parziale
 * arrivato dopo il turno trovava l'ordine non ancora TRANSFERRED: niente da stornare, e la quota del
 * negozio si scriveva in `seller_payout_reversed_cents` «tolta dal bonifico da fare». Ma il bonifico da
 * fare era già in viaggio col netto di prima, e il giro scriveva TRANSFERRED: la quota risultava ripresa
 * e restava al negozio. Il caso: netto 18 €, rimborso di 10 € in quel minuto, partivano 18 € e i 9 € di
 * quota non rientravano mai (e lo storno di un rimborso dopo partiva da un residuo già scontato).
 *
 * La riga è quella restituita dalla scrittura che registra il bonifico: cosa c'era scritto in quel
 * momento, senza corse (una quota scritta dopo non passa: `addebitaQuotaVenditoreSeNonPagato` vuole un
 * bonifico non ancora registrato, e se lo trova registrato storna lei). Al negozio spettava il netto meno
 * le quote tolte; quello che il bonifico ha versato in più si storna subito. Lo storno che non riesce
 * diventa REVERSAL_FAILED con l'avviso, come gli altri. Non lancia: il bonifico è già uscito.
 */
async function riprendiLaQuotaArrivataDuranteIlBonifico(
  orderId: string,
  transferId: string,
  versatoCents: number,
  riga: unknown,
): Promise<void> {
  const r = (Array.isArray(riga) ? riga[0] : riga) as { seller_payout_cents?: unknown; seller_payout_reversed_cents?: unknown } | null | undefined;
  // Una riga senza il netto non dice quanto spettava: non si storna a occhio.
  if (!r || typeof r.seller_payout_cents !== 'number') return;
  const netto = r.seller_payout_cents;
  const tolto = typeof r.seller_payout_reversed_cents === 'number' ? r.seller_payout_reversed_cents : 0;
  const spettava = Math.max(0, netto - tolto);
  const inPiu = Math.round(versatoCents) - spettava;
  if (inPiu <= 0) return;
  const admin = getAdminSupabase();
  try {
    const reversal = await getStripe().transfers.createReversal(
      transferId,
      { amount: inPiu, metadata: { order_id: orderId } },
      { idempotencyKey: `reversal_${orderId}_quote_del_bonifico_${transferId}` },
    );
    const { error } = await admin
      .from('orders')
      .update({ stripe_reversal_id: reversal.id, ...(spettava <= 0 ? { payout_status: 'REVERSED' } : {}) })
      .eq('id', orderId)
      .eq('payout_status', 'TRANSFERRED');
    if (error) logger.error('[stripe] quota ripresa dal bonifico ma storno non scritto sull ordine', { orderId, transferId, reversalId: reversal.id, message: error.message });
    logger.spesa('[stripe] rimborso arrivato mentre partiva il bonifico: la quota del negozio torna con uno storno', { orderId, transferId, centesimi: inPiu });
  } catch (e) {
    const motivo = e instanceof Error ? e.message : 'errore sconosciuto';
    logger.error('[stripe] bonifico partito con una quota gia tolta: storno non riuscito', { orderId, transferId, centesimi: inPiu, motivo });
    const { error } = await admin
      .from('orders')
      .update({ payout_status: 'REVERSAL_FAILED', reversal_error: motivo.slice(0, 500) })
      .eq('id', orderId)
      .eq('payout_status', 'TRANSFERRED');
    if (error) logger.error('[stripe] storno mancato non scritto sull ordine', { orderId, message: error.message });
    await notifyAdmins(
      'Quota del negozio da recuperare a mano',
      `Il bonifico ${transferId} al negozio dell'ordine ${orderId} è partito mentre un rimborso gli toglieva ${formatPriceFromCents(inPiu)}: ` +
        `lo storno di quella quota non è riuscito (${motivo}). Prima di riprenderla a mano guarda su Stripe (Connect → il bonifico → Storni) se c'è già.`,
      '/admin/orders',
      { unaVoltaPer: `quota-durante-il-bonifico:${transferId}` },
    ).catch(() => undefined);
  }
}

async function registraIlBonificoAlNegozio(orderId: string, transferId: string, importoCents: number): Promise<PayoutResult> {
  const admin = getAdminSupabase();
  const adesso = new Date().toISOString();
  const { data: scritti, error: errFine } = await admin
    .from('orders')
    .update({ stripe_transfer_id: transferId, payout_status: 'TRANSFERRED', payout_at: adesso })
    .eq('id', orderId)
    .eq('payout_status', 'PROCESSING')
    .select('id, seller_payout_cents, seller_payout_reversed_cents');
  if (errFine) {
    // Il bonifico e' partito ma l'ordine resta in PROCESSING: senza questo
    // avviso nessuno lo scopre, e il recupero automatico non saprebbe che
    // il transfer esiste gia'. L'id serve per riconciliare a mano.
    logger.error('[stripe] payout eseguito ma stato non aggiornato', {
      orderId, transferId, message: errFine.message,
    });
    return { ok: true, transferId };
  }
  if (!Array.isArray(scritti)) return { ok: true, transferId };
  if (scritti.length > 0) {
    await riprendiLaQuotaArrivataDuranteIlBonifico(orderId, transferId, importoCents, scritti);
    return { ok: true, transferId };
  }

  try {
    const { data: ora, error: errOra } = await admin
      .from('orders')
      .select('payout_status, seller_payout_cents')
      .eq('id', orderId)
      .single();
    if (errOra || !ora) throw new Error(`ordine non riletto: ${errOra?.message ?? 'nessuna riga'}`);
    const statoOra = (ora as { payout_status?: string | null }).payout_status ?? null;
    if (statoOra === 'HELD' || statoOra === 'PENDING_SELLER_ONBOARDING') {
      const { data: registrati, error } = await admin
        .from('orders')
        .update({ stripe_transfer_id: transferId, payout_status: 'TRANSFERRED', payout_at: adesso })
        .eq('id', orderId)
        .eq('payout_status', statoOra)
        .select('id, seller_payout_cents, seller_payout_reversed_cents');
      if (error) throw new Error(error.message);
      // Onda 3, R03-005 — anche qui una quota tolta mentre il bonifico partiva si riprende dal bonifico.
      if (Array.isArray(registrati) && registrati.length > 0) {
        await riprendiLaQuotaArrivataDuranteIlBonifico(orderId, transferId, importoCents, registrati);
      }
      return { ok: true, transferId };
    }
    if (statoOra === 'REFUNDED') {
      const esito = await stornaIlBonificoDellOrdineRimborsato(orderId, transferId, importoCents);
      if (esito === 'stornato') {
        return { ok: true, code: 'NOTHING_TO_PAY', reason: 'Rimborsato per intero mentre partiva il bonifico: bonifico stornato' };
      }
      return { ok: true, transferId };
    }
    throw new Error(`stato del bonifico cambiato in ${statoOra}`);
  } catch (e) {
    logger.error('[stripe] bonifico partito ma ordine cambiato nel frattempo', { orderId, transferId, e });
    await notifyAdmins(
      'Bonifico partito su un ordine cambiato',
      `Il bonifico ${transferId} di ${formatPriceFromCents(importoCents)} al negozio dell'ordine ${orderId} è partito, ma l'ordine è cambiato mentre partiva ` +
        `(${e instanceof Error ? e.message : 'errore'}): controlla a mano stato del bonifico e quota del negozio.`,
      '/admin/orders',
    ).catch(() => undefined);
    return { ok: true, transferId };
  }
}

/**
 * Rilascia il compenso di consegna (transfer SCT) al RIDER per UN ordine
 * DELIVERED pagato con CARTA. Il compenso = `shipping_cost` dell'ordine.
 * Idempotente: no-op se già 'TRANSFERRED'. Se il Connect del rider non è
 * pronto → 'PENDING_RIDER_ONBOARDING' (ritentato al prossimo cron).
 * Per gli ordini COD il rider incassa i contanti: nessun transfer qui.
 */
/**
 * Stati dai quali un compenso rider si puo' ancora ritentare.
 *
 * Perche' sta qui e non nel cron: il claim accettava anche 'HELD' (dove finisce
 * un transfer fallito), ma la query del cron che cerca i candidati NON lo
 * includeva. Risultato: un compenso fallito una volta non veniva mai piu'
 * ritentato, perche' nessuno lo ripescava. Ora l'elenco e' uno solo.
 *
 * 31/8/2026 (R120) — E SERVE ANCHE AI CONTRASSEGNI, MA SENZA IL NULL.
 *
 * Il giro dei bonifici cerca i compensi in contanti rimasti scoperti dal
 * credito con questo elenco (`.in('rider_payout_status', ...)`), non col filtro
 * qui sotto: sulla carta lo stato vuoto vuol dire «mai provato» e va cercato,
 * sul contrassegno vuol dire «il contante bastava, niente da versare». Chi
 * aggiunge uno stato lo aggiunge qui e vale per tutte e due le strade; chi un
 * domani usasse il filtro anche per i contanti si porterebbe dietro il null e
 * riempirebbe il giro di ordini da scartare uno per uno.
 */
export const STATI_RIDER_RITENTABILI = ['HELD', 'PENDING_RIDER_ONBOARDING', 'FAILED'] as const;

/** Filtro PostgREST per i candidati rider (null incluso). */
export const FILTRO_RIDER_RITENTABILI =
  `rider_payout_status.is.null,rider_payout_status.in.(${STATI_RIDER_RITENTABILI.join(',')})`;

export async function releaseRiderPayout(orderId: string): Promise<PayoutResult> {
  const admin = getAdminSupabase();
  const COLONNE_RIDER = 'id, rider_id, shipping_cost, rider_fee_cents, payment_method, delivery_status, rider_payout_status, rider_payout_tentativo, rider_payout_claimed_at, stripe_charge_id, stripe_transfer_group, total_price, pickup_in_store, cash_confirmed_at';
  // 14/11/2026 (R17-017 correzione) — Il ripiego a due gradini, come per il negozio: senza la 126 si
  // perde solo `rider_payout_claimed_at`, non anche `rider_payout_tentativo` della 124.
  const { data: order, error } = await conRipiegoSchema(
    'orders.select (compenso fattorino)',
    () => admin.from('orders').select(COLONNE_RIDER).eq('id', orderId).single(),
    () =>
      conRipiegoSchema(
        'orders.select (compenso fattorino) senza la 126',
        () => admin.from('orders').select(senzaColonne(COLONNE_RIDER, COLONNE_126_DEI_TURNI)).eq('id', orderId).single(),
        () => admin.from('orders').select(senzaColonne(COLONNE_RIDER, [...COLONNE_124, ...COLONNE_126_DEI_TURNI])).eq('id', orderId).single(),
      ),
  );

  if (error || !order) return { ok: false, code: 'NOT_FOUND', reason: 'Ordine non trovato' };
  if (order.delivery_status !== 'DELIVERED') return { ok: false, code: 'NOT_DELIVERED', reason: 'Ordine non consegnato' };
  if (!order.rider_id) return { ok: false, code: 'BAD_STATE', reason: 'Nessun rider assegnato' };
  if (order.rider_payout_status === 'TRANSFERRED') return { ok: false, code: 'BAD_STATE', reason: 'Compenso rider già versato' };

  // rider_fee_cents (migrazione 111) è disaccoppiato dallo shipping_cost (prezzo
  // buyer). Fallback a shipping_cost*100 per gli ordini antecedenti alla migrazione.
  const feeCents = order.rider_fee_cents != null
    ? order.rider_fee_cents
    : Math.round(Number(order.shipping_cost ?? 0) * 100);
  if (feeCents <= 0) return { ok: false, code: 'INVALID_AMOUNT', reason: 'Compenso di consegna nullo' };

  /**
   * 155 — Sul contrassegno il compenso il fattorino se l'e' tenuto dal contante
   * al momento della conferma dell'incasso (app/api/rider/cash-confirm):
   * l'atteso della rimessa e' il totale MENO il suo compenso. Quando il contante
   * basta non c'e' nessun bonifico da fare, e qui si esce.
   *
   * 30/8/2026 (R120) — MA IL CONTANTE NON C'E' SEMPRE.
   *
   * Qui si usciva su OGNI ordine in contanti, senza guardare quanto contante
   * avesse davvero in mano. `total_price` e' il totale dopo lo scomputo del
   * credito MyCity: se il credito lo copre, il fattorino consegna, non incassa
   * niente, e da qui non gli arrivava piu' nessun bonifico — mentre l'ordine
   * risultava 'CASH_WITHHELD', cioe' pagato. Adesso si versa il residuo: il
   * compenso meno quello che si e' potuto tenere.
   *
   * Prima pero' il contante va confermato: finche' non lo e', non si sa quanto
   * ha in mano, e versare un residuo calcolato su un ordine mai chiuso vorrebbe
   * dire pagarlo due volte.
   */
  const inContanti = order.payment_method !== 'card';
  if (inContanti && !order.cash_confirmed_at) {
    return { ok: false, code: 'BAD_STATE', reason: 'COD: incasso non ancora confermato dal fattorino' };
  }
  const daVersarePrimaDelTurno = inContanti ? compensoDalContante(order).residuoDovutoCents : feeCents;
  if (daVersarePrimaDelTurno <= 0) {
    return { ok: false, code: 'BAD_STATE', reason: 'COD: il compenso e gia trattenuto dal contante' };
  }

  const { data: rider } = await admin
    .from('profiles')
    .select('stripe_account_id, stripe_payouts_enabled')
    .eq('id', order.rider_id)
    .single();

  if (!rider?.stripe_account_id || !rider.stripe_payouts_enabled) {
    await admin.from('orders').update({ rider_payout_status: 'PENDING_RIDER_ONBOARDING' }).eq('id', order.id);
    return { ok: false, code: 'RIDER_NOT_READY', reason: 'Rider senza Connect/IBAN attivo' };
  }

  // Claim atomico anche per il compenso rider (no doppio transfer da race).
  //
  // 27/8/2026 (R040) — E IL TURNO PORTA L'ORA, COME QUELLO DEL NEGOZIO.
  // Senza, un processo morto fra il turno e la fine lasciava il compenso in
  // PROCESSING per sempre: gli stati ritentabili sono HELD,
  // PENDING_RIDER_ONBOARDING e FAILED, quindi nessun giro lo ripescava piu' e
  // il fattorino restava senza il suo. La colonna esiste dalla migrazione 126;
  // semplicemente non ci scriveva nessuno. Chi decide che «vecchio» vuol dire
  // «chi l'aveva preso e' morto» resta il giro (app/api/cron/release-payouts).
  //
  // 31/10/2026 — IL TURNO SI PRENDE CON DUE SCRITTURE A FILTRI SEMPLICI.
  // Qui c'era UNA scrittura con dentro un «oppure» (`.or(FILTRO_RIDER_RITENTABILI)`)
  // e poi `.select('id')`. PostgREST applica l'«oppure» anche alle righe che
  // restituisce: `id` non porta `rider_payout_status`, e la risposta era 42703
  // senza scrivere niente — ogni compenso con carta finiva in TRANSFER_FAILED
  // (stessa misura di `prendiIlTurno` in lib/stripe/webhook/registro-eventi.ts).
  // Ognuna delle due è una sola UPDATE: fra due giri in gara la vince uno solo.
  const valoriTurnoRider = { rider_payout_status: 'PROCESSING', rider_payout_claimed_at: new Date().toISOString() };
  // 13/11/2026 (R17-015) — Il turno restituisce anche i campi del compenso, come quello del negozio.
  // Onda 3, R14-012 — e lo stato del pagamento: un rimborso pieno arrivato DURANTE il turno si riconosce
  // confrontandolo con quello di quando il compenso si registra (`registraIlCompensoVersato`).
  const COLONNE_DEL_TURNO_RIDER = 'id, rider_fee_cents, shipping_cost, total_price, pickup_in_store, payment_status';
  const prendiIlTurnoDelFattorino = async (valori: Partial<typeof valoriTurnoRider>) => {
    const libero = await admin
      .from('orders')
      .update(valori)
      .eq('id', order.id)
      .is('rider_payout_status', null)
      .select(COLONNE_DEL_TURNO_RIDER);
    if (libero.error || (libero.data ?? []).length > 0) return libero;
    return await admin
      .from('orders')
      .update(valori)
      .eq('id', order.id)
      .in('rider_payout_status', [...STATI_RIDER_RITENTABILI])
      .select(COLONNE_DEL_TURNO_RIDER);
  };
  // Onda 3, R14-008 — l'ora del turno preso: chi lo restituisce guarda che sia ancora questo (vedi sotto).
  let oraDelTurnoRider: string | null = valoriTurnoRider.rider_payout_claimed_at;
  const { data: claimed, error: claimErr } = await conRipiegoSchema(
    'orders.update (turno del compenso fattorino)',
    () => prendiIlTurnoDelFattorino(valoriTurnoRider),
    () => {
      oraDelTurnoRider = null;
      return prendiIlTurnoDelFattorino(senzaCampi(valoriTurnoRider, ['rider_payout_claimed_at']));
    },
  );
  if (claimErr) {
    // Vedi releaseOrderPayout: un errore DB non va mascherato da no-op silenzioso.
    logger.error('[stripe] payout rider: claim update fallito', claimErr);
    return { ok: false, code: 'TRANSFER_FAILED', reason: `Claim payout rider fallito: ${claimErr.message}` };
  }
  if (!claimed || claimed.length === 0) {
    return { ok: false, code: 'BAD_STATE', reason: 'Compenso rider già in lavorazione o versato, no-op' };
  }

  /**
   * 28/11/2026 (onda 3, R14-008) — IL TURNO SI RESTITUISCE SOLO SE È ANCORA QUESTO, E L'ESITO SI LEGGE.
   *
   * Il compenso nullo e il bonifico non riuscito rimettevano HELD filtrando solo per id, e l'esito non
   * lo guardava nessuno. Ma il turno può non essere più di questo giro: il giro dei bonifici rimette in
   * coda i turni che crede appesi (app/api/cron/release-payouts), un giro dopo lo riprende e sta
   * versando. Rimettere HELD sopra il suo PROCESSING gli toglieva il turno: un terzo giro lo riprendeva
   * mentre il secondo stava ancora versando. Adesso si restituisce solo da PROCESSING e con l'ora di
   * questo turno (senza la 126 l'ora non c'è: resta il solo PROCESSING); se il turno è di un altro non
   * si tocca, e un errore si scrive.
   */
  const restituisciIlTurnoDelFattorino = async (perche: string): Promise<void> => {
    let restituzione = admin
      .from('orders')
      .update({ rider_payout_status: 'HELD' })
      .eq('id', order.id)
      .eq('rider_payout_status', 'PROCESSING');
    if (oraDelTurnoRider) restituzione = restituzione.eq('rider_payout_claimed_at', oraDelTurnoRider);
    const { data: restituito, error: errRitorno } = await restituzione.select('id');
    if (errRitorno) {
      logger.error('[stripe] compenso fattorino: turno non restituito, resta in PROCESSING finché il giro non lo rimette in coda', {
        orderId: order.id, perche, message: errRitorno.message,
      });
    } else if (Array.isArray(restituito) && restituito.length === 0) {
      logger.warn('[stripe] compenso fattorino: il turno non è più di questo giro, non lo restituisco', { orderId: order.id, perche });
    }
  };

  // 13/11/2026 (R17-015) — Il compenso si calcola sulla riga presa col turno, non sulla lettura di
  // prima: quello che è cambiato in mezzo (il compenso, il totale in contanti) vale adesso.
  const presoColTurnoRider = (claimed[0] ?? {}) as Record<string, unknown>;
  const comeAlTurno = { ...order } as typeof order;
  for (const campo of ['rider_fee_cents', 'shipping_cost', 'total_price', 'pickup_in_store'] as const) {
    if (campo in presoColTurnoRider) (comeAlTurno as Record<string, unknown>)[campo] = presoColTurnoRider[campo];
  }
  const feeDelTurno = comeAlTurno.rider_fee_cents != null
    ? comeAlTurno.rider_fee_cents
    : Math.round(Number(comeAlTurno.shipping_cost ?? 0) * 100);
  const daVersareCents = inContanti ? compensoDalContante(comeAlTurno).residuoDovutoCents : feeDelTurno;
  const rimborsatoGiaAlTurno = presoColTurnoRider.payment_status === 'REFUNDED';

  /**
   * 28/11/2026 (onda 3, R14-012) — IL COMPENSO PARTITO SI SCRIVE SOLO SUL TURNO DI QUESTO GIRO, E UN
   * RIMBORSO PIENO ARRIVATO NEL FRATTEMPO SE LO RIPRENDE.
   *
   * R17-025 ha chiuso la gara per il negozio, non il gemello del fattorino. TRANSFERRED si scriveva
   * filtrando solo per id; il rimborso pieno riprende il compenso solo se lo trova già TRANSFERRED
   * (refundOrder, e il webhook del cruscotto). Ordine consegnato, il giro sta versando 3 € al
   * fattorino, nello stesso secondo arriva il rimborso pieno: il rimborso trova PROCESSING e non
   * storna, subito dopo il giro scrive TRANSFERRED, e il fattorino tiene il compenso di un ordine reso
   * tutto al cliente.
   *
   * Adesso ognuno scrive il suo fatto e poi guarda quello dell'altro: il rimborso scrive «rimborsato» e
   * POI rilegge il compenso (refundOrder); il giro scrive TRANSFERRED, con la stessa scrittura legge lo
   * stato del pagamento, e se il rimborso pieno è arrivato durante il turno (al turno non c'era) storna
   * il compenso. Le due scritture sulla stessa riga si mettono in fila nel database: almeno uno dei
   * due vede l'altro, e se lo vedono tutti e due lo storno ha la stessa chiave (`reverseRiderTransfer`)
   * e Stripe lo fa una volta sola. Un rimborso pieno di PRIMA del turno resta com'era (il giro paga la
   * consegna fatta). TRANSFERRED si scrive solo sul turno di questo giro: se il giro dei bonifici l'ha
   * rimesso in coda e nessuno l'ha ripreso, si registra; se un altro giro lo sta versando, col
   * tentativo uguale trova questo bonifico su Stripe e lo registra lui; altro, lo si dice agli
   * amministratori. Non lancia: il bonifico è già partito.
   */
  const COLONNE_DEL_COMPENSO = 'id, payment_status, rider_id, rider_transfer_id, rider_payout_status, rider_payout_reversed_cents, rider_fee_cents, shipping_cost';
  const registraIlCompensoVersato = async (transferId: string): Promise<void> => {
    const valori = { rider_transfer_id: transferId, rider_payout_status: 'TRANSFERRED', rider_payout_at: new Date().toISOString() };
    let scrittura = admin.from('orders').update(valori).eq('id', order.id).eq('rider_payout_status', 'PROCESSING');
    if (oraDelTurnoRider) scrittura = scrittura.eq('rider_payout_claimed_at', oraDelTurnoRider);
    const { data: scritte, error: errFineRider } = await scrittura.select(COLONNE_DEL_COMPENSO);
    if (errFineRider) {
      logger.error('[stripe] compenso rider eseguito ma stato non aggiornato', {
        orderId: order.id, transferId, message: errFineRider.message,
      });
      return;
    }
    let riga = (Array.isArray(scritte) ? scritte[0] : null) as (RiderReversibleOrder & { payment_status?: string | null }) | null;
    if (!riga && Array.isArray(scritte)) {
      try {
        const { data: ora, error: errOra } = await admin.from('orders').select(COLONNE_DEL_COMPENSO).eq('id', order.id).single();
        if (errOra || !ora) throw new Error(`ordine non riletto: ${errOra?.message ?? 'nessuna riga'}`);
        const adesso = ora as RiderReversibleOrder & { payment_status?: string | null };
        const statoOra = adesso.rider_payout_status ?? null;
        if (statoOra === null || (STATI_RIDER_RITENTABILI as readonly string[]).includes(statoOra)) {
          // Rimesso in coda dal giro e non ripreso: il compenso è partito, si registra.
          let ripresa = admin.from('orders').update(valori).eq('id', order.id);
          ripresa = statoOra === null ? ripresa.is('rider_payout_status', null) : ripresa.eq('rider_payout_status', statoOra);
          const { data: registrate, error } = await ripresa.select(COLONNE_DEL_COMPENSO);
          if (error) throw new Error(error.message);
          riga = (Array.isArray(registrate) ? registrate[0] : null) as typeof riga;
          if (!riga) throw new Error('lo stato del compenso è cambiato di nuovo');
        } else if (statoOra === 'PROCESSING') {
          logger.warn('[stripe] compenso del fattorino partito mentre un altro giro ha il turno: lo registra lui', { orderId: order.id, transferId });
          return;
        } else if (statoOra === 'TRANSFERRED' && adesso.rider_transfer_id === transferId) {
          riga = adesso;
        } else {
          throw new Error(`stato del compenso cambiato in ${statoOra}`);
        }
      } catch (e) {
        logger.error('[stripe] compenso del fattorino partito ma ordine cambiato nel frattempo', { orderId: order.id, transferId, e });
        await notifyAdmins(
          'Compenso del fattorino partito su un ordine cambiato',
          `Il bonifico ${transferId} al fattorino dell'ordine ${order.id} è partito, ma l'ordine è cambiato mentre partiva ` +
            `(${e instanceof Error ? e.message : 'errore'}): controlla a mano lo stato del compenso.`,
          '/admin/orders',
          { unaVoltaPer: `compenso-cambiato:${transferId}` },
        ).catch(() => undefined);
        return;
      }
    }
    if (!riga || rimborsatoGiaAlTurno || riga.payment_status !== 'REFUNDED') return;
    try {
      const { reversedCents } = await reverseRiderTransfer(riga);
      logger.spesa('[stripe] rimborso pieno arrivato mentre partiva il compenso del fattorino: compenso stornato', { orderId: order.id, transferId, centesimi: reversedCents });
    } catch (e) {
      const motivo = e instanceof Error ? e.message : 'errore sconosciuto';
      logger.error('[stripe] compenso partito su un ordine rimborsato per intero: storno non riuscito', { orderId: order.id, transferId, motivo });
      await notifyAdmins(
        'Compenso del fattorino da riprendere a mano',
        `Il bonifico ${transferId} al fattorino dell'ordine ${order.id} è partito mentre l'ordine veniva rimborsato per intero, ` +
          `e lo storno non è riuscito (${motivo}). Prima di riprenderlo a mano guarda su Stripe (Connect → il bonifico → Storni) se c'è già.`,
        '/admin/orders',
        { unaVoltaPer: `compenso-da-riprendere:${transferId}` },
      ).catch(() => undefined);
    }
  };
  if (daVersareCents <= 0) {
    // Niente da versare con i numeri di adesso: il turno si restituisce, nessun bonifico.
    await restituisciIlTurnoDelFattorino('compenso nullo sulla riga presa col turno');
    return { ok: false, code: 'BAD_STATE', reason: 'Compenso rider nullo sulla riga presa col turno' };
  }

  try {
    const stripe = getStripe();
    const tentativoRider = (order as { rider_payout_tentativo?: number }).rider_payout_tentativo ?? 0;
    // R17-017 — Come per il negozio: l'elenco di Stripe prima del bonifico, la chiave dura 24 ore.
    const giaVersato = await bonificoGiaFatto(stripe, {
      gruppo: order.stripe_transfer_group ?? `order_${order.id}`,
      ordineId: order.id,
      tentativo: tentativoRider,
      delFattorino: true,
      turnoDiPrima: (order as { rider_payout_claimed_at?: string | null }).rider_payout_claimed_at ?? null,
    });
    if (giaVersato) {
      logger.warn('[stripe] compenso del fattorino gia esistente: registrato invece di rifarlo', {
        orderId: order.id, transferId: giaVersato.id,
      });
      // Onda 3, R14-012 — come il compenso appena partito: sul turno di questo giro, e col rimborso pieno guardato.
      await registraIlCompensoVersato(giaVersato.id);
      return { ok: true, transferId: giaVersato.id };
    }
    const transfer = await stripe.transfers.create(
      {
        amount: daVersareCents,
        currency: 'eur',
        destination: rider.stripe_account_id,
        ...(order.stripe_charge_id ? { source_transaction: order.stripe_charge_id } : {}),
        transfer_group: order.stripe_transfer_group ?? `order_${order.id}`,
        // R17-017 — il tentativo nell'etichetta, come per il negozio: l'elenco distingue il bonifico
        // di adesso da uno vecchio già stornato.
        metadata: { order_id: order.id, rider_id: order.rider_id, kind: 'rider_fee', tentativo: String(tentativoRider) },
      },
      // 158 — Come per il venditore: il numero del tentativo entra nella chiave.
      // R050 — E l'importo con lui: un compenso ricalcolato non deve trovare la
      // porta chiusa dalla chiave del tentativo precedente.
      { idempotencyKey: `payout_rider_${order.id}_t${tentativoRider}_c${daVersareCents}` },
    );

    // Onda 3, R14-012 — TRANSFERRED solo sul turno di questo giro, e un rimborso pieno arrivato nel frattempo storna.
    await registraIlCompensoVersato(transfer.id);

    return { ok: true, transferId: transfer.id };
  } catch (err) {
    logger.error('[stripe] rider transfer failed', err);
    // 156 — Il ritorno a 'HELD' veniva rifiutato dal database, che quello stato
    // non lo prevedeva (vincolo della 119), e l'errore non lo guardava nessuno:
    // il compenso restava in 'PROCESSING', che nessun giro del cron ripesca.
    // Un bonifico fallito una volta non ripartiva mai piu'. La migrazione 124
    // aggiunge lo stato; qui l'errore si vede.
    // Onda 3, R14-008 — e il turno si restituisce solo se è ancora di questo giro.
    await restituisciIlTurnoDelFattorino('bonifico al fattorino non riuscito');
    return { ok: false, code: 'TRANSFER_FAILED', reason: 'Transfer rider fallito' };
  }
}

/** Campi dell'ordine necessari per il claw-back. */
export interface ReversibleOrder {
  id: string;
  payout_status: string | null;
  stripe_transfer_id: string | null;
  seller_payout_cents: number | null;
  /** Totale gia' recuperato con storni precedenti. */
  seller_payout_reversed_cents?: number | null;
  stripe_reversal_id?: string | null;
}

/**
 * Quanto si puo' ancora recuperare dal venditore su questo ordine.
 *
 * Prima il residuo si teneva DENTRO `seller_payout_cents`, decrementandolo a
 * ogni storno. Ma quel campo e' il netto dell'ordine, e lo leggono i guadagni
 * del negoziante, i rendiconti dell'amministrazione e — peggio — il calcolo
 * della quota da recuperare al rimborso successivo: dopo il primo storno
 * parziale tutti quei numeri erano sbagliati. Ora il netto resta fermo e il
 * recuperato si accumula in un campo suo.
 */
export function residuoRecuperabile(order: ReversibleOrder): number {
  const netto = order.seller_payout_cents ?? 0;
  const giaStornato = order.seller_payout_reversed_cents ?? 0;
  return Math.max(0, netto - giaStornato);
}

/**
 * Claw-back: recupera (in tutto o in parte) il transfer già inviato al
 * venditore via transfers.createReversal.
 *
 * - Se il payout non è ancora partito (`payout_status !== 'TRANSFERRED'` o
 *   manca `stripe_transfer_id`) → no-op: il chiamante si limita a rimborsare.
 * - Idempotenza: se `stripe_reversal_id` è già presente → no-op.
 * - `amountCents` = quota da recuperare (default: l'intero netto del venditore),
 *   clampata a `seller_payout_cents`. Su reversal pieno → payout_status='REVERSED'.
 *
 * NB: se il saldo del connected account è insufficiente, Stripe consente
 * comunque il reversal portando il conto a saldo negativo, recuperato dalle
 * vendite/payout futuri del venditore. Nessun branch necessario.
 */
export async function reverseOrderTransfer(
  order: ReversibleOrder & { stripe_refund_id?: string | null },
  amountCents?: number,
  /** Onda 3, R03-004 — lo storno di un rimborso con la sua chiave: vedi `stornoDelRimborsoConLaChiave`. */
  perIlRimborso?: { chiave: string; segno: string },
): Promise<{ reversalId: string | null; reversedCents: number; segnoScritto?: boolean }> {
  if (order.payout_status !== 'TRANSFERRED' || !order.stripe_transfer_id) {
    return { reversalId: null, reversedCents: 0 };
  }

  // Residuo ancora da stornare: netto dell'ordine meno quanto gia' recuperato.
  const maxCents = residuoRecuperabile(order);
  const reverseCents = Math.min(amountCents ?? maxCents, maxCents);
  if (reverseCents <= 0) return { reversalId: null, reversedCents: 0 };

  if (perIlRimborso) return stornoDelRimborsoConLaChiave(order, order.stripe_transfer_id, reverseCents, perIlRimborso);

  const stripe = getStripe();
  // La chiave contiene il TOTALE stornato dopo questa operazione, non
  // l'importo della singola chiamata. Con l'importo singolo due rimborsi
  // parziali dello stesso valore — 20 euro e poi altri 20 — producevano la
  // stessa chiave: Stripe restituiva il primo storno e il secondo non
  // avveniva, lasciando al venditore soldi che andavano recuperati.
  const chiave = `reversal_${order.id}_tot_${(order.seller_payout_reversed_cents ?? 0) + reverseCents}`;
  let reversalId: string;
  let stornati = reverseCents;
  try {
    const reversal = await stripe.transfers.createReversal(
      order.stripe_transfer_id,
      // Onda 3, R14-007 (collaudo) — la chiave anche nei metadati: dopo un errore si cerca fra gli storni.
      { amount: reverseCents, metadata: { order_id: order.id, [METADATO_DELLO_STORNO]: chiave } },
      { idempotencyKey: chiave },
    );
    reversalId = reversal.id;
  } catch (err) {
    /**
     * 28/11/2026 (onda 3, R14-007, collaudo) — PRIMA DI DIVIDERE, LO STORNO DI QUESTA CHIAVE C'È GIÀ?
     *
     * La divisione su più bonifici scattava per QUALUNQUE errore, purché dopo il bonifico di partenza
     * avesse meno del richiesto. Ma con la risposta persa (il tetto dei 10 secondi del client, un 5xx)
     * lo storno su Stripe è avvenuto: il bonifico ha meno proprio perché l'ha appena ripreso. Si stornava
     * di nuovo con chiavi nuove, e al negozio si toglieva due volte (27 € invece di 15 o di 18), col
     * database che registrava solo la seconda parte. Adesso: prima si cerca fra gli storni del bonifico
     * quello con questa chiave nei metadati; se c'è, è questo storno, e si registra. Si divide solo se
     * Stripe ha rifiutato per l'importo (`rifiutoPerLImporto`); ogni altro errore si rilancia com'era.
     */
    const giaFatto = await stornoConLaChiave(order.stripe_transfer_id, METADATO_DELLO_STORNO, chiave, order.id);
    if (giaFatto) {
      logger.warn('[stripe] storno al negozio con la risposta persa: Stripe lo ha fatto, si registra quello', { orderId: order.id, reversalId: giaFatto.id });
      reversalId = giaFatto.id;
      stornati = typeof giaFatto.amount === 'number' && giaFatto.amount > 0 ? giaFatto.amount : reverseCents;
    } else {
      if (!rifiutoPerLImporto(err)) throw err;
      // Onda 3, R14-007 — il bonifico di partenza non ha più tanto da stornare: il resto sta su un altro.
      const suPiuBonifici = await stornoSuPiuBonifici(order, order.stripe_transfer_id, reverseCents, chiave);
      if (!suPiuBonifici) throw err;
      reversalId = suPiuBonifici.reversalId;
      stornati = suPiuBonifici.stornati;
    }
  }

  const admin = getAdminSupabase();
  const isFull = stornati >= maxCents;
  const { error: errAggiorna } = await admin
    .from('orders')
    .update({
      stripe_reversal_id: reversalId,
      // Si accumula il recuperato; il netto dell'ordine non si tocca.
      seller_payout_reversed_cents: (order.seller_payout_reversed_cents ?? 0) + stornati,
      ...(isFull ? { payout_status: 'REVERSED' } : {}),
    })
    .eq('id', order.id);
  if (errAggiorna) {
    // Lo storno su Stripe e' avvenuto: se il database non lo registra, il
    // prossimo giro rischia di stornare due volte. Va visto, non ingoiato.
    logger.error('[stripe] storno registrato su Stripe ma non nel database', {
      orderId: order.id, reversalId, message: errAggiorna.message,
    });
  }

  return { reversalId, reversedCents: stornati };
}

/** Onda 3, R14-007 (collaudo) — il metadato che porta la chiave di uno storno al negozio. */
const METADATO_DELLO_STORNO = 'chiave_storno';

/**
 * 28/11/2026 (onda 3, R14-007, collaudo) — STRIPE HA RIFIUTATO PER L'IMPORTO?
 *
 * Vero solo per il rifiuto di Stripe sulla cifra (richiesta non valida sul parametro `amount`: lo
 * storno chiede più di quello che resta sul bonifico). Un timeout, un errore di rete, un 5xx, un conto
 * che non accetta storni: no. Solo il primo autorizza a dividere lo storno su altri bonifici; con gli
 * altri lo storno può essere avvenuto.
 */
function rifiutoPerLImporto(errore: unknown): boolean {
  if (!errore || typeof errore !== 'object') return false;
  const e = errore as { type?: unknown; rawType?: unknown; param?: unknown; code?: unknown; statusCode?: unknown };
  const richiestaNonValida = e.type === 'StripeInvalidRequestError' || e.rawType === 'invalid_request_error';
  return richiestaNonValida && (e.param === 'amount' || e.code === 'amount_too_large');
}

/**
 * 28/11/2026 (onda 3, R14-007, collaudo) — LO STORNO CON QUESTA CHIAVE, FRA QUELLI DEL BONIFICO.
 *
 * Stripe tiene gli storni di un bonifico per sempre (la chiave di idempotenza solo 24 ore): uno storno
 * che porta la chiave nei metadati si ritrova anche se la risposta si è persa. `null` se non c'è, se il
 * client non sa elencarli (i finti di alcune prove) o se l'elenco non risponde. La usano lo storno della
 * quota del negozio (`reverseOrderTransfer`) e quello di un rimborso con la chiave (R03-004).
 */
async function stornoConLaChiave(
  transferId: string,
  campo: string,
  valore: string,
  orderId: string,
): Promise<{ id: string; amount?: number | null } | null> {
  const stripe = getStripe();
  const elencoDegliStorni = (stripe.transfers as unknown as {
    listReversals?: (id: string, p: { limit: number }) => Promise<{ data?: Array<{ id: string; amount?: number | null; metadata?: Record<string, string> | null }> }>;
  }).listReversals;
  if (typeof elencoDegliStorni !== 'function') return null;
  try {
    const gia = await elencoDegliStorni.call(stripe.transfers, transferId, { limit: 100 });
    return (gia.data ?? []).find((s) => s.metadata?.[campo] === valore) ?? null;
  } catch (e) {
    logger.warn('[stripe] storni del bonifico non letti', { orderId, transferId, e });
    return null;
  }
}

/**
 * 28/11/2026 (onda 3, R14-007) — LA QUOTA RIDATA AL NEGOZIO STA SU UN ALTRO BONIFICO.
 *
 * Dopo una contestazione parziale vinta (lib/stripe/webhook/contestazione-parziale-vinta.ts) la quota
 * stornata all'apertura torna al negozio con un bonifico NUOVO, e sul sito lo stornato scende. Ma su
 * Stripe il bonifico di partenza (`stripe_transfer_id`) resta stornato per quella quota: il residuo del
 * sito (netto meno stornato) è più grande di quello che quel bonifico può ancora restituire. Uno storno
 * pieno successivo (un rimborso pieno, una contestazione persa) chiedeva tutto al bonifico di partenza,
 * Stripe lo rifiutava, e l'ordine finiva REVERSAL_FAILED da sistemare a mano.
 *
 * Quando lo storno viene rifiutato e il bonifico di partenza ha davvero meno del richiesto, si storna
 * quello che gli resta e il resto dagli altri bonifici dello stesso ordine allo stesso negozio (lo stesso
 * gruppo, non il compenso del fattorino). Ogni pezzo ha la sua chiave, ricavata da quella dello storno:
 * un ritentativo sullo stesso stato rifà le stesse richieste. Se neanche così basta, si storna quello
 * che c'è, si registra quello, e si dice agli amministratori cosa manca. `null` se il rifiuto non era
 * per l'importo (lo si rilancia com'era).
 */
async function stornoSuPiuBonifici(
  order: ReversibleOrder,
  transferId: string,
  quantoCents: number,
  chiave: string,
): Promise<{ reversalId: string; stornati: number } | null> {
  const stripe = getStripe();
  let partenza: Stripe.Transfer;
  try {
    partenza = await stripe.transfers.retrieve(transferId);
  } catch {
    return null;
  }
  const restaSu = (t: Stripe.Transfer) => Math.max(0, (t.amount ?? 0) - (t.amount_reversed ?? 0));
  if (!partenza || restaSu(partenza) >= quantoCents) return null;
  const destinazione = typeof partenza.destination === 'string' ? partenza.destination : partenza.destination?.id ?? null;
  let altri: Stripe.Transfer[] = [];
  if (partenza.transfer_group) {
    try {
      const elenco = await stripe.transfers.list({ transfer_group: partenza.transfer_group, limit: 100 });
      altri = (elenco.data ?? []).filter((t) => {
        const dest = typeof t.destination === 'string' ? t.destination : t.destination?.id ?? null;
        return t.id !== partenza.id && dest === destinazione && t.metadata?.order_id === order.id && t.metadata?.kind !== 'rider_fee' && restaSu(t) > 0;
      });
    } catch (e) {
      logger.warn('[stripe] storno su più bonifici: elenco del gruppo non letto, si storna solo dal bonifico di partenza', { orderId: order.id, e });
    }
  }
  let mancano = quantoCents;
  let ultimo: string | null = null;
  for (const t of [partenza, ...altri]) {
    const pezzo = Math.min(restaSu(t), mancano);
    if (pezzo <= 0) continue;
    // Onda 3, R14-007 (collaudo) — anche ogni pezzo porta la sua chiave nei metadati, e un pezzo con la
    // risposta persa si ritrova fra gli storni del suo bonifico invece di rifarlo. Un pezzo che non si
    // fa e non si ritrova ferma la divisione: quello che è uscito si registra, il resto si dice.
    const chiaveDelPezzo = `${chiave}_${t.id}`;
    let storno: { id: string } | null = null;
    try {
      storno = await stripe.transfers.createReversal(
        t.id,
        { amount: pezzo, metadata: { order_id: order.id, [METADATO_DELLO_STORNO]: chiaveDelPezzo } },
        { idempotencyKey: chiaveDelPezzo },
      );
    } catch (e) {
      storno = await stornoConLaChiave(t.id, METADATO_DELLO_STORNO, chiaveDelPezzo, order.id);
      if (!storno) {
        logger.error('[stripe] storno diviso: un pezzo non è riuscito, si registra quello che è uscito', { orderId: order.id, transferId: t.id, e });
        break;
      }
    }
    ultimo = storno.id;
    mancano -= pezzo;
    if (mancano <= 0) break;
  }
  if (!ultimo) return null;
  const stornati = quantoCents - mancano;
  logger.warn('[stripe] storno diviso su più bonifici dello stesso ordine', { orderId: order.id, richiesti: quantoCents, stornati });
  if (mancano > 0) {
    await notifyAdmins(
      'Quota del negozio da recuperare a mano',
      `Sull'ordine ${order.id} andavano ripresi al negozio ${formatPriceFromCents(quantoCents)}: sui suoi bonifici Stripe ce n'erano solo ` +
        `${formatPriceFromCents(stornati)}, ripresi. Mancano ${formatPriceFromCents(mancano)}: guarda su Stripe (Connect → i bonifici dell'ordine → Storni).`,
      '/admin/orders',
      { unaVoltaPer: `storno-diviso:${chiave}` },
    ).catch(() => undefined);
  }
  return { reversalId: ultimo, stornati };
}

/**
 * 28/11/2026 (onda 3, R03-004, collaudo) — LO STORNO DI UN RIMBORSO CON LA CHIAVE SI FA UNA VOLTA SOLA.
 *
 * Sul bonifico già partito la quota del negozio si riprende con uno storno, e il segno del rimborso in
 * credito finito (`wallet:<chiave>`) si scriveva dopo, a parte. La chiave dello storno porta il totale
 * stornato (`reversal_<id>_tot_<n>`): un processo morto fra lo storno registrato e il segno lasciava il
 * totale già cresciuto, e la ripresa stornava una seconda volta con una chiave nuova. Qui:
 *  · lo storno porta la chiave del rimborso nei metadati e nella chiave di Stripe, e prima di farlo si
 *    guarda fra gli storni del bonifico se c'è già (Stripe li tiene per sempre, la chiave 24 ore);
 *  · il totale stornato e il segno si scrivono nella stessa scrittura, condizionata ai valori letti: o
 *    tutte e due o nessuna. Se nel frattempo il segno c'è, l'ha scritto un altro tentativo: si lascia.
 * Uno storno su Stripe che il database non registra resta un errore nel log, come prima.
 */
async function stornoDelRimborsoConLaChiave(
  order: ReversibleOrder & { stripe_refund_id?: string | null },
  transferId: string,
  reverseCents: number,
  r: { chiave: string; segno: string },
): Promise<{ reversalId: string | null; reversedCents: number; segnoScritto?: boolean }> {
  const stripe = getStripe();
  // Senza l'elenco degli storni resta la chiave di Stripe, stabile per questo rimborso (24 ore).
  let reversal: { id: string; amount?: number | null } | null = await stornoConLaChiave(transferId, 'chiave_rimborso', r.chiave, order.id);
  if (!reversal) {
    reversal = await stripe.transfers.createReversal(
      transferId,
      { amount: reverseCents, metadata: { order_id: order.id, chiave_rimborso: r.chiave } },
      { idempotencyKey: `reversal_${order.id}_rimborso_${r.chiave}` },
    );
  }
  const stornati = typeof reversal.amount === 'number' && reversal.amount > 0 ? reversal.amount : reverseCents;

  const admin = getAdminSupabase();
  const netto = order.seller_payout_cents ?? 0;
  let letto: number | null = order.seller_payout_reversed_cents ?? null;
  let elencoLetto: string | null = order.stripe_refund_id ?? null;
  for (let tentativo = 0; tentativo < TENTATIVI_SU_UN_ORDINE_CHE_CAMBIA; tentativo++) {
    if (rimborsiGiaScritti({ stripe_refund_id: elencoLetto }).has(r.segno)) {
      return { reversalId: reversal.id, reversedCents: 0, segnoScritto: true };
    }
    const totale = (letto ?? 0) + stornati;
    let scrittura = admin
      .from('orders')
      .update({
        stripe_reversal_id: reversal.id,
        seller_payout_reversed_cents: totale,
        ...(totale >= netto ? { payout_status: 'REVERSED' } : {}),
        stripe_refund_id: elencoDaScrivere(rimborsiGiaScritti({ stripe_refund_id: elencoLetto }), [r.segno]),
      })
      .eq('id', order.id);
    scrittura = letto === null ? scrittura.is('seller_payout_reversed_cents', null) : scrittura.eq('seller_payout_reversed_cents', letto);
    scrittura = elencoLetto === null ? scrittura.is('stripe_refund_id', null) : scrittura.eq('stripe_refund_id', elencoLetto);
    const { data: scritti, error } = await scrittura.select('id');
    if (error) {
      logger.error('[stripe] storno registrato su Stripe ma non nel database', { orderId: order.id, reversalId: reversal.id, message: error.message });
      return { reversalId: reversal.id, reversedCents: stornati, segnoScritto: false };
    }
    if (scritti && scritti.length > 0) return { reversalId: reversal.id, reversedCents: stornati, segnoScritto: true };
    const { data: ora, error: errOra } = await admin
      .from('orders')
      .select('seller_payout_reversed_cents, stripe_refund_id')
      .eq('id', order.id)
      .single();
    if (errOra || !ora) break;
    letto = (ora as { seller_payout_reversed_cents?: number | null }).seller_payout_reversed_cents ?? null;
    elencoLetto = (ora as { stripe_refund_id?: string | null }).stripe_refund_id ?? null;
  }
  logger.error('[stripe] storno registrato su Stripe ma non nel database: l ordine cambia a ogni tentativo', { orderId: order.id, reversalId: reversal.id });
  return { reversalId: reversal.id, reversedCents: stornati, segnoScritto: false };
}

/** Campi necessari per recuperare il compenso versato al fattorino. */
export interface RiderReversibleOrder {
  id: string;
  rider_id?: string | null;
  rider_transfer_id: string | null;
  rider_payout_status: string | null;
  /** 061 — quanto del compenso è già rientrato: serve al residuo e alla chiave. */
  rider_payout_reversed_cents?: number | null;
  rider_fee_cents?: number | null;
  shipping_cost?: number | string | null;
}

/**
 * Recupera il compenso già versato al fattorino.
 *
 * Perché serviva: su un rimborso totale o su una contestazione persa il codice
 * stornava soltanto il transfer del VENDITORE. Il compenso del fattorino
 * restava versato: la piattaforma restituiva l'intero incasso al cliente e
 * teneva la perdita su di sé, ordine dopo ordine. In tutto il codice
 * `rider_transfer_id` compariva in due punti soli — quando si scrive e quando
 * Stripe conferma uno storno — segno che nessuno lo aveva mai recuperato.
 */
export async function reverseRiderTransfer(
  order: RiderReversibleOrder,
  amountCents?: number,
): Promise<{ reversalId: string | null; reversedCents: number }> {
  if (order.rider_payout_status !== 'TRANSFERRED' || !order.rider_transfer_id) {
    return { reversalId: null, reversedCents: 0 };
  }

  const versato = order.rider_fee_cents != null
    ? order.rider_fee_cents
    : Math.round(Number(order.shipping_cost ?? 0) * 100);
  // 061 — Il residuo si calcola come per il venditore: quanto è stato versato
  // meno quanto è già rientrato. Senza contatore, due storni parziali sullo
  // stesso ordine si sommavano oltre il versato.
  const giaStornato = order.rider_payout_reversed_cents ?? 0;
  const residuo = Math.max(0, versato - giaStornato);
  const reverseCents = Math.min(amountCents ?? residuo, residuo);
  if (reverseCents <= 0) return { reversalId: null, reversedCents: 0 };

  const stripe = getStripe();
  const reversal = await stripe.transfers.createReversal(
    order.rider_transfer_id,
    { amount: reverseCents, metadata: { order_id: order.id, kind: 'rider_fee' } },
    // 061 — La chiave portava l'importo del singolo storno: due storni dello
    // stesso importo sullo stesso ordine avevano la stessa chiave e il secondo
    // non avveniva. Ora porta il totale cumulato, come per il venditore.
    { idempotencyKey: `reversal_rider_${order.id}_tot_${giaStornato + reverseCents}` },
  );

  const admin = getAdminSupabase();
  const totaleStornato = giaStornato + reverseCents;
  const { error } = await admin
    .from('orders')
    .update({
      rider_payout_reversed_cents: totaleStornato,
      // 049 — 'REVERSED' era rifiutato dal vincolo del database (migrazione 081)
      // e l'errore veniva solo scritto nel log: uno storno che nei conti non
      // esisteva. La migrazione 119 aggiunge lo stato; qui l'errore si vede.
      rider_payout_status: totaleStornato >= versato ? 'REVERSED' : 'TRANSFERRED',
    })
    .eq('id', order.id);
  if (error) {
    logger.error('[stripe] storno compenso rider non registrato nel database', {
      orderId: order.id, reversalId: reversal.id, message: error.message,
    });
    throw new Error(`storno rider non registrato: ${error.message}`);
  }

  return { reversalId: reversal.id, reversedCents: reverseCents };
}

export interface RefundOrderOpts {
  orderId: string;
  /** Importo da rimborsare al buyer, in centesimi (parziale o totale). */
  amountCents: number;
  reason?: string;
  metadata?: Record<string, string>;
  notifyBuyer?: boolean;
  /** Idempotency-Key Stripe stabile (es. `return_<id>` / `dispute_<id>`). */
  idempotencyKey?: string;
  /**
   * 30/10/2026 — DI CHI SONO I SOLDI CHE TORNANO AL CLIENTE.
   *
   * Di norma un rimborso parziale si toglie al negozio in proporzione alla sua quota
   * (`amountCents × seller_payout_cents / lordo`): è giusto quando torna indietro merce.
   * Non lo è quando torna una voce che il negozio non ha mai incassato. Il caso vero è l'euro
   * della veloce non confermata (lib/ordini/veloce-non-confermata.ts): sta dentro
   * `delivery_fee_cents` e resta a MyCity (lib/constants.ts, SUPPLEMENTO_CONSEGNA_CENTS).
   * Sulla veloce di Maria (19 €, al forno 13,50 €) la proporzione toglieva 71 centesimi al forno.
   *
   * Chi chiede il rimborso dice qui quanti centesimi escono dalla quota del negozio (0 per
   * l'euro della veloce). Non può superare il rimborso né la quota. Assente = la proporzione.
   */
  quotaNegozioCents?: number;
  /**
   * 3/9/2026 — ANNULLARE L'ORDINE E RESTITUIRE TUTTO SONO DUE COSE DIVERSE.
   *
   * Fin qui erano la stessa cosa: solo un rimborso PIENO annullava la consegna
   * e rimetteva la merce a scaffale. Va bene finché le due cose coincidono, ma
   * non coincidono sempre. Il caso vero è «cliente assente»: il fattorino è
   * andato, ha suonato, non ha trovato nessuno. La merce torna al negozio — e
   * quindi va rimessa a magazzino — ma al cliente si restituisce l'ordine AL
   * NETTO della consegna, perché quel viaggio è stato fatto davvero e il
   * fattorino va pagato. Chiedere l'annullo passando meno soldi non
   * funzionava: essendo il rimborso parziale, la merce restava «venduta» e
   * l'ordine restava aperto.
   *
   * Con questo, chi decide dichiara la cosa che sa: «questo ordine è chiuso,
   * la merce è tornata». L'importo resta l'importo.
   *
   * COSA NON DECIDE: il compenso del fattorino non si recupera (il viaggio c'è
   * stato) e lo stato del bonifico al negozio NON viene toccato — dal negozio
   * si è già ripresa la quota proporzionale al rimborso, e se al netto gli
   * resta qualcosa quella resta una decisione di chi governa il caso, non di
   * questa funzione.
   *
   * ⚠️ 8/9/2026 — PRIMA DI COLLEGARE QUESTA BANDIERA A UNA ROTTA VERA, LA
   * MIGRAZIONE 160 DEVE ESSERE APPLICATA.
   * Chiudere l'ordine rimette la merce a scaffale, e `restore_stock_for_order`
   * è una somma senza segno di «già fatto». Finché a chiudere era solo il
   * rimborso pieno la seconda somma era impossibile per costruzione; con
   * l'annullo dichiarato no: 25,00 su 30,00 chiudono l'ordine, e i 5,00 che
   * restano possono uscire dopo. La difesa nel codice
   * (`lib/ordini/rimessa-a-scaffale.ts`) copre gli ordini che l'annullo segna
   * `CANCELED` — cioè il caso per cui la bandiera è nata, il fattorino per
   * strada. NON copre un ordine già `DELIVERED` né uno in contanti: lì la
   * traccia non viene scritta apposta (difetto 054 e riconciliazione del
   * contante), e il segno lo mette solo il database con la 160.
   */
  annullaLOrdine?: boolean;
  /**
   * 16/10/2026 (riesame del lotto) — L'ORDINE L'HA ANNULLATO CHI CHIAMA, ADESSO.
   *
   * Il giro degli ordini mai accettati scrive `CANCELED` PRIMA di chiedere il
   * rimborso. La regola della merce (`lib/ordini/rimessa-a-scaffale.ts`) legge
   * «già annullato e già rimborsato in parte» come «chiuso da un rimborso
   * precedente, la merce è già tornata». Ma un rimborso parziale dal cruscotto
   * Stripe su un ordine ancora nuovo la merce non la rimette: la quantità
   * dell'ordine restava fuori dal magazzino per sempre. Con questa bandiera chi
   * chiama dice «l'annullo è mio, di adesso, e nessuno ha rimesso la merce».
   */
  annullatoDaChiChiama?: boolean;
  /**
   * R31-022 — LA MERCE NON C'È PIÙ IN NEGOZIO: l'ha già ritirata il fattorino, o l'ha il cliente.
   * Chi annulla un ordine in viaggio lo dice, e la merce non torna in vendita da sola: un pezzo
   * fantasma lo scopre un cliente che ha già pagato (lib/ordini/annulla.ts, annullo dell'amministrazione).
   */
  merceNonTorna?: boolean;
  /**
   * Quando il cliente ha chiesto il reso (`returns.created_at`). Sui contanti
   * l'avviso del bonifico da fare dice da lì il termine dei 14 giorni.
   */
  resoChiestoIl?: string | null;
}

/** Quello che `refundOrder` restituisce a chi lo chiama. */
export interface EsitoRimborso {
  /** Id del rimborso Stripe, oppure `wallet:<chiave>` / `bonifico:<centesimi>:<chiave>` per i contanti. */
  refundId: string;
  /** Quota ripresa al negozio da questa chiamata, in centesimi. */
  reversedCents: number;
  /**
   * R76 — IL VERDETTO DI CHI HA MOSSO I SOLDI: il cliente ha riavuto l'intero
   * lordo dell'ordine. Chi deve decidere «integrale o no» usa questo, non un
   * secondo conto fatto su un'altra base.
   */
  pieno: boolean;
  /** R71 · R25 — come sono tornati i soldi. */
  modo: ModoDelRimborso;
  /** Quanto e' tornato davvero, in centesimi: puo' essere meno di quanto chiesto. */
  importoCents: number;
  /** Di cui accreditato come credito MyCity (ordini in contanti). */
  creditoCents: number;
  /** Di cui da pagare col bonifico, a mano (ordini in contanti). */
  bonificoCents: number;
}

/**
 * Routine canonica "rimborso reale + claw-back se già pagato + update DB +
 * email buyer". Usata da resi e dispute interne.
 *
 * Decisione economica: sui rimborsi la piattaforma RESTITUISCE la commissione
 * → dal venditore si recupera SOLO la sua quota netta proporzionale
 * (`amountCents * seller_payout_cents / total_cents`), mai la fee.
 *
 * NON usata dal webhook charge.refunded (lì il refund è già Stripe-initiated:
 * basta reverseOrderTransfer + sync DB).
 */
/**
 * Email best-effort di rimborso al buyer (riusata dal path carta e da quello COD).
 *
 * R25 — L'email dice il modo vero: carta, credito o bonifico. Prima diceva a
 * tutti «arriverà sul tuo metodo di pagamento entro 5-10 giorni», anche a chi
 * aveva gia' il credito in tasca.
 *
 * 17/10/2026 — L'indirizzo arriva gia' letto (`emailDelCliente`, prima dei
 * soldi). Sui contanti la risposta va alla casella dei contatti pubblici: e' li'
 * che il cliente manda l'IBAN, e li' arriva anche l'avviso del bonifico da fare.
 */
async function notifyRefundBuyer(
  buyerEmail: string | null,
  orderId: string,
  amountCents: number,
  opts: RefundOrderOpts,
  riparto: RipartoDelRimborso,
  /** R03-002 — L'account del cliente: se Resend rifiuta l'email, la coda la rimanda a lui. */
  buyerId: string | null = null,
  /**
   * Onda 3, R14-018 — Il rimborso di cui si dà notizia (id Stripe, o il segno dei contanti): la chiave di
   * idempotenza dell'email. La ripresa di un rimborso già uscito la rimanda, e se il primo tentativo
   * l'aveva già spedita Resend riconosce la chiave e non la rispedisce (24 ore).
   */
  rimborsoId: string | null = null,
): Promise<'partita' | 'non-partita' | 'non-richiesta'> {
  if (!opts.notifyBuyer || !buyerEmail) return 'non-richiesta';
  try {
    const t = refundIssuedTemplate({
      orderId,
      amount: amountCents / 100,
      reason: opts.reason ?? null,
      modo: riparto.modo,
      creditoEuro: riparto.creditoCents / 100,
      bonificoEuro: riparto.bonificoCents / 100,
    });
    const res = await sendEmail({
      to: buyerEmail,
      subject: t.subject,
      html: t.html,
      text: t.text,
      ...(riparto.modo === 'carta' ? {} : { replyTo: indirizzoContatto('info') }),
      rimandaA: buyerId,
      ...(rimborsoId ? { idempotencyKey: `rimborso-emesso:${orderId}:${rimborsoId}` } : {}),
    });
    // 5/11/2026 — Con la posta spenta (o un rifiuto) `sendEmail` non lancia: risponde ok=false.
    if (res && (res as { ok?: boolean }).ok === false) {
      logger.warn('[refundOrder] email del rimborso al cliente non partita', { orderId });
      return 'non-partita';
    }
    return 'partita';
  } catch (e) {
    logger.warn('[refundOrder] invio email buyer fallito', e);
    return 'non-partita';
  }
}

/**
 * 17/10/2026 — L'EMAIL DEL CLIENTE SI LEGGE PRIMA DEI SOLDI.
 *
 * Il bonifico dei contanti si paga a chi risponde all'email del rimborso: chi
 * amministra prende l'IBAN solo da quell'indirizzo, e l'avviso glielo scrive.
 * Si legge una volta, prima di prenotare l'importo, cosi' un guasto non lascia
 * niente da togliere.
 *  · ordine senza cliente (`user_id` vuoto) o utente che non esiste piu' → `null`:
 *    l'account e' stato cancellato, e l'avviso lo dice;
 *  · lettura caduta → errore: si riprova. Trattarla come «nessuna email» avrebbe
 *    lasciato senza richiesta dell'IBAN un cliente che c'e'.
 */
async function emailDelCliente(
  admin: ReturnType<typeof getAdminSupabase>,
  userId: string | null | undefined,
): Promise<string | null> {
  if (!userId) return null;
  let risposta: Awaited<ReturnType<typeof admin.auth.admin.getUserById>>;
  try {
    risposta = await admin.auth.admin.getUserById(userId);
  } catch (err) {
    throw new Error(`refundOrder: email del cliente non letta, riprovare (${err instanceof Error ? err.message : 'errore'})`);
  }
  const { data, error } = risposta;
  if (error) {
    const e = error as { status?: number; code?: string };
    if (e.status === 404 || e.code === 'user_not_found') return null;
    throw new Error(`refundOrder: email del cliente non letta, riprovare (${error.message})`);
  }
  return data?.user?.email ?? null;
}

/** Quante volte si rilegge un ordine che un altro percorso sta cambiando nello stesso momento. */
const TENTATIVI_SU_UN_ORDINE_CHE_CAMBIA = 5;

/**
 * LA QUOTA DEL NEGOZIO SU UN RIMBORSO ANTICIPATO, PER TUTTI E DUE I MODI DI PAGARE.
 *
 * Quando si rimborsa un ordine il cui bonifico al negozio NON è ancora partito,
 * `reverseOrderTransfer` non ha niente da stornare e risponde zero: giusto, il
 * bonifico non c'è. Ma se ci si ferma lì, al momento del pagamento il negozio
 * riceve il netto pieno, rimborso compreso, e la differenza la mette MyCity.
 *
 * Questa funzione la registra in `seller_payout_reversed_cents`, così il
 * pagamento successivo versa il residuo, che è quello che al negozio spetta
 * davvero.
 *
 * PERCHÉ È UNA FUNZIONE SOLA (21/8/2026). Questo blocco esisteva solo nel ramo
 * dei contanti. Il ramo della carta non aveva niente di equivalente, e non è il
 * caso raro: il bonifico parte un'ora dopo la consegna, mentre resi e reclami
 * arrivano dopo. Ogni reso pagato con carta prima del bonifico era una perdita
 * della piattaforma, in silenzio. Con due copie il difetto poteva nascere una
 * volta sola; con una copia sola non può nascere affatto.
 *
 * @returns i centesimi effettivamente addebitati al negozio da questa chiamata.
 */
async function addebitaQuotaVenditoreSeNonPagato(
  admin: ReturnType<typeof getAdminSupabase>,
  order: {
    id: string;
    payout_status?: string | null;
    seller_payout_cents?: number | null;
    seller_payout_reversed_cents?: number | null;
    stripe_refund_id?: string | null;
  },
  sellerShare: number,
  giaStornato: number,
  /**
   * 28/11/2026 (onda 3, R03-004) — IL SEGNO DEL RIMBORSO IN CREDITO VA NELLA STESSA SCRITTURA DELLA QUOTA.
   *
   * Il segno `wallet:<chiave>` dice a una ripresa «questo rimborso è finito, quota del negozio compresa»
   * (vedi `refundOrder`). Si scriveva DOPO la quota, con una scrittura a parte: un tentativo morto (o una
   * scrittura caduta, nello stesso guasto che fa cadere la scrittura sul reso) fra le due lasciava la
   * quota tolta e il segno assente. Alla ripresa coi passi normali il rimborso sembrava da finire e la
   * quota si toglieva una seconda volta: al negozio 36 € invece di 18. Adesso, quando la quota si toglie
   * dal bonifico da fare, il segno entra nella stessa scrittura: o tutte e due o nessuna.
   */
  segno?: string,
): Promise<{ cents: number; segnoScritto: boolean; recuperoNonRiuscito?: string; statoAllaScrittura?: string | null; scritturaCaduta?: string }> {
  const fermo = { cents: giaStornato, segnoScritto: false };
  // R04-005 — «Non sono riuscito a scriverla» non è «niente da togliere»: chi chiama deve saperlo.
  const caduta = (motivo: string) => ({ ...fermo, scritturaCaduta: motivo });
  if (giaStornato !== 0 || sellerShare <= 0 || order.payout_status === 'TRANSFERRED') return fermo;
  // 13/11/2026 (R17-024) — Il bonifico è già uscito e uno storno di prima non è riuscito: il giro non lo
  // paga più, quindi una quota «tolta dal bonifico da fare» resterebbe solo sulla carta. Si riprende a
  // mano (vedi `refundOrder`), come fa il rimborso dal cruscotto (rimborsi-da-fuori.ts, 'a-mano').
  if (order.payout_status === 'REVERSAL_FAILED') return fermo;

  /**
   * 16/10/2026 (quinto riesame del lotto) — LA QUOTA SI SOMMA A QUELLA DI ADESSO.
   *
   * Si riscriveva «quota letta all'inizio + questa», senza condizioni. Ma fra la
   * lettura e qui c'è la chiamata a Stripe, e in quel secondo il rimborso
   * respinto dalla banca può ridare al negozio la sua parte. Un caso: ordine da
   * 40 €, quota tolta 12,15 €, la banca respinge un rimborso da 5 € (−4,05)
   * mentre ne parte uno nuovo da 5 € (+4,05): il giusto è 12,15, si scriveva
   * 16,20 e il negozio perdeva 4,05 €. Adesso la scrittura passa solo se la
   * quota è ancora quella letta; se no si rilegge e si somma a quella nuova.
   */
  const nettoVenditore = order.seller_payout_cents ?? 0;
  let letto: number | null = order.seller_payout_reversed_cents ?? null;
  let elencoLetto: string | null = order.stripe_refund_id ?? null;
  let statoLetto: string | null = order.payout_status ?? null;
  for (let tentativo = 0; tentativo < TENTATIVI_SU_UN_ORDINE_CHE_CAMBIA; tentativo++) {
    // R03-004 — Il segno c'è già: un altro tentativo della stessa chiave ha finito, quota compresa.
    if (segno && rimborsiGiaScritti({ stripe_refund_id: elencoLetto }).has(segno)) return { cents: 0, segnoScritto: true };
    const giaAddebitato = letto ?? 0;
    const nuovoAddebito = Math.min(giaAddebitato + sellerShare, nettoVenditore);
    const valori: Record<string, unknown> = { seller_payout_reversed_cents: nuovoAddebito };
    if (segno) valori.stripe_refund_id = elencoDaScrivere(rimborsiGiaScritti({ stripe_refund_id: elencoLetto }), [segno]);
    // Onda 3, R03-005 — «Tolta dal bonifico da fare» vale solo finché il bonifico non è registrato come
    // partito: la scrittura passa solo se lo stato del bonifico è ancora quello letto. Se è diventato
    // TRANSFERRED la quota si riprende con lo storno (qui sotto). Il giro che registra il bonifico guarda
    // la quota nella sua stessa scrittura (`riprendiLaQuotaArrivataDuranteIlBonifico`): una quota scritta
    // prima di lui la riprende lui, una scritta dopo non passa da qui.
    let scrittura = admin.from('orders').update(valori).eq('id', order.id);
    scrittura = statoLetto === null ? scrittura.is('payout_status', null) : scrittura.eq('payout_status', statoLetto);
    scrittura = letto === null
      ? scrittura.is('seller_payout_reversed_cents', null)
      : scrittura.eq('seller_payout_reversed_cents', letto);
    if (segno) {
      scrittura = elencoLetto === null ? scrittura.is('stripe_refund_id', null) : scrittura.eq('stripe_refund_id', elencoLetto);
    }
    const { data: scritti, error: errQuota } = await scrittura.select('id');
    if (errQuota) {
      logger.error('[refundOrder] quota venditore non addebitata', {
        orderId: order.id, message: errQuota.message,
      });
      return caduta(errQuota.message);
    }
    // Onda 3, R14-013 — con lo stato del bonifico su cui la quota si è scritta davvero: se nel frattempo il
    // bonifico a mano è stato segnato fatto (PAID_MANUALLY), l'avviso giusto è «riprendi», non «già tolta».
    if (scritti && scritti.length > 0) return { cents: nuovoAddebito - giaAddebitato, segnoScritto: !!segno, statoAllaScrittura: statoLetto };

    const { data: ora, error: errLettura } = await admin
      .from('orders')
      .select('id, seller_payout_cents, seller_payout_reversed_cents, stripe_refund_id, payout_status, stripe_transfer_id, stripe_reversal_id')
      .eq('id', order.id)
      .single();
    if (errLettura || !ora) {
      logger.error('[refundOrder] quota venditore non addebitata: ordine cambiato e non riletto', {
        orderId: order.id, message: errLettura?.message,
      });
      return caduta(`ordine cambiato e non riletto${errLettura?.message ? `: ${errLettura.message}` : ''}`);
    }
    const adesso = ora as ReversibleOrder & { stripe_refund_id?: string | null };
    // R03-005 — Il bonifico al negozio è partito mentre il rimborso usciva (era PROCESSING): la quota
    // non si toglie più da un bonifico da fare, si storna da quello partito.
    if (adesso.payout_status === 'TRANSFERRED') {
      try {
        const { reversedCents } = await reverseOrderTransfer(adesso, sellerShare);
        logger.warn('[refundOrder] bonifico partito durante il rimborso: quota del negozio stornata', { orderId: order.id, centesimi: reversedCents });
        return { cents: reversedCents, segnoScritto: false };
      } catch (err) {
        const motivo = err instanceof Error ? err.message : 'errore sconosciuto';
        logger.error('[refundOrder] bonifico partito durante il rimborso: storno della quota non riuscito', { orderId: order.id, centesimi: sellerShare, motivo });
        return { cents: 0, segnoScritto: false, recuperoNonRiuscito: motivo };
      }
    }
    if (adesso.payout_status === 'REVERSAL_FAILED') return fermo;
    letto = adesso.seller_payout_reversed_cents ?? null;
    elencoLetto = adesso.stripe_refund_id ?? null;
    statoLetto = adesso.payout_status ?? null;
  }
  logger.error('[refundOrder] quota venditore non addebitata: l ordine cambia a ogni tentativo', { orderId: order.id });
  return caduta('l ordine cambia a ogni tentativo');
}

/**
 * 16/10/2026 (quinto riesame del lotto) — IL RIMBORSO SI AGGIUNGE ALL'ELENCO DI ADESSO.
 *
 * L'elenco si rimetteva insieme da quello letto all'inizio di `refundOrder`.
 * Se nel frattempo il rimborso respinto dalla banca ci aveva scritto il suo
 * segno «respinto:…» (o il webhook l'id di un rimborso dal cruscotto), la
 * riscrittura lo cancellava: al passaggio successivo dello stesso avviso il
 * rimborsato scendeva una seconda volta, e agli amministratori arrivavano due
 * avvisi «va rimborsato in un altro modo». Adesso si scrive solo se l'elenco è
 * ancora quello letto; se no si rilegge e si aggiunge a quello nuovo.
 */
async function aggiungiAllElencoDeiRimborsi(
  admin: ReturnType<typeof getAdminSupabase>,
  orderId: string,
  elencoLetto: string | null,
  nuovo: string,
  /**
   * 17/10/2026 — Altri campi da scrivere NELLA STESSA scrittura: per il bonifico
   * dei contanti, lo stato del pagamento. Cosi' un ordine «rimborsato» senza il
   * segno del bonifico non puo' esistere.
   */
  insieme: Record<string, unknown> = {},
): Promise<{ message: string } | null> {
  let letto = elencoLetto;
  for (let tentativo = 0; tentativo < TENTATIVI_SU_UN_ORDINE_CHE_CAMBIA; tentativo++) {
    const elenco = elencoDaScrivere(rimborsiGiaScritti({ stripe_refund_id: letto }), [nuovo]);
    if (elenco === (letto ?? '') && Object.keys(insieme).length === 0) return null;
    let scrittura = admin.from('orders').update({ stripe_refund_id: elenco, ...insieme }).eq('id', orderId);
    scrittura = letto === null ? scrittura.is('stripe_refund_id', null) : scrittura.eq('stripe_refund_id', letto);
    const { data: scritti, error } = await scrittura.select('id');
    if (error) return error;
    if (scritti && scritti.length > 0) return null;

    const { data: ora, error: errLettura } = await admin.from('orders').select('stripe_refund_id').eq('id', orderId).single();
    if (errLettura || !ora) return errLettura ?? { message: 'ordine non riletto' };
    letto = (ora as { stripe_refund_id?: string | null }).stripe_refund_id ?? null;
  }
  return { message: 'l elenco dei rimborsi cambia a ogni tentativo' };
}

/**
 * LA GEMELLA: rimette l'ordine com'era prima del bonifico (17/10/2026).
 *
 * Se dopo il segno del bonifico un passo cade (l'avviso, il credito), il rimborso
 * non e' registrato e si torna indietro: via il segno e lo stato del pagamento di
 * prima. Non lancia: se non riesce lo scrive nei log.
 *
 * Collaudo del 17/10 — SI GUARDA L'ORDINE DI ADESSO, NON QUELLO CHE SI CREDE DI
 * AVER SCRITTO.
 *  · Il segno: la scrittura puo' arrivare al database e la risposta perdersi. Chi
 *    tornava indietro solo con la risposta arrivata lasciava sull'ordine un segno
 *    senza avviso e senza prenotazione, e `avanza` lo registrava come un rimborso
 *    fatto che nessuno avrebbe pagato. Si rilegge l'elenco: se il segno c'e', via.
 *  · Lo stato: un altro rimborso sullo stesso ordine puo' essere passato nel
 *    frattempo (un reclamo mentre il reso cadeva), e rimettere «pagato» lasciava
 *    il suo bonifico su un ordine non rimborsato. Lo stato si ricalcola da quello
 *    che resta prenotato senza di noi: se resta qualcosa e' un rimborso parziale
 *    (il tetto della prenotazione e' il lordo, e una parte era nostra), e la
 *    partita del negozio chiusa da un rimborso «pieno» si riapre; se non resta
 *    niente, torna lo stato di prima.
 */
async function rimettiLOrdineComEra(
  admin: ReturnType<typeof getAdminSupabase>,
  orderId: string,
  segno: string,
  nostraPrenotazioneCents: number,
  diPrima: { payment_status: string | null; payout_status: string | null },
): Promise<void> {
  for (let tentativo = 0; tentativo < TENTATIVI_SU_UN_ORDINE_CHE_CAMBIA; tentativo++) {
    const { data: ora, error: errLettura } = await admin
      .from('orders')
      .select('stripe_refund_id, refunded_amount_cents, payout_status')
      .eq('id', orderId)
      .single();
    if (errLettura || !ora) break;
    const adesso = ora as { stripe_refund_id?: string | null; refunded_amount_cents?: number | null; payout_status?: string | null };
    const letto = adesso.stripe_refund_id ?? null;
    const elenco = rimborsiGiaScritti({ stripe_refund_id: letto });
    // La scrittura del segno non era arrivata: non c'e' niente da togliere.
    if (!letto || !elenco.has(segno)) return;
    const restano = [...elenco].filter((id) => id !== segno);
    const prenotatiDaAltri = Number(adesso.refunded_amount_cents ?? 0) - nostraPrenotazioneCents;
    const { data: scritti, error } = await admin
      .from('orders')
      .update({
        stripe_refund_id: restano.length > 0 ? restano.join(',') : null,
        payment_status: prenotatiDaAltri > 0 ? 'PARTIALLY_REFUNDED' : diPrima.payment_status,
        ...(adesso.payout_status === 'REFUNDED' || adesso.payout_status === 'REVERSED'
          ? { payout_status: diPrima.payout_status }
          : {}),
      })
      .eq('id', orderId)
      .eq('stripe_refund_id', letto)
      .select('id');
    if (error) break;
    if (scritti && scritti.length > 0) return;
  }
  logger.error('[refundOrder] ordine non rimesso com era dopo il rimborso tornato indietro', { orderId, segno });
}

/**
 * 13/11/2026 (R17-020) — GLI STATI SI SCRIVONO SUL RIMBORSATO DI ADESSO.
 *
 * `refundOrder` decide «pieno» prima di chiamare Stripe, e l'ultima scrittura metteva payment_status e
 * payout_status filtrando solo per id. Ma mentre Stripe esegue il rimborso la banca può respingerne uno
 * vecchio: il gestore abbassa il rimborsato (40 → 35 €), scrive «rimborsato in parte» e lascia il
 * bonifico al negozio in attesa. Subito dopo qui si riscriveva REFUNDED e REFUNDED: 35 € su 40 con
 * l'ordine «rimborsato del tutto», il bonifico chiuso e il negozio senza i 4,05 € che gli restavano.
 * Adesso la scrittura passa solo se il rimborsato è ancora quello lasciato da `accumula_rimborso`; se
 * no si rilegge e i due stati si ricavano dal rimborsato di adesso confrontato col lordo: se non è più
 * pieno, «rimborsato in parte» e il bonifico al negozio non si chiude.
 */
async function scriviLoStatoDelRimborso(
  admin: ReturnType<typeof getAdminSupabase>,
  orderId: string,
  stato: Record<string, unknown>,
  rimborsatoLasciato: number,
  lordoCents: number,
  /** Onda 3, R14-013 — lo stato del bonifico al negozio da cui si parte: `payout_status` si scrive solo sopra quello. */
  bonificoLetto?: string | null,
): Promise<{ error: { message: string } | null; bonificoDiAdesso?: string | null }> {
  // I soldi sono già usciti: una scrittura che lancia invece di rispondere non fa cadere il rimborso,
  // diventa l'errore che chi chiama dice agli amministratori.
  try {
    return await scriviLoStatoSulRimborsatoDiAdesso(admin, orderId, stato, rimborsatoLasciato, lordoCents, bonificoLetto);
  } catch (e) {
    return { error: { message: e instanceof Error ? e.message : 'scrittura dello stato caduta' } };
  }
}

/** Onda 3, R14-013 — stati del bonifico al negozio già chiusi da qualcun altro: il rimborso pieno non ci scrive sopra. */
const STATI_DEL_BONIFICO_GIA_CHIUSI: readonly string[] = ['REVERSED', 'REVERSAL_FAILED', 'REFUNDED'];

/**
 * 28/11/2026 (onda 3, R14-013) — LO STATO DEL BONIFICO SI SCRIVE SOLO SOPRA QUELLO CHE SI È VISTO.
 *
 * Il rimborso pieno scriveva `payout_status` (REFUNDED, o REVERSED se il bonifico era partito)
 * filtrando solo sul rimborsato. Ma fra la lettura dell'ordine e questa scrittura altri cambiano lo
 * stato del bonifico: Nicola segna «Bonifico fatto» (HELD → PAID_MANUALLY), il giro dei bonifici
 * registra e storna (REVERSED). La scrittura ci passava sopra senza saperlo. Adesso passa solo sullo
 * stato visto; se è cambiato si rilegge: su un bonifico ancora aperto il rimborso pieno lo chiude come
 * se l'avesse trovato così (sul bonifico a mano segnato fatto REFUNDED, come R03-007: la pagina dei
 * bonifici conta il versato in «Da recuperare»; sul bonifico partito REFUNDED e poi lo storno di
 * R17-025); su uno già chiuso da altri (stornato, storno non riuscito) non lo tocca e lo dice nei log.
 * Restituisce lo stato del bonifico su cui la scrittura è passata.
 */
async function scriviLoStatoSulRimborsatoDiAdesso(
  admin: ReturnType<typeof getAdminSupabase>,
  orderId: string,
  stato: Record<string, unknown>,
  rimborsatoLasciato: number,
  lordoCents: number,
  bonificoLetto?: string | null,
): Promise<{ error: { message: string } | null; bonificoDiAdesso?: string | null }> {
  const sulBonifico = 'payout_status' in stato && bonificoLetto !== undefined;
  let prima = admin.from('orders').update(stato).eq('id', orderId).eq('refunded_amount_cents', rimborsatoLasciato);
  if (sulBonifico) prima = bonificoLetto === null ? prima.is('payout_status', null) : prima.eq('payout_status', bonificoLetto);
  const { data: scritti, error } = await prima.select('id');
  if (error) return { error };
  if (!Array.isArray(scritti) || scritti.length > 0) return { error: null, ...(sulBonifico ? { bonificoDiAdesso: bonificoLetto } : {}) };

  const { data: ora, error: errOra } = await admin.from('orders').select('refunded_amount_cents, payout_status').eq('id', orderId).single();
  if (errOra || !ora) return { error: errOra ?? { message: 'ordine non riletto dopo un rimborsato cambiato' } };
  const rimborsatoOra = Number((ora as { refunded_amount_cents?: number | null }).refunded_amount_cents ?? 0);
  const bonificoOra = (ora as { payout_status?: string | null }).payout_status ?? null;
  const pienoOra = rimborsatoOra >= lordoCents;
  const ricalcolato: Record<string, unknown> = { ...stato };
  if ('payment_status' in ricalcolato) {
    ricalcolato.payment_status = pienoOra ? 'REFUNDED' : rimborsatoOra > 0 ? 'PARTIALLY_REFUNDED' : 'PAID';
  }
  if (!pienoOra) delete ricalcolato.payout_status;
  if (rimborsatoOra !== rimborsatoLasciato) {
    logger.warn('[refundOrder] il rimborsato è cambiato mentre il rimborso usciva: stati ricavati da quello di adesso', {
      orderId, rimborsatoLasciato, rimborsatoOra, lordoCents,
    });
  }
  if (sulBonifico && 'payout_status' in ricalcolato && bonificoOra !== bonificoLetto) {
    if (bonificoOra !== null && !STATI_DEL_BONIFICO_GIA_CHIUSI.includes(bonificoOra)) {
      // Il bonifico è ancora aperto (segnato fatto a mano, preso dal giro, partito): il rimborso pieno lo
      // chiude come avrebbe fatto trovandolo così. Su PROCESSING e TRANSFERRED è il giro, o il controllo
      // qui sotto in `refundOrder` (R17-025), che storna quello che è partito.
      logger.warn('[refundOrder] lo stato del bonifico è cambiato mentre il rimborso pieno usciva: lo chiudo da quello di adesso', {
        orderId, bonificoLetto, bonificoOra,
      });
    } else {
      logger.warn('[refundOrder] lo stato del bonifico è cambiato mentre il rimborso usciva: non lo tocco', {
        orderId, bonificoLetto, bonificoOra, voluto: ricalcolato.payout_status,
      });
      delete ricalcolato.payout_status;
    }
  }
  if (Object.keys(ricalcolato).length === 0) return { error: null, bonificoDiAdesso: bonificoOra };
  let dopo = admin.from('orders').update(ricalcolato).eq('id', orderId);
  if ('payout_status' in ricalcolato) dopo = bonificoOra === null ? dopo.is('payout_status', null) : dopo.eq('payout_status', bonificoOra);
  const { error: errRicalcolo } = await dopo;
  return { error: errRicalcolo, bonificoDiAdesso: bonificoOra };
}

/**
 * 6/9/2026 — UN RIMBORSO CHE NON PUO' RIUSCIRE NON SI RITENTA.
 *
 * Il giro delle mezz'ore che annulla gli ordini mai accettati chiede il
 * rimborso e, se il rimborso lancia, rimette l'ordine in «nuovo» per riprovare
 * al giro dopo. Ma non tutti gli errori sono uguali: se Stripe non risponde
 * riprovare e' giusto, mentre se sull'ordine non c'e' piu' niente da
 * rimborsare — perche' un reso lo aveva gia' chiuso — riprovare non servira'
 * mai. Quell'ordine rimbalzava fra annullato e nuovo ogni mezz'ora, per
 * sempre, e il negozio continuava a vederselo in lista come da accettare.
 *
 * Da qui in avanti chi sa PERCHE' il rimborso e' fallito lo dice: gli errori
 * senza ritorno portano il marchio `ritentabile = false`. Chi ritenta lo legge
 * e si ferma, invece di indovinare dal testo del messaggio.
 */
export class RimborsoNonRitentabile extends Error {
  /** Marchio letto da chi ritenta: il messaggio si puo' riscrivere, questo no. */
  readonly ritentabile = false;

  constructor(message: string) {
    super(message);
    this.name = 'RimborsoNonRitentabile';
  }
}

/**
 * Collaudo del 15/10 (R82) — UN TENTATIVO PRECEDENTE HA GIA' DATO AL CLIENTE
 * UNA CIFRA DIVERSA DA QUELLA CHIESTA ADESSO.
 *
 * Non si ritenta con la stessa cifra sbagliata: chi decide deve leggere quanto
 * e' gia' uscito, e il messaggio e' scritto per lui. Le rotte lo mostrano
 * com'e' (la decisione sul reso lo nascondeva dietro «riprova»).
 */
export class AccreditoGiaUscitoConAltroImporto extends RimborsoNonRitentabile {
  constructor(
    readonly giaAccreditatoCents: number,
    readonly richiestoCents: number,
  ) {
    super(
      `Un tentativo precedente di questo rimborso ha già accreditato al cliente ${formatPriceFromCents(giaAccreditatoCents)} ` +
        `di credito MyCity, con un importo diverso da quello di adesso (${formatPriceFromCents(richiestoCents)}). ` +
        "Riprova con l'importo del primo tentativo.",
    );
    this.name = 'AccreditoGiaUscitoConAltroImporto';
  }
}

/**
 * 16/10/2026 (terzo riesame del lotto) — PRIMA SI DIVIDE, POI SI RIMBORSA. DA
 * QUALUNQUE PORTA.
 *
 * Su un carrello di più negozi pagato con la carta, un rimborso fatto dal
 * cruscotto Stripe non è scritto su nessun ordine finché qualcuno non lo divide
 * (lib/stripe/rimborsi-da-dividere.ts). Fino ad allora il tetto qui sotto —
 * lordo meno già rimborsato — non lo vede. Il caso: carrello da Pane (15,00 €)
 * e da un fioraio; 3 € di focaccia resi dal cruscotto; un reclamo sul pane
 * chiuso con 15,00 € prima della divisione. Il cliente riceveva 18 € su un
 * ordine da 15, e i 3 € da dividere si potevano mettere solo sul fioraio, che
 * perdeva 2,09 € di quota con uno storno.
 *
 * La regola «prima si divide» stava solo nell'annullo e nel giro degli ordini
 * scaduti. Adesso sta qui, dove passano anche i resi e i reclami: niente si
 * prenota e niente esce finché la divisione non è fatta.
 *
 * NON porta il marchio `ritentabile = false`, apposta: il giro degli ordini
 * scaduti, su un errore ritentabile, rimette l'ordine in coda e lo riprende
 * dopo la divisione. Le rotte dei resi e dei reclami mostrano il messaggio.
 */
export class RimborsoInAttesaDellaDivisione extends Error {
  constructor(readonly orderId: string) {
    super(
      "Il rimborso deve aspettare: sullo stesso pagamento c'è un rimborso dell'amministrazione ancora da dividere " +
        'fra i negozi del carrello. Riprova dopo la divisione.',
    );
    this.name = 'RimborsoInAttesaDellaDivisione';
  }
}

/**
 * 13/11/2026 (R17-014) — LO STESSO RIMBORSO E' GIA' IN CORSO, ADESSO.
 *
 * Due chiamate con la stessa chiave nello stesso istante (il negozio che preme due volte, la rotta
 * del reso e quella della decisione, due giri del freno della veloce sovrapposti) prenotavano tutte
 * e due la cifra: Stripe, con la stessa chiave, rimborsava una volta sola, e il libro dell'ordine
 * segnava 40 € su 20 € usciti. Dalla migrazione 412 la prenotazione porta la chiave: la seconda
 * chiamata trova quella della prima, presa da pochi minuti, e si ferma qui senza toccare niente.
 * Si riprova dopo: la prima avrà finito (e la ripresa la riconosce), o sarà morta (e la ripresa,
 * passati 10 minuti, finisce il suo lavoro). Ritentabile apposta: non porta `ritentabile = false`.
 */
export class RimborsoGiaInCorso extends Error {
  constructor(readonly orderId: string) {
    super('Un altro tentativo dello stesso rimborso è in corso in questo momento: riprova fra qualche minuto.');
    this.name = 'RimborsoGiaInCorso';
  }
}

/**
 * 6/9/2026 (stesso giorno, riparazione) — «L'ORDINE NON C'E'» E «NON SONO
 * RIUSCITO A LEGGERLO» NON SONO LA STESSA COSA.
 *
 * La lettura dell'ordine puo' fallire per due motivi opposti. Il primo: la
 * riga non esiste piu', e nessun tentativo futuro la trovera'. Il secondo: il
 * database non ha risposto — timeout, connessione caduta, PostgREST che
 * risponde 503 — e allora fra mezz'ora lo stesso ordine si legge benissimo.
 *
 * Metterli nella stessa condizione (`if (error || !order)`) lo pagava il
 * cliente: aveva pagato con la carta, l'ordine restava annullato, il rimborso
 * portava il marchio «non ritentare mai piu'», e i soldi restavano a noi
 * finche' una persona non leggeva l'avviso nel pannello. Prima lo stesso
 * intoppo rimetteva l'ordine in coda e mezz'ora dopo il rimborso partiva da
 * solo.
 *
 * Qui si riconosce SOLO il primo caso: PostgREST risponde `PGRST116` quando la
 * `single()` non trova nessuna riga. Qualunque altro codice, e qualunque
 * guasto di rete, resta ritentabile. Sui soldi di chi ha pagato l'incertezza
 * si risolve riprovando, non tenendoli.
 */
function eOrdineInesistente(errore: unknown): boolean {
  if (!errore || typeof errore !== 'object') return false;
  const e = errore as { code?: unknown; details?: unknown; message?: unknown };
  if (e.code === 'PGRST116') return true;
  // Un codice diverso da PGRST116 e' un guasto (57014 timeout, 08006
  // connessione persa, 503): si ritenta, non si giudica.
  if (typeof e.code === 'string' && e.code !== '') return false;
  const testo = `${typeof e.message === 'string' ? e.message : ''} ${
    typeof e.details === 'string' ? e.details : ''
  }`.toLowerCase();
  return /no rows|0 rows|not found|nessuna riga/.test(testo);
}

/**
 * Collaudo del 15/10 (R82, la variante con l'importo cambiato) — L'ACCREDITO
 * GIA' FATTO DEVE ESSERE LO STESSO CHE SI STA CHIEDENDO.
 *
 * La chiave dei resi e dei reclami (`return_<id>`, `dispute_<id>`) non porta
 * l'importo. Il primo tentativo accredita 20 € e perde la risposta; la
 * prenotazione torna indietro e il negozio riprova con 15 €. Il portafoglio
 * riconosce la chiave e non accredita di nuovo — giusto — ma la funzione
 * andava avanti e registrava 15 € di rimborso, mentre il cliente ne aveva
 * ricevuti 20: conti dell'ordine e soldi veri divergevano, in silenzio.
 *
 * Qui si guarda la riga a diario di quella chiave. Stesso importo: e' il
 * ritentativo di prima, il rimborso va a termine. Importo diverso: ci si ferma,
 * la prenotazione torna indietro (lo fa chi chiama, nel suo `catch`) e chi
 * decide legge quanto e' gia' uscito. Stripe fa lo stesso con la sua chiave:
 * una richiesta diversa con una chiave gia' usata e' un errore, non un si'.
 */
/** Quanto credito c'e' a diario per questa chiave: `null` se nessuno. Lancia se non si legge. */
async function accreditoADiario(
  admin: ReturnType<typeof getAdminSupabase>,
  chiave: string,
): Promise<number | null> {
  const { data, error } = await admin
    .from('wallet_ledger')
    .select('delta_cents')
    .eq('reason', 'cod_refund')
    .eq('ref', chiave)
    .maybeSingle();
  if (error) {
    // Non si sa quanto e' uscito: si ferma e si riprova, non si registra a occhio.
    throw new Error(`refundOrder COD: accredito gia' fatto non verificabile: ${error.message}`);
  }
  if (!data) return null;
  return Math.round(Number((data as { delta_cents?: unknown }).delta_cents ?? 0));
}

/** Ferma il rimborso se a diario c'e' gia' un accredito di questa chiave con un'altra cifra. */
function controllaLaCifraGiaAccreditata(giaAccreditato: number | null, richiestoCents: number): void {
  if (giaAccreditato == null) return;
  if (giaAccreditato !== richiestoCents) {
    throw new AccreditoGiaUscitoConAltroImporto(giaAccreditato, richiestoCents);
  }
}

/**
 * Collaudo del 15/10, terzo giro (R82) — QUANDO IL CREDITO E' USCITO, UN
 * DIARIO CHE NON SI LEGGE NON RIMETTE TUTTO INDIETRO.
 *
 * Il caso: `wallet_credit` risponde di si' (o 23505, «questa chiave c'e'
 * gia'»), e subito dopo la lettura del diario, che serve solo a controllare
 * la cifra, va in timeout. Prima quell'errore finiva nel `catch` dei soldi:
 * la prenotazione tornava indietro, il negozio leggeva «Il rimborso non e'
 * partito» e poteva rifiutare il reso. La cliente teneva 40 € di credito,
 * l'ordine risultava rimborsato per 0, e i 40 € li perdeva MyCity, senza
 * nessun avviso. Bastava un guasto solo.
 *
 * Adesso, a credito uscito, si va avanti: il rimborso si registra, e chi
 * amministra riceve l'avviso di controllare la cifra a mano. Si ferma solo una
 * cifra letta e diversa (`AccreditoGiaUscitoConAltroImporto`).
 *
 * Restituisce la cifra a diario, `null` se non c'e' riga, e `'illeggibile'`
 * se il diario non ha risposto.
 */
async function laCifraDelCreditoUscito(
  admin: ReturnType<typeof getAdminSupabase>,
  chiave: string,
  orderId: string,
): Promise<number | null | 'illeggibile'> {
  try {
    return await accreditoADiario(admin, chiave);
  } catch (err) {
    logger.error('[refundOrder] credito uscito ma diario illeggibile: il rimborso si registra, la cifra va controllata a mano', {
      orderId, chiave, err,
    });
    return 'illeggibile';
  }
}

/**
 * Collaudo del 15/10, secondo giro (R82) — LA RISPOSTA PERSA ARRIVA ANCHE COME
 * ERRORE.
 *
 * Il caso: il database scrive l'accredito, e a noi arriva un errore di rete
 * («socket hang up»). Prima ci si fidava dell'errore: la prenotazione tornava
 * indietro, il reso tornava «da decidere», e la cliente aveva gia' il credito
 * in tasca. Il negozio, a quel punto, poteva perfino rifiutare il reso: lei
 * teneva 20 € di credito, l'ordine risultava rimborsato per 0 e il negozio
 * teneva la sua quota.
 *
 * Adesso, prima di tornare indietro, si guarda il diario: se la riga di questa
 * chiave c'e', l'accredito e' avvenuto, e il rimborso va in fondo. Se il diario
 * non si legge, si torna indietro come prima: il ritentativo ritrovera' la riga.
 * (Qui l'accredito ha risposto con un errore: senza diario non si sa se il
 * credito e' uscito. E' il guasto doppio, il residuo dichiarato.)
 *
 * Restituisce la cifra a diario, o `null` se non c'e' riga o il diario non si legge.
 */
async function accreditoAvvenutoNonostanteLErrore(
  admin: ReturnType<typeof getAdminSupabase>,
  chiave: string,
): Promise<number | null> {
  try {
    return await accreditoADiario(admin, chiave);
  } catch (err) {
    logger.error('[refundOrder] diario del credito non leggibile dopo un accredito in errore', { chiave, err });
    return null;
  }
}

/** La chiave dell'avviso «Bonifico di rimborso da fare» di un rimborso: una sola, per chi scrive e per chi controlla. */
const chiaveDellAvvisoDelBonifico = (chiave: string) => `bonifico-da-fare:${chiave}`;

/**
 * Collaudo del 17/10, quarto giro — COSA MANCA A UN BONIFICO GIA' SCRITTO SULL'ORDINE.
 *
 * Un tentativo di prima ha scritto il segno `bonifico:<cent>:<chiave>` (con lo stato e la
 * prenotazione) ed e' morto: forse prima dell'avviso a chi paga, forse prima del credito, che
 * viene dopo l'avviso. Risponde `'avviso'`, `'credito'` o `'niente'` (il rimborso e' finito).
 * Un diario del credito che non risponde non riapre un rimborso gia' annunciato: conta come
 * credito dato. Lancia se l'avviso non si riesce a controllare: «non lo so» non e' «manca».
 */
export async function cosaMancaAlBonifico(chiave: string, creditoCents: number): Promise<'avviso' | 'credito' | 'niente'> {
  if (!(await avvisoGiaScritto(chiaveDellAvvisoDelBonifico(chiave)))) return 'avviso';
  if (creditoCents <= 0) return 'niente';
  try {
    return (await accreditoADiario(getAdminSupabase(), chiave)) === null ? 'credito' : 'niente';
  } catch (err) {
    logger.error('[refundOrder] diario del credito muto su un bonifico gia annunciato: si considera dato', { chiave, err });
    return 'niente';
  }
}

/**
 * 1/11/2026 — IL RIMBORSO CON LA CARTA DI QUESTA CHIAVE E' GIA' USCITO?
 *
 * Le rotte dei resi passano a `refundOrder` la chiave `return_<id>`, una per
 * tutto il reso. Se un passo DOPO il rimborso cade (la scrittura sul reso, la
 * risposta di Stripe persa per strada, l'elenco dei rimborsi dell'ordine), il
 * negozio riprova con la stessa chiave: prima si prenotava di nuovo la cifra,
 * Stripe restituiva lo stesso rimborso (entro 24 ore) e al negozio la sua parte
 * si toglieva due volte; dopo 24 ore la chiave e' scaduta e il cliente veniva
 * rimborsato due volte.
 *
 * Il testimone e' Stripe, non il database (le cui scritture sono proprio quelle
 * cadute): si cercano sul pagamento i rimborsi non falliti di QUESTO ordine
 * (`metadata.order_id` — un carrello di due negozi ha un pagamento solo) con
 * questa chiave, o col reso di questa chiamata per quelli nati prima del segno.
 * Una lettura caduta lancia: niente e' stato toccato, si riprova.
 */
const METADATO_DELLA_CHIAVE = 'chiave_rimborso';
/**
 * 13/11/2026 (R17-018) — Il rimborso nato con la prenotazione che porta la chiave (412) lo dice nei
 * suoi metadati: per lui «è già nel libro?» lo sa il libro (`laChiaveENelLibro`). Un rimborso nato
 * prima non lo dice, e per lui resta il conto sui totali.
 */
const METADATO_DEL_LIBRO = 'libro_dei_rimborsi';
const PAGINE_DI_RIMBORSI = 20;

/**
 * 13/11/2026 (R17-018) — LA PRENOTAZIONE DI QUESTA CHIAVE E' NEL LIBRO DELL'ORDINE?
 *
 * Il conto sui totali («registrato <= rimborsi su Stripe - questo») non regge un rimborso fatto fuori
 * da Stripe: 5 € resi a mano, la risposta di Stripe persa (la prenotazione torna indietro), la chiave
 * scaduta. Alla ripresa i 5 € facevano sembrare contato il rimborso da 20: l'ordine restava a 5 € e al
 * negozio non si toglieva la sua parte. Il libro (412) lo sa senza conti: la prenotazione della chiave
 * c'è o non c'è. `null` se il database non ha la 412 (si torna al conto); una lettura caduta lancia,
 * niente è stato toccato e si riprova.
 */
async function laChiaveENelLibro(
  admin: ReturnType<typeof getAdminSupabase>,
  orderId: string,
  chiave: string,
): Promise<boolean | null> {
  const { data, error } = await admin.rpc('rimborso_gia_prenotato', { p_order_id: orderId, p_chiave: chiave });
  if (error) {
    if (funzioneNonTrovata(error)) return null;
    throw new Error(`refundOrder: il libro dei rimborsi non risponde, riprovare (${(error as { message?: string }).message ?? 'errore'})`);
  }
  return typeof data === 'boolean' ? data : null;
}

// 13/11/2026 (R17-004) — Esportata: `avanza` la chiede prima del suo controllo sul residuo, che un
// rimborso pieno gia' uscito porta a zero (il rimborso si registra, non si respinge).
export async function ilRimborsoDellaChiaveGiaUscito(
  order: { id: string; stripe_payment_intent?: string | null },
  chiave: string,
  idDelReso: string | null,
): Promise<{ uscito: Stripe.Refund; totaleDellOrdineCents: number } | null> {
  const stripe = getStripe();
  // Il client vero ha sempre l'elenco; i finti di alcune prove vecchie solo `create`.
  if (typeof stripe.refunds?.list !== 'function') {
    logger.warn('[refundOrder] elenco dei rimborsi Stripe non disponibile: controllo della chiave saltato', { orderId: order.id });
    return null;
  }
  let uscito: Stripe.Refund | null = null;
  let totaleDellOrdineCents = 0;
  const senzaOrdine: Stripe.Refund[] = [];
  let dopo: string | undefined;
  for (let pagina = 0; pagina < PAGINE_DI_RIMBORSI; pagina++) {
    const elenco = await stripe.refunds.list({
      payment_intent: order.stripe_payment_intent as string,
      limit: 100,
      ...(dopo ? { starting_after: dopo } : {}),
    });
    const righe = elenco?.data ?? [];
    for (const r of righe) {
      if (r.status === 'failed' || r.status === 'canceled') continue;
      const m = (r.metadata ?? {}) as Record<string, string>;
      // Di un altro ordine dello stesso carrello: non e' nostro. Senza ordine (dal
      // cruscotto, etichetta mancata) si conta la parte di questo ordine, se una divisione
      // l'ha scritta (`laParteDeiRimborsiSenzaOrdine`); un carrello che lo deve ancora
      // dividere non arriva fin qui (`RimborsoInAttesaDellaDivisione`).
      if (m.order_id && m.order_id !== order.id) continue;
      if (!m.order_id) {
        senzaOrdine.push(r);
        continue;
      }
      totaleDellOrdineCents += r.amount ?? 0;
      if (!uscito && m.order_id === order.id && (m[METADATO_DELLA_CHIAVE] === chiave || (idDelReso && m.return_id === idDelReso))) uscito = r;
    }
    if (!elenco?.has_more || righe.length === 0) {
      if (!uscito) return null;
      totaleDellOrdineCents += await laParteDeiRimborsiSenzaOrdine(order, senzaOrdine);
      return { uscito, totaleDellOrdineCents };
    }
    dopo = righe[righe.length - 1].id;
  }
  throw new Error('refundOrder: troppi rimborsi sul pagamento, il controllo della chiave non si chiude');
}

/**
 * 12/11/2026 (R03-006) — DEL RIMBORSO DIVISO CONTA SOLO LA PARTE DI QUESTO ORDINE.
 *
 * Un rimborso dal cruscotto non porta l'ordine. Su un carrello di due negozi chi amministra lo
 * divide (lib/stripe/rimborsi-da-dividere.ts) e la divisione decisa resta scritta nel registro
 * delle azioni, con la parte di ogni ordine. Qui si contava per intero: 30 € divisi 5 e 25, e
 * per l'ordine da 5 il totale saliva di 30. Il reso ripreso dopo un guasto risultava «non
 * contato», si registrava di nuovo e al negozio si toglieva la quota una seconda volta.
 * Ora, per i rimborsi che una divisione ha scritto, si conta la parte di questo ordine; quelli
 * che nessuna divisione ha scritto si contano per intero, come prima. Una lettura caduta lancia:
 * niente è stato toccato, si riprova.
 */
async function laParteDeiRimborsiSenzaOrdine(
  order: { id: string; stripe_payment_intent?: string | null },
  senzaOrdine: ReadonlyArray<Stripe.Refund>,
): Promise<number> {
  if (senzaOrdine.length === 0) return 0;
  // 28/11/2026 (onda 3, R14-003) — SI LEGGONO SOLO LE DIVISIONI DI QUESTO PAGAMENTO.
  // Si leggeva tutto il registro dei rimborsi (`order.refund`, anche quelli di tutti gli altri ordini)
  // e si filtrava qui: PostgREST si ferma a mille righe, e con un registro più lungo la divisione di
  // questo pagamento poteva restare fuori. Il rimborso diviso si contava allora per intero, il reso
  // ripreso sembrava «non contato» e al negozio la quota si toglieva una seconda volta. Adesso il
  // filtro su origine e pagamento lo fa il database: le righe sono quelle di un pagamento solo.
  if (!order.stripe_payment_intent) return senzaOrdine.reduce((s, r) => s + (r.amount ?? 0), 0);
  const { data, error } = await getAdminSupabase()
    .from('audit_logs')
    .select('metadata')
    .eq('action', 'order.refund')
    .eq('target_table', 'orders')
    .eq('metadata->>origine', 'divisione_del_rimborso_dal_cruscotto')
    .eq('metadata->>pagamento', order.stripe_payment_intent);
  if (error) throw new Error(`refundOrder: divisioni dei rimborsi dal cruscotto non lette: ${error.message}`);
  const divisioni = ((data ?? []) as Array<{ metadata?: Record<string, unknown> | null }>)
    .map((r) => r.metadata ?? {})
    .filter((m) => m.origine === 'divisione_del_rimborso_dal_cruscotto' && m.pagamento === order.stripe_payment_intent);
  let totale = 0;
  const coperti = new Set<string>();
  for (const d of divisioni) {
    const rimborsi = Array.isArray(d.rimborsi) ? (d.rimborsi as unknown[]).map(String) : [];
    if (!senzaOrdine.some((r) => rimborsi.includes(r.id))) continue;
    rimborsi.forEach((id) => coperti.add(id));
    const parte = (d.parti as Record<string, unknown> | undefined)?.[order.id];
    totale += typeof parte === 'number' && Number.isFinite(parte) ? parte : 0;
  }
  for (const r of senzaOrdine) if (!coperti.has(r.id)) totale += r.amount ?? 0;
  return totale;
}

/** La tabella dei debiti dei negozi (migrations/999zl_il_debito_del_negozio_dopo_il_bonifico.sql). */
const TABELLA_DEI_DEBITI = 'debiti_dei_negozi';

/** Com'è andata la scrittura del debito: `motivo` c'è solo quando non è scritto. */
type EsitoDelDebito = { esito: 'scritto' | 'gia_scritto' | 'non_scritto'; motivo?: string };

/**
 * 2/12/2026 (ondata 2, Nicola) — IL RIMBORSO ARRIVATO DOPO IL BONIFICO DEL LUNEDÌ È UN DEBITO DEL NEGOZIO.
 *
 * Il lunedì Nicola versa a mano i contanti della settimana e segna «Bonifico fatto» (PAID_MANUALLY).
 * Un reso il martedì scriveva la quota del negozio solo sull'ordine (`seller_payout_reversed_cents`),
 * come se il bonifico fosse ancora da fare: nessun bonifico futuro la toglie, e il negozio non la vede.
 * Un modo per trattenerla sul bonifico dopo non c'è (`segna_bonifico_fatto`, 916, somma solo gli HELD
 * di quel giro), e Nicola ha scelto: nessuna trattenuta inventata, nessun soldo mosso su Stripe. Il
 * debito si scrive fra i debiti del negozio, uno per rimborso (`order_id` + chiave: un tentativo
 * ripreso non lo scrive due volte), e gli amministratori sono avvisati.
 *
 * Prima che Nicola applichi la 999zl la tabella non c'è: l'errore non ferma il rimborso al cliente,
 * già uscito, e l'avviso agli amministratori dice che il debito non è scritto.
 */
async function registraIlDebitoDelNegozio(
  admin: ReturnType<typeof getAdminSupabase>,
  orderId: string,
  importoCents: number,
  chiave: string,
  /** R15-003 — il motivo scritto sul debito (il ritiro pagato al banco ne ha uno suo). */
  motivoDelDebito = 'Rimborso al cliente dopo il bonifico a mano',
): Promise<EsitoDelDebito> {
  const nonScritto = (motivo: string): EsitoDelDebito => {
    logger.error('[refundOrder] debito del negozio dopo il bonifico a mano non scritto', { orderId, importoCents, chiave, motivo });
    return { esito: 'non_scritto', motivo };
  };
  try {
    const { data: o, error: errOrdine } = await admin.from('orders').select('seller_id').eq('id', orderId).maybeSingle();
    if (errOrdine) return nonScritto(errOrdine.message);
    const sellerId = (o as { seller_id?: string | null } | null)?.seller_id ?? null;
    if (!sellerId) return nonScritto('negozio dell ordine non trovato');
    const { data: gia, error: errGia } = await admin.from(TABELLA_DEI_DEBITI).select('id').eq('order_id', orderId).eq('chiave', chiave);
    if (errGia) return nonScritto(errGia.message);
    if (Array.isArray(gia) && gia.length > 0) return { esito: 'gia_scritto' };
    const { error } = await admin.from(TABELLA_DEI_DEBITI).insert({
      seller_id: sellerId,
      order_id: orderId,
      chiave,
      importo_cents: importoCents,
      motivo: motivoDelDebito,
    });
    // Due tentativi insieme: il secondo trova il vincolo unico (order_id, chiave), il debito c'è già.
    if (error) return (error as { code?: string }).code === '23505' ? { esito: 'gia_scritto' } : nonScritto(error.message);
    return { esito: 'scritto' };
  } catch (e) {
    return nonScritto(e instanceof Error ? e.message : 'scrittura del debito caduta');
  }
}

/**
 * 12/11/2026 (R03-007) — LA QUOTA DA TRATTENERE AL NEGOZIO PAGATO A MANO.
 *
 * Al lancio i contanti li incassa Nicola e il lunedì fa lui il bonifico al negozio per le
 * consegne della settimana prima (registro dei fatti, pagamenti.bonifico-contanti-al-negozio).
 * Sul sito l'ordine resta HELD: per il codice il negozio non è stato pagato, e la sua quota del
 * rimborso si scriveva solo sullo stesso ordine (`addebitaQuotaVenditoreSeNonPagato`), «così il
 * pagamento successivo versa il residuo». Ma quel pagamento è già uscito a mano, e nessun avviso
 * diceva a Nicola di trattenerla: su un ordine da 23 € MyCity perdeva 23 € invece di 5 e il
 * negozio teneva 18 € che non gli spettavano.
 *
 * Adesso, su un ordine in contanti con la rimessa confermata (HELD), parte un avviso agli
 * amministratori con negozio, cifra e ordine: «togli 18,00 € dal prossimo bonifico». Una volta
 * per rimborso (`unaVoltaPer` sulla chiave). Un avviso che non parte non ferma il rimborso, già
 * uscito: resta nel log, col testo.
 *
 * 28/11/2026 (onda 3, R03-007) — E SOPRATTUTTO SUL BONIFICO SEGNATO «FATTO».
 *
 * Dalla migrazione 916 il bonifico del lunedì segnato con «Bonifico fatto» porta l'ordine a
 * PAID_MANUALLY. L'avviso partiva solo sugli HELD: proprio sull'ordine di cui il sito SA che il negozio
 * è già stato pagato, il rimborso non avvisava nessuno (l'unico avviso «da recuperare a mano» era quello
 * di uno storno caduto, REVERSAL_FAILED). La quota resta scritta, e la pagina dei bonifici la conta in
 * «Da recuperare dal negozio» (`contanti_da_recuperare`, 916), ma solo per chi ci passa. Adesso parte
 * l'avviso «riprendi X € da …», una volta per rimborso, con la stessa rete dell'email se non arriva.
 */
async function avvisaDellaQuotaDaTrattenere(
  admin: ReturnType<typeof getAdminSupabase>,
  orderId: string,
  quotaCents: number,
  chiave: string,
  /** Onda 3, R03-007 — il bonifico a mano di questo ordine è segnato fatto (PAID_MANUALLY). */
  bonificoSegnatoFatto = false,
  /** Ondata 2 — com'è andata la scrittura del debito del negozio (solo sul bonifico segnato fatto). */
  debito?: EsitoDelDebito,
  /** R15-003 — un ritiro pagato in contanti al banco: i soldi sono già in cassa al negozio, nessun bonifico. */
  ritiroAlBanco = false,
): Promise<void> {
  let negozio = 'il negozio';
  try {
    const { data: o } = await admin.from('orders').select('seller_id, delivered_at').eq('id', orderId).maybeSingle();
    // Collaudo K04 — se i contanti di quell'ordine li paga Stripe (contantiPagabiliDaStripe), il
    // bonifico automatico scala già la quota scritta sull'ordine: l'avviso la farebbe togliere due
    // volte. L'avviso serve solo al bonifico fatto a mano (e un bonifico segnato fatto è a mano).
    if (!bonificoSegnatoFatto && o && contantiPagabiliDaStripe((o as { delivered_at?: string | null }).delivered_at)) return;
    const sellerId = (o as { seller_id?: string | null } | null)?.seller_id ?? null;
    if (sellerId) {
      const { data: p } = await admin.from('profiles').select('store_name').eq('id', sellerId).maybeSingle();
      const nome = (p as { store_name?: string | null } | null)?.store_name;
      if (nome) negozio = nome;
    }
  } catch {
    // Il nome del negozio è solo per leggere meglio: l'avviso parte lo stesso, con l'ordine.
  }
  const cifra = formatPriceFromCents(quotaCents);
  /**
   * 28/11/2026 (onda 3, R03-006) — SULL'ORDINE NON ANCORA SEGNATO PAGATO LA QUOTA È GIÀ TOLTA.
   *
   * L'avviso diceva a tutti gli HELD «togli X dal prossimo bonifico». Ma dalla 916 un bonifico fatto si
   * segna (PAID_MANUALLY, qui sopra), e un HELD è un contante ancora da versare: «Da versare lunedì»
   * della pagina dei bonifici è il netto MENO le quote dei rimborsi, quindi questa quota l'ha già tolta.
   * Chi seguiva l'avviso la toglieva una seconda volta, e il negozio perdeva 18 € suoi. Adesso l'avviso
   * dice com'è: già tolta, si versa quello che c'è scritto. Resta la frase per il caso che il sito non
   * può vedere: l'ordine pagato a mano senza segnarlo «Bonifico fatto».
   */
  const titolo = ritiroAlBanco
    ? `Riprendi ${cifra} da ${negozio}: il ritiro rimborsato era pagato in contanti al banco`
    : bonificoSegnatoFatto
    ? `Riprendi ${cifra} da ${negozio}: il bonifico a mano era già partito`
    : `Rimborso su un contante da versare a ${negozio}: ${cifra} già tolti da «Da versare»`;
  const testo = ritiroAlBanco
    ? `Sull'ordine #${orderId.slice(0, 8)}, ritirato in negozio e pagato in contanti al banco, è partito un rimborso: il cliente lo riceve ` +
      `da MyCity, ma i suoi contanti sono in cassa a ${negozio}. Vanno ripresi dal negozio ${cifra}.` +
      (debito && debito.esito !== 'non_scritto'
        ? ` Sono scritti fra i debiti di ${negozio}. Per ora nessuna pagina li mostra, né al negozio né nella pagina dei bonifici: diglielo tu. Il prossimo bonifico non li toglie da solo: toglili tu, o chiedili al negozio.`
        : debito
          ? ` Attenzione: il debito di ${negozio} NON è stato scritto (${debito.motivo ?? 'errore sconosciuto'}). Tienine conto tu al prossimo bonifico.`
          : '')
    : bonificoSegnatoFatto
    ? `Sull'ordine in contanti #${orderId.slice(0, 8)} il bonifico a ${negozio} è già segnato «Bonifico fatto», e adesso è partito un ` +
      `rimborso: la parte del negozio è ${cifra}. Va ripresa dal negozio: la trovi anche in «Da recuperare dal negozio» nella pagina dei bonifici.` +
      (debito && debito.esito !== 'non_scritto'
        ? ` È scritta fra i debiti di ${negozio}. Per ora nessuna pagina del negozio glieli mostra: diglielo tu. Il prossimo bonifico non la toglie da solo: toglila tu, o chiedila al negozio.`
        : debito
          ? ` Attenzione: il debito di ${negozio} NON è stato scritto (${debito.motivo ?? 'errore sconosciuto'}). Tienine conto tu al prossimo bonifico.`
          : '')
    : `Sull'ordine in contanti #${orderId.slice(0, 8)} è partito un rimborso: la parte del negozio, ${cifra}, è già tolta da quello ` +
      `che la pagina dei bonifici ti dice di versare a ${negozio} per questo ordine. Versa quello che c'è scritto in «Da versare lunedì», ` +
      `senza togliere altro. Solo se questo ordine l'avevi già pagato a mano senza segnarlo «Bonifico fatto», riprendi ${cifra} dal negozio.`;
  const link = bonificoSegnatoFatto ? '/admin/payouts' : '/admin/cod-remittance';
  const unaVoltaPer = bonificoSegnatoFatto ? `quota-da-riprendere:${chiave}` : `quota-da-trattenere:${chiave}`;
  let arrivato = false;
  try {
    arrivato = (await notifyAdmins(titolo, testo, link, { unaVoltaPer })) !== 'nessuno';
  } catch (err) {
    logger.error('[refundOrder] avviso della quota da trattenere al negozio non partito', {
      orderId, quotaCents, titolo, err,
    });
  }
  // Collaudo K04 — un avviso caduto non resta solo nel log: è l'unico promemoria di soldi da
  // trattenere a mano. Si manda per email alla casella di chi paga i bonifici.
  if (!arrivato) {
    try {
      const res = await sendEmail({ to: indirizzoContatto('info'), subject: titolo, html: `<p>${escapeHtml(testo)}</p>`, text: testo });
      if (res && (res as { ok?: boolean }).ok === false) throw new Error('email non partita');
    } catch (err) {
      logger.error('[refundOrder] QUOTA DA TRATTENERE: né avviso né email sono partiti', { orderId, quotaCents, titolo, testo, err });
    }
  }
}

/**
 * 13/11/2026 (R17-014) — LA PRENOTAZIONE PORTA LA CHIAVE DEL RIMBORSO.
 *
 * `accumula_rimborso` sommava qualunque cifra, senza sapere di quale rimborso fosse: la stessa
 * chiave prenotata due volte (due chiamate insieme, un tentativo che riprende quello di prima)
 * contava due volte, mentre Stripe con la stessa chiave rimborsa una volta sola. Con la 412 la
 * prenotazione porta la chiave che va a Stripe, e il database risponde com'è andata:
 * 'nuova' (sommata), 'in_corso' (un altro tentativo la usa adesso), 'ripresa' (il tentativo che
 * l'aveva presa è morto: questo finisce il lavoro), 'altra_cifra' (la chiave ha un'altra cifra).
 * Un database senza la 412 risponde «funzione non trovata»: si prenota senza chiave, come prima.
 * Una risposta senza `prenotazione` è di quel database: vale 'nuova'.
 */
type Prenotazione = 'nuova' | 'in_corso' | 'ripresa' | 'altra_cifra';

/** PostgREST non trova la funzione con quegli argomenti (PGRST202), o Postgres non la conosce (42883). */
function funzioneNonTrovata(errore: unknown): boolean {
  const codice = (errore as { code?: unknown } | null)?.code;
  return codice === 'PGRST202' || codice === '42883';
}

async function prenotaIlRimborso(
  admin: ReturnType<typeof getAdminSupabase>,
  orderId: string,
  deltaCents: number,
  chiave: string | null,
): Promise<{ data: unknown; error: { message: string } | null }> {
  const argomenti = { p_order_id: orderId, p_delta: deltaCents };
  if (chiave) {
    const conChiave = await admin.rpc('accumula_rimborso', { ...argomenti, p_chiave: chiave });
    if (!conChiave.error || !funzioneNonTrovata(conChiave.error)) return conChiave;
    logger.warn('[refundOrder] database senza la 412: la prenotazione si fa senza chiave', { orderId });
  }
  return admin.rpc('accumula_rimborso', argomenti);
}

/** Lo storno della prenotazione di questa chiave (412): toglie solo quella, se c'è. */
async function stornaLaPrenotazione(
  admin: ReturnType<typeof getAdminSupabase>,
  orderId: string,
  deltaCents: number,
  chiave: string | null,
): Promise<{ error: { message: string } | null }> {
  const argomenti = { p_order_id: orderId, p_delta: deltaCents };
  if (chiave) {
    const conChiave = await admin.rpc('storna_rimborso', { ...argomenti, p_chiave: chiave });
    if (!conChiave.error || !funzioneNonTrovata(conChiave.error)) return conChiave;
    logger.warn('[refundOrder] database senza la 412: lo storno si fa senza chiave', { orderId });
  }
  return admin.rpc('storna_rimborso', argomenti);
}

/**
 * 1/11/2026 — LA PRENOTAZIONE CON LA RISPOSTA PERSA.
 *
 * `accumula_rimborso` puo' scrivere e perdere la risposta: prima `refundOrder`
 * usciva lasciando l'ordine «rimborsato» senza soldi usciti, senza avviso, e il
 * secondo tentativo leggeva 409. Si rilegge il totale: se porta la prenotazione
 * di questa chiamata la si storna; se non si sa (lettura caduta, totale
 * diverso, storno caduto) lo si dice a chi amministra.
 */
async function prenotazioneConRispostaPersa(
  admin: ReturnType<typeof getAdminSupabase>,
  orderId: string,
  primaCents: number,
  deltaCents: number,
  chiave: string | null,
): Promise<void> {
  const { data, error } = await admin.from('orders').select('refunded_amount_cents').eq('id', orderId).single();
  const ora = error || !data ? null : Number((data as { refunded_amount_cents?: number | null }).refunded_amount_cents ?? 0);
  if (ora === primaCents) return;
  if (ora === primaCents + deltaCents) {
    const { error: errStorno } = await stornaLaPrenotazione(admin, orderId, deltaCents, chiave);
    if (!errStorno) return;
    logger.error('[refundOrder] storno della prenotazione persa non riuscito', { orderId, message: errStorno.message });
  }
  try {
    await notifyAdmins(
      'Rimborso forse segnato senza soldi usciti',
      `Sull'ordine #${orderId.slice(0, 8)} la prenotazione di un rimborso da ${formatPriceFromCents(deltaCents)} non ha risposto, ` +
        'e non sono riuscito a toglierla. Nessun soldo è uscito: controlla il totale rimborsato dell ordine prima di riprovare.',
      '/admin/orders',
    );
  } catch (e) {
    logger.error('[refundOrder] avviso della prenotazione persa non inviato', { orderId, e });
  }
}

export async function refundOrder(opts: RefundOrderOpts): Promise<EsitoRimborso> {
  const admin = getAdminSupabase();
  // R84 — `cash_confirmed_at`, `payment_status` e `wallet_applied_cents` non si
  // leggevano: il ramo dei contanti non poteva sapere se i soldi erano mai
  // arrivati. Esistono tutte e tre da prima della 124.
  // 16/10 (riesame) — `stripe_refund_id`: il rimborso di qui si AGGIUNGE all'elenco dei rimborsi
  // già scritti, non lo sostituisce (lib/stripe/elenco-dei-rimborsi.ts).
  // 16/10 (terzo riesame) — `internal_dispute_status`: la pausa del carrello che
  // aspetta la divisione di un rimborso dal cruscotto (`RimborsoInAttesaDellaDivisione`).
  const COLONNE_RIMBORSO = 'id, user_id, total_price, gross_total_cents, seller_payout_cents, seller_payout_reversed_cents, payout_status, stripe_payment_intent, stripe_transfer_id, stripe_reversal_id, stripe_refund_id, refunded_amount_cents, payment_method, rider_id, rider_transfer_id, rider_payout_status, rider_payout_reversed_cents, rider_fee_cents, shipping_cost, delivery_status, payment_status, cash_confirmed_at, wallet_applied_cents, internal_dispute_status';
  const { data: order, error } = await conRipiegoSchema(
    'orders.select (rimborso)',
    () => admin.from('orders').select(COLONNE_RIMBORSO).eq('id', opts.orderId).single(),
    () => admin.from('orders').select(senzaColonne(COLONNE_RIMBORSO, COLONNE_124)).eq('id', opts.orderId).single(),
  );

  // Un guasto di lettura NON e' un ordine che non esiste: si riprova (vedi
  // `eOrdineInesistente` qui sopra). Solo la riga davvero assente e' senza
  // ritorno, e il messaggio resta quello che il giro dei rimborsi gia' scrive.
  if (error && !eOrdineInesistente(error)) {
    logger.error('[refundOrder] lettura ordine caduta, il rimborso si ritenta', {
      orderId: opts.orderId,
      code: (error as { code?: string }).code,
      message: (error as { message?: string }).message,
    });
    throw new Error('refundOrder: lettura ordine non riuscita, riprovare');
  }
  if (!order) throw new RimborsoNonRitentabile('refundOrder: ordine non trovato');

  // Carta o contanti, deciso PRIMA di toccare qualunque cosa. Prima il
  // controllo stava dopo la prenotazione del rimborso: un ordine che non si
  // poteva rimborsare la lasciava li', e l'importo risultava restituito.
  const tipo = tipoDiPagamento(order);
  if (!tipo) {
    throw new RimborsoNonRitentabile('refundOrder: ordine senza payment_intent e non COD (non rimborsabile)');
  }

  // Collaudo del 17/10, terzo giro — UN BONIFICO RIMASTO A META' SI FINISCE, NON SI RIFA'.
  // Il segno di questa chiave e' gia' sull'ordine: un tentativo di prima l'ha scritto ed e'
  // morto prima della fine (una chiamata rimasta appesa, Vercel che chiude la funzione). Sull'ordine
  // ci sono segno, stato e prenotazione, ma forse non l'avviso, l'unico promemoria del bonifico, e
  // forse non il credito. Rifarlo da capo prenoterebbe due volte; lasciarlo cosi' e' un cliente che
  // non riceve mai i soldi. Si fa quello che manca (`cosaMancaAlBonifico`) e poi tutto quello che
  // viene dopo, che il tentativo di prima non aveva raggiunto. Se non manca niente, non si tocca niente.
  const bonificoDiPrima =
    tipo === 'contanti' && opts.idempotencyKey ? bonificoDellaChiave(order, opts.idempotencyKey) : null;

  // Prima si divide, poi si rimborsa: il perché sta su `RimborsoInAttesaDellaDivisione`.
  // Prima di prenotare l'importo, così non resta niente da togliere.
  if (tipo === 'carta' && (await ilCarrelloAspettaLaDivisione(admin, order))) {
    logger.warn('[refundOrder] rimborso fermo: sul pagamento c e un rimborso dal cruscotto da dividere', { orderId: order.id });
    throw new RimborsoInAttesaDellaDivisione(order.id);
  }

  // Il rimborso di questa chiave e' gia' uscito su Stripe (`ilRimborsoDellaChiaveGiaUscito`).
  // Se l'ordine lo conta gia' (il tentativo di prima e' andato oltre Stripe e
  // poi e' caduto un passo dopo) non si rifa' niente: ne' rimborso, ne'
  // prenotazione, ne' quota del negozio. Se non lo conta (la risposta di Stripe
  // si era persa e la prenotazione e' stata stornata) si finisce il lavoro
  // usando QUEL rimborso, senza crearne un altro: dopo 24 ore la chiave e'
  // scaduta e Stripe ne farebbe uno nuovo.
  let rimborsoGiaUscito: Stripe.Refund | null = null;
  if (tipo === 'carta' && opts.idempotencyKey) {
    const idDelReso = typeof opts.metadata?.return_id === 'string' ? opts.metadata.return_id : null;
    const visto = await ilRimborsoDellaChiaveGiaUscito(order, opts.idempotencyKey, idDelReso);
    if (visto) {
      const { uscito, totaleDellOrdineCents } = visto;
      const registrato = Number(order.refunded_amount_cents ?? 0);
      // R17-018 — Per un rimborso nato con la prenotazione che porta la chiave decide il libro: se la
      // prenotazione non c'è (tornata indietro con la risposta persa), il rimborso non è contato,
      // anche se i totali, gonfiati da un rimborso fatto fuori da Stripe, dicono di sì.
      // R17-019 — E se c'è, è contato, anche se i totali dicono di no: il tentativo di prima è morto
      // dopo i soldi (o gli è caduta la scrittura nell'elenco), e un rimborso dal cruscotto non ancora
      // registrato gonfia la somma di Stripe. Prima lo si registrava di nuovo: al negozio la sua parte
      // si toglieva due volte. Il conto sui totali resta solo per i rimborsi nati prima della 412.
      const nelLibro = ((uscito.metadata ?? {}) as Record<string, string>)[METADATO_DEL_LIBRO]
        ? await laChiaveENelLibro(admin, order.id, opts.idempotencyKey)
        : null;
      const nonContato = nelLibro === null ? registrato <= totaleDellOrdineCents - (uscito.amount ?? 0) : !nelLibro;
      if (nonContato) {
        rimborsoGiaUscito = uscito;
      } else {
        const elencoLetto = (order as { stripe_refund_id?: string | null }).stripe_refund_id ?? null;
        const giaNellElenco = rimborsiGiaScritti({ stripe_refund_id: elencoLetto }).has(uscito.id);
        if (!giaNellElenco) {
          const errElenco = await aggiungiAllElencoDeiRimborsi(admin, order.id, elencoLetto, uscito.id);
          if (errElenco) {
            logger.error('[refundOrder] rimborso gia uscito non aggiunto all elenco dell ordine', {
              orderId: order.id, rimborso: uscito.id, message: errElenco.message,
            });
          }
        }
        /**
         * 28/11/2026 (onda 3, R14-018) — LA RIPRESA MANDA L'EMAIL «RIMBORSO EMESSO» CHE IL TENTATIVO DI PRIMA
         * NON HA MANDATO.
         *
         * Il tentativo morto era caduto prima dell'email, che sta in fondo: qui si usciva presto senza
         * mandarla, anche con `notifyBuyer`. Chi passa da qui (resi, reclami ripresi dopo un guasto) non
         * sapeva mai che i soldi erano tornati sulla carta. Adesso parte, con la chiave del rimborso: se il
         * tentativo di prima l'aveva già spedita, Resend la riconosce e non la rispedisce.
         */
        if (opts.notifyBuyer) {
          const emailRipresa = await emailDelCliente(admin, order.user_id).catch(() => null);
          await notifyRefundBuyer(
            emailRipresa,
            order.id,
            uscito.amount ?? 0,
            opts,
            { modo: 'carta', cartaCents: uscito.amount ?? 0, creditoCents: 0, bonificoCents: 0 },
            order.user_id ?? null,
            uscito.id,
          );
        }
        // Contato solo in parte, o mai arrivato all'elenco: il tentativo di prima
        // puo' essere morto prima della quota del negozio. Lo guarda una persona.
        if (!giaNellElenco || registrato < totaleDellOrdineCents) {
          try {
            await notifyAdmins(
              'Rimborso ripreso: controlla i conti dell ordine',
              `Il rimborso ${uscito.id} da ${formatPriceFromCents(uscito.amount ?? 0)} sull'ordine #${order.id.slice(0, 8)} era già uscito. ` +
                'Non l ho rifatto: controlla il totale rimborsato e la quota ripresa al negozio.',
              '/admin/orders',
            );
          } catch (e) {
            logger.error('[refundOrder] avviso del rimborso ripreso non inviato', { orderId: order.id, e });
          }
        }
        return {
          refundId: uscito.id,
          reversedCents: 0,
          pieno: registrato >= lordoDellOrdine(order),
          modo: 'carta',
          importoCents: uscito.amount ?? 0,
          creditoCents: 0,
          bonificoCents: 0,
        };
      }
    }
  }

  // 12/11/2026 (R03-005) — IL CREDITO DI QUESTA CHIAVE E' GIA' USCITO E GIA' CONTATO.
  // La chiave dei resi (`return_<id>`) non porta la cifra. Il caso: il negozio approva 20 € di
  // rimborso in credito, il credito esce e l'ordine lo conta, poi cade la scrittura sul reso
  // (decide risponde 500, il reso resta APPROVED). Coi passi normali avanza ripropone 20 € con
  // la stessa chiave: si prenotava di nuovo, il portafoglio trovava il doppione e taceva, e il
  // rimborso si registrava due volte (40 € sull'ordine, 36 € tolti al negozio invece di 18).
  // Il rimborso di prima e' finito quando sull'ordine c'e' il suo segno `wallet:<chiave>`, che si
  // scrive a rimborso concluso, nella stessa scrittura della quota del negozio (onda 3, R03-004:
  // vedi `addebitaQuotaVenditoreSeNonPagato`): si restituisce quello, senza toccare niente.
  // Collaudo del 12/11 — prima si guardava il totale rimborsato dell'ordine, che puo' contenere
  // ALTRI rimborsi: un reso stornato dopo un guasto doppio, su un ordine con un rimborso
  // precedente, risultava «gia' contato» e non si registrava mai.
  // 28/11/2026 (onda 3, R03-004) — E SI GUARDA PRIMA DEL TETTO. Stava dopo il calcolo di quanto
  // resta da restituire: sul rimborso PIENO ripreso il residuo e' zero, e si fermava con «importo
  // rimborso non valido» prima di riconoscere il suo segno; il reso non si chiudeva mai «rimborsato».
  // La cifra a diario si confronta con quella chiesta (tagliata al residuo, se ne resta uno).
  // Senza il segno (tentativo stornato, o morto prima della fine) si va avanti come sempre.
  if (
    tipo === 'contanti' && opts.idempotencyKey && !bonificoDiPrima &&
    rimborsiGiaScritti({ stripe_refund_id: (order as { stripe_refund_id?: string | null }).stripe_refund_id ?? null })
      .has(`wallet:${opts.idempotencyKey}`)
  ) {
    const giaADiario = await accreditoADiario(admin, opts.idempotencyKey);
    if (giaADiario != null) {
      const restaDaRestituire = quantoSiPuoRestituire(order).massimoCents;
      controllaLaCifraGiaAccreditata(
        giaADiario,
        restaDaRestituire > 0 ? Math.min(opts.amountCents, restaDaRestituire) : opts.amountCents,
      );
      logger.warn('[refundOrder] credito di questa chiave gia uscito e contato: non si registra di nuovo', {
        orderId: order.id, chiave: opts.idempotencyKey,
      });
      return {
        refundId: `wallet:${opts.idempotencyKey}`,
        reversedCents: 0,
        pieno: Number(order.refunded_amount_cents ?? 0) >= lordoDellOrdine(order),
        modo: 'credito',
        importoCents: giaADiario,
        creditoCents: giaADiario,
        bonificoCents: 0,
      };
    }
  }

  // 055 — DUE BASI DIVERSE, E IL CONTO NON TORNAVA.
  //
  // `total_price` e' la cassa attesa: il totale DOPO lo scomputo del credito
  // MyCity. `seller_payout_cents` invece nasce sul LORDO, prima del credito.
  // La quota da recuperare dal negozio si calcolava come
  // `rimborso × netto_venditore / total_price`: numeratore e denominatore da
  // due basi diverse. Su un ordine da 50 euro pagato con 20 euro di credito,
  // un rimborso da 10 euro recuperava dal negozio 10×netto/30 invece di
  // 10×netto/50 — il 67% in piu' del dovuto, tolto al negoziante senza motivo.
  //
  // E un ordine coperto per intero dal credito (gift card da 50 su un ordine
  // da 50) aveva total_price = 0: il tetto era zero, quindi quell'ordine non
  // era rimborsabile in nessun modo, ne' dal reso ne' dal reclamo.
  //
  // Ora il lordo e' una colonna sua (migrazione 124). Il ripiego su
  // total_price serve solo agli ordini nati prima.
  const grossCents = lordoDellOrdine(order);
  const alreadyRefunded = order.refunded_amount_cents ?? 0;

  // R84 — SI RESTITUISCE SOLO QUELLO CHE IL CLIENTE HA DATO DAVVERO.
  //
  // Sui contanti il tetto era il lordo dell'ordine, incassato o no. Un ordine
  // in contanti mai consegnato, un reclamo chiuso a favore del cliente con 24
  // scritto nel campo rimborso, e partivano 24 € di credito MyCity per una cosa
  // che nessuno aveva pagato. La regola (lib/rimborsi/regole-del-rimborso.ts)
  // conta i contanti solo se incassati, e il credito speso solo se l'annullo
  // non l'ha gia' restituito.
  // Sul bonifico rimasto a meta' questi controlli li ha gia' fatti il tentativo di prima, e
  // adesso l'ordine dice «rimborsato»: lo stato dice cosa e' TORNATO, non cosa era ARRIVATO.
  // Si guarda l'ordine com'era quando quel tentativo e' partito, cioe' incassato.
  const comeAllInizio = bonificoDiPrima ? { ...order, payment_status: 'PAID' } : order;
  const rimborsabile = quantoSiPuoRestituire(order);
  if (!bonificoDiPrima && rimborsabile.perche === 'nessun-incasso') {
    throw new RimborsoNonRitentabile(motivoNienteDaRestituire('nessun-incasso'));
  }
  /**
   * 28/11/2026 (onda 3, R03-004, collaudo) — IL CREDITO DI QUESTA CHIAVE E' USCITO, IL SEGNO NO: SI FINISCE.
   *
   * Il segno `wallet:<chiave>` nasce con la quota del negozio. Se cade proprio quella scrittura, o il
   * processo muore fra il credito e la quota, restano: credito a diario, prenotazione nel libro (il
   * rimborsato dell'ordine la conta già), quota del negozio NON tolta e nessun segno. Sul rimborso PIENO
   * il residuo è zero, e il tetto qui sotto fermava la ripresa con «importo rimborso non valido» prima
   * della prenotazione: il reso non si chiudeva più «rimborsato», si chiudeva «senza rimborso» col
   * credito in tasca alla cliente e il negozio pagato per intero. Adesso, quando il tetto taglierebbe la
   * cifra, si guarda il diario: se il credito di questa chiave c'è (con la cifra chiesta), la cifra è
   * quella a diario e si va avanti senza tetto. La prenotazione decide il libro della 412 ('ripresa':
   * non somma; 'in_corso': un altro tentativo è vivo; un database senza la 412 somma col tetto dentro e
   * si ferma). Il credito non riesce (23505, o la 143 senza errore), e si finiscono quota, segno e stato.
   */
  let creditoGiaUscito: number | null = null;
  if (
    tipo === 'contanti' && opts.idempotencyKey && !bonificoDiPrima && !rimborsoGiaUscito &&
    rimborsabile.massimoCents < opts.amountCents
  ) {
    creditoGiaUscito = await accreditoADiario(admin, opts.idempotencyKey);
    if (creditoGiaUscito != null) {
      controllaLaCifraGiaAccreditata(
        creditoGiaUscito,
        rimborsabile.massimoCents > 0 ? Math.min(opts.amountCents, rimborsabile.massimoCents) : opts.amountCents,
      );
      logger.warn('[refundOrder] credito di questa chiave gia uscito senza il segno: si finisce il rimborso', {
        orderId: order.id, chiave: opts.idempotencyKey,
      });
    }
  }
  const safeAmountCents = creditoGiaUscito != null
    ? creditoGiaUscito
    : Math.max(0, Math.min(rimborsoGiaUscito ? (rimborsoGiaUscito.amount ?? 0) : opts.amountCents, bonificoDiPrima ? grossCents : rimborsabile.massimoCents));
  if (safeAmountCents <= 0) throw new RimborsoNonRitentabile('refundOrder: importo rimborso non valido');

  // R71 — IN CHE MODO TORNANO I SOLDI. Carta → sulla carta. Contanti → la parte
  // pagata col credito torna credito, quella dei contanti torna SEMPRE col
  // bonifico, fatto a mano da chi amministra: nessuna scelta, nessuna strada che
  // dia credito al posto dei soldi. Una regola sola, pura (lib/rimborsi/).
  const riparto = ripartoDelRimborso(comeAllInizio, safeAmountCents) as RipartoDelRimborso;
  // 17/10 — Un ordine misto di un account cancellato (`user_id` vuoto): il credito
  // non ha a chi tornare, il bonifico dei contanti va avanti e l'avviso dice
  // quanto credito resta fuori. Se pagarlo in soldi lo decide Nicola.
  const creditoSenzaAccount = tipo === 'contanti' && !order.user_id && riparto.bonificoCents > 0 ? riparto.creditoCents : 0;
  const ripartoVero: RipartoDelRimborso =
    creditoSenzaAccount > 0 ? { ...riparto, modo: 'bonifico', creditoCents: 0 } : riparto;
  const modo = ripartoVero.modo;
  // La cifra che si finisce e' quella scritta: un'altra cifra non e' lo stesso rimborso.
  if (bonificoDiPrima && bonificoDiPrima.centesimi !== ripartoVero.bonificoCents) {
    throw new RimborsoNonRitentabile('refundOrder: su questo ordine il bonifico di questa chiave e gia scritto con un altra cifra');
  }
  // Collaudo del 17/10, quarto giro — prima di toccare qualunque cosa. Una lettura che non riesce
  // lancia qui, e non resta niente da togliere: l'avviso del tentativo di prima resta suo.
  const manca = bonificoDiPrima ? await cosaMancaAlBonifico(opts.idempotencyKey as string, ripartoVero.creditoCents) : null;
  if (bonificoDiPrima && manca === 'niente') {
    return {
      refundId: bonificoDiPrima.segno,
      reversedCents: 0,
      pieno: Number(order.refunded_amount_cents ?? 0) >= grossCents,
      modo,
      importoCents: safeAmountCents,
      creditoCents: ripartoVero.creditoCents,
      bonificoCents: ripartoVero.bonificoCents,
    };
  }

  // (Il segno `wallet:<chiave>` del rimborso in credito finito si guarda piu' sopra, prima del tetto.)

  // L'email del cliente, prima dei soldi (vedi `emailDelCliente`). Col bonifico
  // serve all'avviso, e una lettura caduta ferma il rimborso; senza bonifico
  // serve solo all'email di rimborso, e una lettura caduta la salta.
  let emailCliente: string | null = null;
  if (ripartoVero.bonificoCents > 0) {
    emailCliente = await emailDelCliente(admin, order.user_id);
  } else if (opts.notifyBuyer) {
    emailCliente = await emailDelCliente(admin, order.user_id).catch((err) => {
      logger.warn('[refundOrder] email del cliente non letta: l email di rimborso non parte', { orderId: order.id, err });
      return null;
    });
  }

  // 051 — LA RIVENDICAZIONE VIENE PRIMA DEI SOLDI.
  // Prima il totale rimborsato veniva letto qui, sommato in memoria e riscritto
  // più sotto. Due percorsi partiti insieme sullo stesso ordine — la decisione
  // su un reso e la risoluzione di una contestazione — leggevano entrambi
  // «zero rimborsato» e chiamavano Stripe entrambi: il denaro usciva due volte,
  // e uscire è irreversibile.
  // Ora la somma la fa il database in una riga sola, con il tetto dentro la
  // stessa istruzione. Se non rivendica, non si chiama Stripe: si esce.
  // Il bonifico rimasto a meta' ha gia' la sua prenotazione: non se ne fa un'altra.
  // R17-014 — La prenotazione porta la chiave che va a Stripe (`prenotaIlRimborso`).
  const chiaveDellaPrenotazione = opts.idempotencyKey ?? null;
  // R17-018 — La prenotazione l'ha presa il libro con la chiave (il database ha la 412).
  let prenotataConLaChiave = false;
  let newRefundedTotal = Number(order.refunded_amount_cents ?? 0);
  if (!bonificoDiPrima) {
    const { data: claimRimborso, error: errClaim } = await prenotaIlRimborso(admin, order.id, safeAmountCents, chiaveDellaPrenotazione);
    if (errClaim) {
      logger.error('[refundOrder] accumulo rimborso fallito', { orderId: order.id, message: errClaim.message });
      await prenotazioneConRispostaPersa(admin, order.id, alreadyRefunded, safeAmountCents, chiaveDellaPrenotazione);
      throw new Error('refundOrder: impossibile registrare il rimborso');
    }
    const rivendicato = (Array.isArray(claimRimborso) ? claimRimborso[0] : claimRimborso) as
      | { totale_rimborsato?: number | null; prenotazione?: Prenotazione | null }
      | null
      | undefined;
    if (!rivendicato) {
      throw new RimborsoNonRitentabile('refundOrder: rimborso già registrato o oltre il totale dell ordine');
    }
    const prenotazione: Prenotazione = rivendicato.prenotazione ?? 'nuova';
    prenotataConLaChiave = chiaveDellaPrenotazione != null && rivendicato.prenotazione != null;
    // Un altro tentativo della stessa chiave la sta usando adesso: niente è stato toccato, si
    // riprova dopo. Fuori dal blocco qui sotto apposta: la sua prenotazione non si storna.
    if (prenotazione === 'in_corso') {
      logger.warn('[refundOrder] lo stesso rimborso è già in corso: non si prenota di nuovo', { orderId: order.id, chiave: chiaveDellaPrenotazione });
      throw new RimborsoGiaInCorso(order.id);
    }
    if (prenotazione === 'altra_cifra') {
      throw new RimborsoNonRitentabile('refundOrder: questo rimborso è già prenotato sull ordine con un altra cifra');
    }
    // 'ripresa': la prenotazione è di un tentativo morto prima di finire; è già nel totale.
    newRefundedTotal = Number(rivendicato.totale_rimborsato ?? 0);
  }

  // payment_status distingue REFUNDED (pieno) da PARTIALLY_REFUNDED (parziale).
  const isFull = newRefundedTotal >= grossCents;
  // L'ordine si chiude quando i soldi tornano tutti, OPPURE quando chi decide
  // dice che è chiuso lo stesso (vedi `annullaLOrdine`): «cliente assente» è
  // un ordine finito con un rimborso che non è pieno per scelta.
  const ordineDaChiudere = isFull || opts.annullaLOrdine === true;

  // La chiave di idempotenza. 051 — porta il totale cumulato, non l'importo di
  // QUESTO rimborso: due rimborsi parziali uguali sullo stesso ordine (due
  // volte 10 €) avevano la stessa chiave, e il secondo non avveniva. Il totale
  // e' diverso a ogni passo e uguale a se stesso su un ritentativo. R82 — la
  // stessa regola adesso vale anche per i contanti, che usavano l'importo.
  const chiave =
    opts.idempotencyKey ??
    (tipo === 'carta' ? `refund_${order.id}_tot_${newRefundedTotal}` : `cod_refund_${order.id}_tot_${newRefundedTotal}`);

  // ① I SOLDI TORNANO AL CLIENTE. Fin qui non e' uscito niente: se questo passo
  // cade, la prenotazione fatta sopra torna indietro e il rimborso si puo' rifare.
  //
  // 21/8/2026 — SE STRIPE DICE DI NO, IL DATABASE NON PUÒ DIRE DI SÌ. La riga
  // sopra registra il rimborso PRIMA di muovere i soldi, per chiudere la corsa
  // in cui due percorsi partiti insieme li fanno uscire due volte. Ma se il
  // pagamento poi cade — carta scaduta, rete, database in timeout — restava
  // scritto «rimborsato» su un cliente che non aveva ricevuto niente, e il
  // tetto dentro `accumula_rimborso` impediva pure di riprovare.
  //
  // R82 (11/10/2026) — QUELLA RIPARAZIONE STAVA SOLO NEL RAMO DELLA CARTA. Il
  // ramo dei contanti era scritto a parte, e le due riparazioni (21/8 e R043)
  // non ci erano mai arrivate: se l'accredito sul portafoglio cadeva, la
  // prenotazione restava, la cliente non riceveva niente e il negozio, al
  // secondo tentativo, leggeva «gia' rimborsato per intero». E lo storno della
  // quota al negozio, fuori da ogni protezione, avveniva PRIMA dell'accredito:
  // se l'accredito cadeva, il negozio aveva gia' pagato. Adesso il blocco e'
  // uno solo per tutti i modi: prima il cliente, poi — a soldi usciti — il
  // negozio. La classe di difetto «riparato in un ramo solo» non ha piu' due rami.
  const wasTransferred = order.payout_status === 'TRANSFERRED';
  // Lo stato del pagamento dopo questo rimborso: per il bonifico dei contanti si
  // scrive col segno, nella stessa scrittura.
  const statoDelPagamento = { payment_status: isFull ? 'REFUNDED' : 'PARTIALLY_REFUNDED' };
  // Lo stato del bonifico al negozio segue i SOLDI: solo un rimborso pieno chiude
  // la partita col negozio (su un rimborso parziale la quota proporzionale si
  // addebita piu' sotto, e il residuo resta dovuto). Collaudo del 17/10, quarto
  // giro — e si scrive DOPO lo storno, come prima della semplificazione: scritto
  // col segno, un tentativo morto in mezzo lasciava «REVERSED» senza storno, e la
  // ripresa non chiamava piu' Stripe (`reverseOrderTransfer` guarda TRANSFERRED).
  // 13/11/2026 (R17-024) — Su REVERSAL_FAILED (bonifico uscito, uno storno di prima non riuscito) lo stato
  // non si tocca: è il segno «da recuperare a mano», e REFUNDED lo cancellava.
  const statoDelNegozio = isFull && order.payout_status !== 'REVERSAL_FAILED'
    ? { payout_status: wasTransferred ? 'REVERSED' : 'REFUNDED' }
    : {};

  // 17/10/2026 — L'avviso del bonifico da fare, con tutto quello che serve per
  // pagare (lib/rimborsi/bonifici-da-fare.ts). Una riga per amministratore, con
  // un identificativo che dipende dal rimborso: ritentato, non arriva due volte.
  const chiaveDellAvviso = chiaveDellAvvisoDelBonifico(chiave);
  const avvisoDelBonifico =
    tipo === 'contanti' && ripartoVero.bonificoCents > 0
      ? avvisoDelBonificoDaFare({
          ordineId: order.id,
          bonificoCents: ripartoVero.bonificoCents,
          creditoCents: ripartoVero.creditoCents,
          emailCliente,
          chiave,
          creditoNonRestituitoCents: creditoSenzaAccount,
          resoChiestoIl: opts.resoChiestoIl ?? null,
        })
      : null;

  let refundId: string;
  let stripeRefundId: string | null = null;
  // Il credito e' uscito ma il diario non ha detto quanto: si registra, e lo
  // si dice a chi amministra (piu' sotto, a rimborso scritto).
  let cifraDelCreditoNonVerificata = false;
  // Quello che questo tentativo ha scritto, o forse scritto, e che il `catch`
  // toglie se un passo cade. Si annota PRIMA di scrivere: una scrittura arrivata
  // con la risposta persa ha scritto lo stesso.
  let segnoDaTogliere: string | null = null;
  let avvisoDaTogliere = false;
  try {
    if (tipo === 'carta') {
      // getStripe sta dentro la protezione: senza chiavi lancia, e prima la
      // prenotazione restava in piedi anche in quel caso.
      const stripe = getStripe();
      // Il rimborso della chiave gia' uscito e non contato: si usa quello, non se ne crea un altro.
      const refund: Stripe.Refund = rimborsoGiaUscito ?? await stripe.refunds.create(
        {
          payment_intent: order.stripe_payment_intent as string,
          amount: safeAmountCents,
          metadata: {
            order_id: order.id,
            // 5/11/2026 — Stripe accetta al massimo 500 caratteri per valore:
            // una nota del negozio piu' lunga faceva fallire il rimborso ogni volta.
            // La nota intera resta sul reso.
            ...(opts.reason ? { reason: opts.reason.slice(0, 500) } : {}),
            ...(opts.metadata ?? {}),
            ...(opts.idempotencyKey ? { [METADATO_DELLA_CHIAVE]: chiave } : {}),
            ...(prenotataConLaChiave ? { [METADATO_DEL_LIBRO]: 'chiave' } : {}),
          },
        },
        // Idempotency-Key: doppio-click su risoluzione dispute/reso NON genera doppio rimborso.
        { idempotencyKey: chiave },
      );
      refundId = refund.id;
      stripeRefundId = refund.id;
    } else {
      // Contanti. 17/10/2026 — «RIMBORSO REGISTRATO» VUOL DIRE SEGNO, STATO,
      // AVVISO E CREDITO, OPPURE NIENTE. I passi vanno in quest'ordine, e se uno
      // cade il `catch` toglie quelli fatti prima:
      //  ② il segno `bonifico:<centesimi>:<chiave>` sull'ordine, nella STESSA
      //    scrittura dello stato del pagamento: un ordine «rimborsato» senza il
      //    segno non puo' esistere. Il segno lo scrive solo il server (061), e su
      //    di lui poggiano la pagina dell'ordine e la guardia di `avanza` contro
      //    il secondo bonifico;
      //  ③ l'avviso agli amministratori, l'unico promemoria del bonifico: senza
      //    nessuno che lo riceve, il rimborso non parte (`almenoUnDestinatario`);
      //  ④ per ULTIMO il credito MyCity della parte pagata col credito, che e'
      //    l'unico passo che non si disfa. Prima veniva prima dell'avviso: se
      //    l'avviso cadeva, il negozio poteva respingere il reso e la cliente
      //    teneva il credito di un rimborso che non c'era.
      if (avvisoDelBonifico) {
        const segno = segnoDelBonifico(chiave, ripartoVero.bonificoCents);
        // Un segno che c'era gia' prima di questo tentativo non e' suo: non lo riscrive e non lo toglie.
        if (!bonificoDiPrima) {
          segnoDaTogliere = segno;
          const elencoLetto = (order as { stripe_refund_id?: string | null }).stripe_refund_id ?? null;
          const errSegno = await aggiungiAllElencoDeiRimborsi(admin, order.id, elencoLetto, segno, statoDelPagamento);
          if (errSegno) throw new Error(`refundOrder COD: bonifico non scritto sull ordine: ${errSegno.message}`);
        }
        // Collaudo del 17/10, quarto giro — l'avviso che c'era gia' prima di una ripresa non e'
        // suo: non lo riscrive e non lo toglie. Si annota prima di scrivere solo quando prima non
        // c'era (o e' il primo tentativo): una scrittura arrivata con la risposta persa e' sua.
        if (manca !== 'credito') {
          avvisoDaTogliere = true;
          const avviso = await notifyAdmins(avvisoDelBonifico.titolo, avvisoDelBonifico.testo, avvisoDelBonifico.link, {
            unaVoltaPer: chiaveDellAvviso,
            almenoUnDestinatario: true,
          });
          // Gia' scritto da un altro tentativo: non e' di questo, e non si toglie.
          if (avviso === 'gia-mandato') avvisoDaTogliere = false;
        }
        refundId = segno;
      } else {
        refundId = `wallet:${chiave}`;
      }
      // Idempotente sulla chiave: unique index su wallet_ledger(reason, ref),
      // migrazioni 098 e 143.
      if (ripartoVero.creditoCents > 0) {
        const { error: wErr } = await admin.rpc('wallet_credit', {
          p_user: order.user_id,
          p_cents: ripartoVero.creditoCents,
          p_reason: 'cod_refund',
          p_ref: chiave,
        });
        // 23505 = questo accredito c'e' gia': un tentativo precedente era
        // arrivato fin qui e si era persa solo la risposta. Il credito non si
        // ripete (lo stesso fa la 143, che risponde senza errore, col saldo di
        // prima), e il resto del rimborso — che quel tentativo non aveva
        // registrato — va a termine qui. Prima su 23505 la funzione usciva
        // subito: il cliente aveva il credito, l'ordine restava «pagato» e il
        // negozio teneva la sua quota.
        if (wErr && (wErr as { code?: string }).code !== '23505') {
          const aDiario = await accreditoAvvenutoNonostanteLErrore(admin, chiave);
          if (aDiario == null) throw new Error(`refundOrder COD: accredito wallet fallito: ${wErr.message}`);
          controllaLaCifraGiaAccreditata(aDiario, ripartoVero.creditoCents);
        } else {
          // Il credito di questa chiave c'e': l'ha appena scritto `wallet_credit`,
          // o c'era gia' (23505). Dopo la 143 un doppione non si distingue da un
          // accredito nuovo dalla risposta: si guarda la riga a diario di quella
          // chiave, che c'e' una volta sola (indice unico), e deve dire lo stesso
          // importo. Ma se il diario non si legge NON si torna indietro: il
          // credito e' gia' uscito (vedi `laCifraDelCreditoUscito`).
          const aDiario = await laCifraDelCreditoUscito(admin, chiave, order.id);
          if (aDiario === 'illeggibile') cifraDelCreditoNonVerificata = true;
          else controllaLaCifraGiaAccreditata(aDiario, ripartoVero.creditoCents);
        }
      }
    }
  } catch (err) {
    // Si toglie esattamente quello che questo tentativo aveva messo — l'avviso,
    // il segno con lo stato, la prenotazione — cosi' riprovare e' possibile.
    // Riprovare e' anche sicuro: la chiave dipende dal totale cumulato, che dopo
    // lo storno torna quello di prima — se il rimborso era passato davvero e a
    // cadere e' stata solo la risposta, il secondo tentativo ritrova quello
    // (Stripe con la chiave, il portafoglio con l'indice unico), non ne crea un altro.
    if (avvisoDaTogliere) await togliLAvvisoAgliAmministratori(chiaveDellAvviso);
    if (segnoDaTogliere) {
      await rimettiLOrdineComEra(admin, order.id, segnoDaTogliere, safeAmountCents, {
        payment_status: order.payment_status ?? null,
        payout_status: order.payout_status ?? null,
      });
    }
    // Il bonifico rimasto a meta' non ha prenotato niente: la prenotazione resta del tentativo di prima.
    const { error: errStorno } = bonificoDiPrima
      ? { error: null }
      : await stornaLaPrenotazione(admin, order.id, safeAmountCents, chiaveDellaPrenotazione);
    if (errStorno) {
      logger.error('[refundOrder] STORNO FALLITO: l ordine resta segnato come rimborsato senza esserlo', {
        orderId: order.id, centesimi: safeAmountCents, message: errStorno.message,
      });
    }
    throw err;
  }

  // R82 (terzo giro) — Il credito e' uscito e il rimborso e' registrato, ma il
  // diario non ha confermato la cifra: se un tentativo precedente avesse dato
  // una cifra diversa, lo vede solo una persona. L'avviso dice cosa guardare.
  if (cifraDelCreditoNonVerificata) {
    try {
      await notifyAdmins(
        'Rimborso col credito da controllare',
        `Il rimborso sull'ordine #${order.id.slice(0, 8)} è registrato: ${formatPriceFromCents(ripartoVero.creditoCents)} di credito MyCity al cliente. ` +
          'Il diario del credito in quel momento non ha risposto, quindi la cifra uscita non è stata verificata. ' +
          `Apri il controllo: legge la riga del diario con riferimento ${chiave} e ti dice se dice ${formatPriceFromCents(ripartoVero.creditoCents)}.`,
        // Riesame del 16/10, quarto giro — portava a /admin/orders, dove il diario del credito non
        // si vede: il controllo chiesto si poteva fare solo dal database. Adesso porta alla pagina
        // che lo fa (lib/rimborsi/credito-da-controllare.ts).
        linkAlControlloDelCredito(chiave, ripartoVero.creditoCents),
      );
    } catch (e) {
      logger.error('[refundOrder] avviso del credito da controllare non inviato', { orderId: order.id, e });
    }
  }

  // Il bonifico rimasto a meta' a cui mancava l'avviso, e un'altra ripresa l'ha scritto prima di
  // questa: il resto (la quota del negozio, le email) lo fa lei. Farlo anche qui toglierebbe al
  // negozio la sua quota due volte.
  if (manca === 'avviso' && !avvisoDaTogliere) {
    return {
      refundId,
      reversedCents: 0,
      pieno: isFull,
      modo,
      importoCents: safeAmountCents,
      creditoCents: ripartoVero.creditoCents,
      bonificoCents: ripartoVero.bonificoCents,
    };
  }

  // ② DOPO CHE I SOLDI SONO USCITI NON SI TORNA INDIETRO.
  //
  // 27/8/2026 (R043) — Il recupero della quota dal negozio e' un'ALTRA chiamata
  // di rete, e stava fuori da qualsiasi protezione: se Stripe rispondeva male,
  // la funzione moriva lasciando un ordine ancora «pagato», la merce non
  // rimessa a scaffale, il reso aperto e l'importo gia' segnato come
  // rimborsato. Adesso e' best-effort, come il compenso del fattorino: il
  // rimborso va a termine, e i soldi rimasti al negozio diventano un lavoro
  // dichiarato — sull'ordine e sulla scrivania degli amministratori. R82 —
  // vale anche per i contanti, dove lo storno stava senza nessuna protezione.
  const sellerNet = order.seller_payout_cents ?? 0;
  const quotaDichiarata = opts.quotaNegozioCents;
  // 13/11/2026 (R17-013) — IL RIMBORSO CHE CHIUDE L'ORDINE PRENDE QUELLO CHE RESTA AL NEGOZIO.
  // La proporzione si fa sul lordo intero e sul netto intero del negozio. Ma un rimborso di prima può
  // avergli tolto meno della sua proporzione: l'euro della veloce (quota 0, è di MyCity). Ordine da
  // 19 €, al forno 13,50 €, bonifico partito: l'euro torna senza toccare il forno, poi il reso pieno di
  // 18 € gli toglieva 18 × 13,50 / 19 = 12,79 €, e 71 centesimi restavano al forno su un ordine
  // rimborsato tutto. Adesso il rimborso che porta l'ordine al lordo pieno prende quello che al negozio
  // resta (13,50 €). Con un recupero caduto (REVERSAL_FAILED) quello che resta non si sa (lo recupera
  // una persona): lì resta la proporzione.
  const restaAlNegozio = Math.max(0, sellerNet - Number(order.seller_payout_reversed_cents ?? 0));
  const sellerShare =
    typeof quotaDichiarata === 'number' && Number.isFinite(quotaDichiarata)
      ? Math.max(0, Math.min(Math.round(quotaDichiarata), safeAmountCents, sellerNet))
      : isFull && order.payout_status !== 'REVERSAL_FAILED'
        ? restaAlNegozio
        : grossCents > 0
          ? Math.min(Math.round((safeAmountCents * sellerNet) / grossCents), sellerNet)
          : 0;

  // R03-005 · onda 3 R03-004 — Il segno del rimborso in credito finito (`wallet:<chiave>`): entra nella
  // stessa scrittura della quota del negozio (tolta dal bonifico da fare, o stornata da quello partito),
  // cosi' una ripresa che lo trova sa che non manca niente, e una che non lo trova sa che manca anche la quota.
  const segnoDelCredito =
    tipo === 'contanti' && opts.idempotencyKey && ripartoVero.bonificoCents === 0 && ripartoVero.creditoCents > 0
      ? `wallet:${opts.idempotencyKey}`
      : undefined;
  let stornatoAlNegozio = 0;
  let segnoColloStorno = false;
  let recuperoNonRiuscito: string | null = null;
  try {
    const storno = await reverseOrderTransfer(
      order,
      sellerShare,
      // Onda 3, R03-004 (collaudo) — sul bonifico partito lo storno di un rimborso in credito con la
      // chiave si fa una volta sola, e porta il segno nella sua scrittura (`stornoDelRimborsoConLaChiave`).
      segnoDelCredito && opts.idempotencyKey ? { chiave: opts.idempotencyKey, segno: segnoDelCredito } : undefined,
    );
    stornatoAlNegozio = storno.reversedCents;
    segnoColloStorno = storno.segnoScritto === true;
  } catch (err) {
    recuperoNonRiuscito = err instanceof Error ? err.message : 'errore sconosciuto';
    logger.error('[refundOrder] recupero della quota del negozio fallito dopo il rimborso', {
      orderId: order.id, centesimi: sellerShare, err,
    });
  }
  // 21/8/2026 — Se il bonifico al negozio non e' ancora partito, la sua quota
  // si scala da quello che gli verra' versato (vedi la funzione): una sola
  // copia per tutti i modi di pagare.
  const quotaTolta = segnoColloStorno
    ? { cents: stornatoAlNegozio, segnoScritto: true }
    : await addebitaQuotaVenditoreSeNonPagato(admin, order, sellerShare, stornatoAlNegozio, segnoDelCredito);
  const reversedCents = quotaTolta.cents;
  // Onda 3, R03-005 — il bonifico è partito mentre il rimborso usciva e lo storno della quota non è
  // riuscito: lo stesso promemoria di uno storno caduto qui sopra (REVERSAL_FAILED e avviso, più sotto).
  if (quotaTolta.recuperoNonRiuscito && !recuperoNonRiuscito) recuperoNonRiuscito = quotaTolta.recuperoNonRiuscito;
  // 13/11/2026 (R17-024) — IL BONIFICO E' USCITO E UNO STORNO DI PRIMA NON E' RIUSCITO: SI DICE, A MANO.
  // Lo storno qui sopra parte solo su TRANSFERRED e la quota non scende dal bonifico (già partito): senza
  // questo avviso i soldi restavano al negozio e nessuno lo sapeva. Col rimborso pieno la cifra è tutto
  // quello che il negozio tiene ancora (il netto meno quanto è già rientrato), non solo questa quota.
  if (order.payout_status === 'REVERSAL_FAILED' && sellerShare > 0) {
    const daRiprendere = isFull ? Math.max(0, sellerNet - Number(order.seller_payout_reversed_cents ?? 0)) : sellerShare;
    try {
      await notifyAdmins(
        'Quota del negozio da recuperare a mano',
        `Il rimborso di ${formatPriceFromCents(safeAmountCents)} sull'ordine ${order.id} è uscito. Il bonifico al negozio era già partito e uno storno ` +
          `precedente su questo ordine non è riuscito: ` +
          (isFull
            ? `l'ordine è rimborsato per intero e al negozio vanno ripresi in tutto ${formatPriceFromCents(daRiprendere)} (il netto meno quanto è già rientrato). `
            : `ai soldi da riprendere al negozio si aggiungono ${formatPriceFromCents(daRiprendere)}. `) +
          "Prima di stornarli a mano, guarda su Stripe (Connect → il bonifico dell'ordine → Storni) quanto è già rientrato.",
        '/admin/orders',
        { unaVoltaPer: `quota-a-mano:${order.id}:${chiave}` },
      );
    } catch (e) {
      logger.error('[refundOrder] avviso della quota da recuperare a mano non inviato', { orderId: order.id, centesimi: daRiprendere, e });
    }
  }
  // 28/11/2026 (onda 3, R14-013) — L'AVVISO SEGUE LO STATO DEL BONIFICO SU CUI LA QUOTA SI È SCRITTA.
  // Si guardava lo stato letto all'inizio. Ma Nicola può segnare «Bonifico fatto» proprio in quei secondi
  // (HELD → PAID_MANUALLY): la quota allora si scrive sul bonifico già fatto (la scrittura condizionata
  // se ne accorge e rilegge), e il bonifico è partito con la quota dentro. L'avviso diceva «già tolti da
  // Da versare, versa quello che c'è scritto»: proprio quello che non andava fatto. Adesso l'avviso è
  // quello dello stato su cui la quota è passata davvero (senza quota scritta, quello letto all'inizio).
  const bonificoDellaQuota = quotaTolta.statoAllaScrittura !== undefined ? quotaTolta.statoAllaScrittura : order.payout_status;
  // R04-005 — «Già tolti da Da versare» solo se la quota si è scritta davvero: con la scrittura caduta la
  // pagina dei bonifici dice ancora il netto pieno, e l'avviso giusto è quello qui sotto.
  if (tipo === 'contanti' && bonificoDellaQuota === 'HELD' && sellerShare > 0 && !quotaTolta.scritturaCaduta) {
    await avvisaDellaQuotaDaTrattenere(admin, order.id, sellerShare, chiave);
  }
  // R04-005 — LA QUOTA CHE NON SI È SCRITTA È UN LAVORO DICHIARATO, COME LO STORNO CADUTO.
  // Il rimborso è uscito ma la quota del negozio non è tolta dal bonifico ancora da fare: il giro dei
  // bonifici (carta) o la pagina «Da versare» (contanti) gli darebbero il netto pieno. Prima la funzione
  // rispondeva come «niente da togliere» e lo sapeva solo il log. Un avviso, una volta per rimborso.
  if (quotaTolta.scritturaCaduta && sellerShare > 0) {
    try {
      await notifyAdmins(
        'Quota del negozio non tolta dopo un rimborso',
        `Il rimborso di ${formatPriceFromCents(safeAmountCents)} sull'ordine ${order.id} è uscito, ma la quota del negozio ` +
          `(${formatPriceFromCents(sellerShare)}) non si è potuta togliere dal bonifico ancora da fare (${quotaTolta.scritturaCaduta}). ` +
          (tipo === 'contanti'
            ? `«Da versare» per questo ordine dice ancora il netto pieno: versa ${formatPriceFromCents(sellerShare)} in meno, o riprendili dal negozio se l'hai già pagato. `
            : `Il giro dei bonifici gli verserebbe il netto pieno: riprendi ${formatPriceFromCents(sellerShare)} dal bonifico del negozio (Connect → il bonifico → Storni). `) +
          'Prima guarda nella pagina dei bonifici se nel frattempo la quota è già stata tolta (un nuovo tentativo dello stesso rimborso la toglie da solo).',
        tipo === 'contanti' ? '/admin/cod-remittance' : '/admin/payouts',
        { unaVoltaPer: `quota-non-tolta:${order.id}:${chiave}` },
      );
    } catch (e) {
      logger.error('[refundOrder] avviso della quota non tolta non inviato', { orderId: order.id, centesimi: sellerShare, e });
    }
  }
  // Onda 3, R03-007 — il bonifico a mano di questo ordine è già segnato fatto: la quota si riprende dal negozio.
  if (tipo === 'contanti' && bonificoDellaQuota === 'PAID_MANUALLY' && sellerShare > 0) {
    // Ondata 2 (Nicola, 2/12/2026) — il bonifico del lunedì è già partito: la quota non si toglie più da
    // niente, è un debito del negozio. Si scrive fra i suoi debiti (999zl) e l'avviso dice se è scritto.
    const debito = await registraIlDebitoDelNegozio(admin, order.id, quotaTolta.cents > 0 ? quotaTolta.cents : sellerShare, chiave);
    await avvisaDellaQuotaDaTrattenere(admin, order.id, sellerShare, chiave, true, debito);
  }
  // R15-003 — IL RITIRO PAGATO IN CONTANTI AL BANCO E POI RIMBORSATO: I SOLDI SONO IN CASSA AL NEGOZIO.
  // Sul ritiro (CASH_IN_STORE) il negozio ha incassato tutto al banco, e il bonifico al cliente lo fa MyCity.
  // La quota si scriveva solo sull'ordine, nessun avviso partiva, e la 916 toglie dal conto del lunedì il
  // ritiro rimborsato, anche in parte: il negozio teneva tutto. Come per il bonifico a mano già fatto (qui
  // sopra) non c'è un bonifico da cui toglierli: si scrive il debito del negozio e si avvisa.
  // Quanto: con la commissione ancora da regolare (payout_at vuoto) il negozio ha in cassa proprio i contanti
  // che tornano al cliente (la merce e la commissione di quella parte); con la commissione già regolata dal
  // «Bonifico fatto» MyCity l'ha già presa, e si riprende la quota del negozio. payout_at si rilegge qui:
  // con il rimborso scritto sull'ordine `segna_bonifico_manuale` (916) il ritiro non lo regola più.
  if (tipo === 'contanti' && bonificoDellaQuota === 'CASH_IN_STORE') {
    let commissioneRegolata = true;
    try {
      const { data: ritiro, error: errRitiro } = await admin.from('orders').select('payout_at').eq('id', order.id).maybeSingle();
      if (errRitiro) throw new Error(errRitiro.message);
      commissioneRegolata = Boolean((ritiro as { payout_at?: string | null } | null)?.payout_at);
    } catch (e) {
      logger.error('[refundOrder] ritiro al banco: commissione regolata o no non letta, si riprende la sola quota', { orderId: order.id, e });
    }
    const daRiprendere = commissioneRegolata ? (quotaTolta.cents > 0 ? quotaTolta.cents : sellerShare) : ripartoVero.bonificoCents;
    if (daRiprendere > 0) {
      const debito = await registraIlDebitoDelNegozio(admin, order.id, daRiprendere, chiave, 'Rimborso al cliente di un ritiro pagato in contanti al banco');
      await avvisaDellaQuotaDaTrattenere(admin, order.id, daRiprendere, chiave, true, debito, true);
    }
  }
  // R03-005 — il segno del rimborso in credito finito (vedi sopra, `wallet:<chiave>`): si scrive
  // dopo la quota del negozio, cosi' una ripresa che lo trova sa che non manca niente. Qui solo quando
  // non e' entrato con la quota (nessuna quota da togliere dal bonifico da fare: storno, quota zero).
  // Onda 3, R03-004 (collaudo) — Non dopo uno storno uscito su Stripe ma non registrato sull'ordine: senza
  // il segno la ripresa lo ritrova fra gli storni del bonifico e scrive totale e segno insieme; col segno
  // scritto qui il totale stornato resterebbe sbagliato per sempre.
  const stornoNonRegistrato = stornatoAlNegozio > 0 && !segnoColloStorno;
  // R04-005 — Né con la quota caduta: il segno dice «quota compresa», e una ripresa che lo trova uscirebbe
  // subito senza toglierla.
  if (segnoDelCredito && !quotaTolta.segnoScritto && !stornoNonRegistrato && !quotaTolta.scritturaCaduta) {
    const errSegno = await aggiungiAllElencoDeiRimborsi(
      admin,
      order.id,
      (order as { stripe_refund_id?: string | null }).stripe_refund_id ?? null,
      segnoDelCredito,
    );
    if (errSegno) {
      logger.error('[refundOrder] segno del rimborso in credito non scritto sull ordine', { orderId: order.id, message: errSegno.message });
    }
  }

  // 16/10 (riesame) — AGGIUNTO all'elenco, non al suo posto: l'elenco è la
  // memoria dei rimborsi dal cruscotto già registrati quando Stripe non ha
  // messo l'etichetta, e sostituirlo li faceva registrare una seconda volta.
  // 16/10 (quinto riesame) — e aggiunto all'elenco di ADESSO, non a quello letto
  // all'inizio: vedi `aggiungiAllElencoDeiRimborsi`. (Il segno del bonifico dei
  // contanti e' gia' scritto sopra, insieme allo stato del pagamento.)
  if (stripeRefundId) {
    const errElenco = await aggiungiAllElencoDeiRimborsi(
      admin,
      order.id,
      (order as { stripe_refund_id?: string | null }).stripe_refund_id ?? null,
      stripeRefundId,
    );
    if (errElenco) {
      logger.error('[refundOrder] rimborso non aggiunto all elenco dei rimborsi dell ordine', {
        orderId: order.id, rimborso: stripeRefundId, message: errElenco.message,
      });
    }
  }
  const statoDaScrivere: Record<string, unknown> = {
    // `refunded_amount_cents` l'ha già scritto `accumula_rimborso`: riscriverlo
    // qui riaprirebbe la corsa che quella funzione serve a chiudere. (Il ramo
    // dei contanti lo riscriveva: era la stessa corsa, rimasta aperta li'.)
    // Lo stato del pagamento del bonifico dei contanti e' gia' scritto col segno.
    ...(avvisoDelBonifico ? {} : statoDelPagamento),
    ...statoDelNegozio,
    // La consegna segue l'ORDINE: si annulla quando l'ordine è chiuso, anche
    // se il rimborso non è pieno (vedi `annullaLOrdine`).
    //
    // 054 — Un ordine già CONSEGNATO non torna «annullato» perché è stato
    // rimborsato: la consegna è avvenuta, il fattorino l'ha fatta, e
    // riscrivere quello stato cancellava dai numeri consegne vere e faceva
    // sparire l'ordine dalle liste operative.
    //
    // NB contanti: la consegna NON si annulla mai qui. Il contante incassato
    // dal fattorino resta dovuto e va riconciliato: annullare l'ordine lo
    // toglierebbe dall'atteso della riconciliazione.
    ...(tipo === 'carta' && ordineDaChiudere && order.delivery_status !== 'DELIVERED'
      ? { delivery_status: 'CANCELED', canceled_at: new Date().toISOString() }
      : {}),
  };
  const { error: errStato } = Object.keys(statoDaScrivere).length === 0
    ? { error: null }
    : await scriviLoStatoDelRimborso(admin, order.id, statoDaScrivere, newRefundedTotal, grossCents, bonificoDellaQuota ?? null);
  // 13/11/2026 (R17-025) — Il rimborso pieno ha chiuso un bonifico che non era partito (REFUNDED): ma il
  // giro può averlo pagato mentre il rimborso usciva, e questa scrittura ci è passata sopra. Si rilegge:
  // se ora c'è un bonifico, al negozio di un ordine rimborsato tutto non spetta niente e si storna.
  // (Se invece il giro scrive dopo di noi, la sua scrittura trova REFUNDED e lo storna lui.)
  // Onda 3, R03-005 (collaudo) — se questo storno riesce, il recupero caduto prima (lo storno della quota sul
  // bonifico partito durante il rimborso) è fatto: niente REVERSAL_FAILED e niente «da recuperare a mano», più sotto.
  let recuperatoDopo = false;
  if (!errStato && (statoDelNegozio as { payout_status?: string }).payout_status === 'REFUNDED' && !order.stripe_transfer_id) {
    const { data: dopo } = await admin.from('orders').select('payout_status, stripe_transfer_id').eq('id', order.id).single();
    const bonificoNelFrattempo = (dopo as { payout_status?: string | null; stripe_transfer_id?: string | null } | null) ?? null;
    if (bonificoNelFrattempo?.payout_status === 'REFUNDED' && bonificoNelFrattempo.stripe_transfer_id) {
      const esito = await stornaIlBonificoDellOrdineRimborsato(order.id, bonificoNelFrattempo.stripe_transfer_id);
      recuperatoDopo = esito === 'stornato' || esito === 'niente';
    }
  }
  if (errStato) {
    logger.error('[refundOrder] stato del rimborso non scritto sull ordine', {
      orderId: order.id, message: errStato.message,
    });
    // 5/11/2026 — I soldi sono gia' usciti: una riga nel log sola non la legge
    // nessuno, e l'ordine resta «pagato» (o vivo) con un rimborso fatto.
    try {
      await notifyAdmins(
        'Rimborso uscito ma stato dell ordine non aggiornato',
        `Il rimborso sull'ordine #${order.id.slice(0, 8)} è uscito, ma non sono riuscito a scrivere sull'ordine ` +
          `${Object.keys(statoDaScrivere).join(', ')}: controlla stato e pagamento dell'ordine prima di toccarlo. Non rifare il rimborso.`,
        '/admin/orders',
        { unaVoltaPer: `stato-rimborso-non-scritto:${order.id}:${chiave}` },
      );
    } catch (e) {
      logger.error('[refundOrder] avviso dello stato non scritto non inviato', { orderId: order.id, e });
    }
  }

  // Rimborso totale: si recupera anche il compenso del fattorino, altrimenti la
  // piattaforma restituisce tutto al cliente e paga la consegna di tasca sua.
  // 28/11/2026 (onda 3, R14-012) — DOPO LO STATO «RIMBORSATO», COL COMPENSO RILETTO ADESSO.
  // Si guardava il compenso letto all'inizio, prima dei soldi: se in quel momento il giro lo stava
  // versando (PROCESSING), lo storno non partiva, il giro scriveva TRANSFERRED subito dopo e il
  // fattorino teneva il compenso di un ordine reso tutto. Adesso prima si scrive «rimborsato» (qui
  // sopra), poi si rilegge il compenso: se il giro l'ha già registrato lo si storna qui; se lo registra
  // dopo, trova lui «rimborsato» e lo storna lui (`releaseRiderPayout`). La stessa chiave dello storno
  // fa sì che, se lo vedono tutti e due, Stripe lo faccia una volta sola. Rilettura caduta: si usa
  // l'ordine letto all'inizio, come prima.
  if (isFull) {
    try {
      const { data: compensoOra, error: errCompenso } = await admin
        .from('orders')
        .select('id, rider_id, rider_transfer_id, rider_payout_status, rider_payout_reversed_cents, rider_fee_cents, shipping_cost')
        .eq('id', order.id)
        .single();
      const compenso = (!errCompenso && compensoOra ? compensoOra : order) as unknown as RiderReversibleOrder;
      await reverseRiderTransfer(compenso);
    } catch (err) {
      logger.error('[stripe] recupero compenso rider fallito', { orderId: order.id, err });
    }
  }

  // R043 — Il recupero mancato si scrive DOPO l'aggiornamento buono, e in una
  // riga sua: se il vincolo del database non conoscesse ancora questo stato
  // (vedi migrazione 130), a cadere sarebbe solo il promemoria, non il rimborso.
  // Onda 3, R03-005 (collaudo) — Non dopo uno storno R17-025 riuscito (`recuperatoDopo`): i soldi sono già
  // rientrati e l'ordine è REVERSED. Scriverci sopra REVERSAL_FAILED e dire «vanno recuperati a mano»
  // faceva riprendere al negozio una seconda volta una quota già tornata.
  if (recuperoNonRiuscito && recuperatoDopo) {
    logger.warn('[refundOrder] storno della quota caduto ma bonifico stornato subito dopo: niente da recuperare a mano', { orderId: order.id });
  }
  if (recuperoNonRiuscito && !recuperatoDopo) {
    const { error: errSegno } = await admin
      .from('orders')
      .update({ payout_status: 'REVERSAL_FAILED', reversal_error: recuperoNonRiuscito.slice(0, 500) })
      .eq('id', order.id);
    if (errSegno) {
      logger.error('[refundOrder] recupero mancato non registrato sull ordine', {
        orderId: order.id, message: errSegno.message,
      });
    }
    try {
      await notifyAdmins(
        'Storno al venditore non riuscito',
        `Il rimborso sull'ordine ${order.id} è uscito, ma i ${formatPriceFromCents(sellerShare)} di quota del negozio non sono rientrati (${recuperoNonRiuscito}). Vanno recuperati a mano.`,
        '/admin/orders',
      );
    } catch (e) {
      logger.error('[refundOrder] avviso agli admin non inviato', { orderId: order.id, e });
    }
  }

  // 17/10/2026 — L'avviso del bonifico va anche per email alla casella dei
  // contatti pubblici, dove arrivano le risposte dei clienti con l'IBAN: la
  // campanella mostra le ultime 50 notifiche, la casella no. Non fa parte del
  // rimborso registrato: se non parte, resta scritto nei log.
  if (avvisoDelBonifico) {
    try {
      const posta = bonificoDaFareTemplate({
        ordineId: order.id,
        bonificoCents: ripartoVero.bonificoCents,
        testo: avvisoDelBonifico.testo,
      });
      const inviata = await sendEmail({ to: indirizzoContatto('info'), subject: posta.subject, html: posta.html, text: posta.text });
      if (!inviata.ok) {
        logger.error('[refundOrder] email del bonifico da fare non partita', { orderId: order.id, chiave });
      }
    } catch (e) {
      logger.error('[refundOrder] email del bonifico da fare non partita', { orderId: order.id, chiave, e });
    }
  }

  // Ordine chiuso → la merce torna a scaffale (P0-4). Il rimborso pieno è il
  // caso normale; «cliente assente» è un ordine chiuso con un rimborso che non
  // è pieno per scelta, e la merce torna lo stesso (vedi `annullaLOrdine`).
  //
  // 8/9/2026 — E torna UNA VOLTA SOLA. Finché a chiudere l'ordine era solo il
  // rimborso pieno, la seconda chiamata era impossibile per costruzione: dopo
  // un rimborso pieno non resta niente da rimborsare. Con l'annullo dichiarato
  // no — 25,00 su 30,00 chiudono l'ordine e i 5,00 restanti possono uscire
  // dopo — e la somma sarebbe girata due volte. La regola sta in
  // lib/ordini/rimessa-a-scaffale.ts, dove una prova può eseguirla.
  // R31-022 — Merce già col fattorino o col cliente: non si rimette in vendita.
  if (opts.merceNonTorna === true) {
    logger.info('[scaffale] merce gia uscita dal negozio: non torna a scaffale', { orderId: order.id });
  } else {
    await rimettiLaMerceAScaffale(admin, order, {
      ordineDaChiudere,
      giaRimborsatoPrimaCents: alreadyRefunded,
      annullatoDaChiChiama: opts.annullatoDaChiChiama === true,
      // 5/11/2026 — La merce torna in negozio solo col reso (o col fattorino,
      // quando il cliente e' assente): un reclamo chiuso col rimborso pieno su un
      // ordine consegnato non la rimette in vendita.
      // Onda 3, R14-017 — La chiave del reso dice «c'è un reso», non «la merce è tornata»: chi rimborsa
      // prima che torni (l'approvazione col rimborso subito, in `decide`) passa `merceNonTorna`.
      merceTornata:
        opts.annullaLOrdine === true ||
        (typeof opts.metadata?.return_id === 'string' && opts.metadata.return_id.length > 0) ||
        (opts.idempotencyKey ?? '').startsWith('return_'),
    });
  }

  // Onda 3, R14-018 — con la chiave del rimborso: la ripresa di un rimborso già uscito la rimanda uguale.
  const emailAlCliente = await notifyRefundBuyer(emailCliente, order.id, safeAmountCents, opts, ripartoVero, order.user_id ?? null, refundId);
  // 5/11/2026 — L'IBAN si chiede solo con quell'email, e l'avviso del bonifico
  // da fare dice a Nicola che e' partita. Se non e' partita, glielo si dice.
  if (emailAlCliente === 'non-partita' && ripartoVero.bonificoCents > 0) {
    try {
      await notifyAdmins(
        'Email al cliente per l IBAN non partita',
        `L'email che chiede l'IBAN al cliente dell'ordine #${order.id.slice(0, 8)} NON è partita: scrivigli tu per il bonifico di ` +
          `${formatPriceFromCents(ripartoVero.bonificoCents)} (non aspettare la sua risposta).`,
        '/admin/orders',
        { unaVoltaPer: `iban-non-chiesto:${chiave}` },
      );
    } catch (e) {
      logger.error('[refundOrder] avviso dell email per l IBAN non partita non inviato', { orderId: order.id, e });
    }
  }

  return {
    refundId,
    reversedCents,
    pieno: isFull,
    modo,
    importoCents: safeAmountCents,
    creditoCents: ripartoVero.creditoCents,
    bonificoCents: ripartoVero.bonificoCents,
  };
}
