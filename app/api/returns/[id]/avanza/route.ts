import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getServerSupabase, getAdminSupabase } from '@/lib/supabase/server';
import { isStripeConfigured } from '@/lib/stripe/client';
import {
  AccreditoGiaUscitoConAltroImporto,
  cosaMancaAlBonifico,
  ilRimborsoDellaChiaveGiaUscito,
  RimborsoInAttesaDellaDivisione,
  refundOrder,
} from '@/lib/stripe/payout';
import { logger } from '@/lib/logger';
import { withAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors } from '@/lib/api/responses';
import { CorpoTroppoGrande, jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { COLONNE_124, conRipiegoSchema, senzaColonne } from '@/lib/db/migrazione-124';
import { chiComandaIlReso } from '../../chi-comanda-il-reso';
import {
  eUnRecesso,
  interoDelRecesso,
  motivoNienteDaRestituire,
  percheIlRecessoNonSiChiude,
  percheIlResoTornatoNonSiChiudeSenzaMotivo,
  percheIlRimborsoDelRecessoNonBasta,
  quantoSiPuoRestituire,
  rigaResaCents,
  type RigaDellOrdine,
  type OrdineDaRimborsare,
} from '@/lib/rimborsi/regole-del-rimborso';
import {
  avvisoDelRimborsoNonRegistrato,
  bonificoDaFinire,
  RIMBORSO_PARTITO_MA_NON_REGISTRATO,
  titoloDelResoRimborsato,
} from '@/lib/rimborsi/bonifici-da-fare';
import { bonificoDellaChiave, rimborsiGiaScritti } from '@/lib/stripe/elenco-dei-rimborsi';
import { notifyAdmins } from '@/lib/stripe/webhook/comune';
import { scriviCampanella } from '@/lib/ordini/campanella';
import { formatPriceFromCents } from '@/lib/format';
import { sendEmail } from '@/lib/email/client';
import { resoChiusoSenzaRimborsoAlClienteTemplate } from '@/lib/rimborsi/email-del-reso-chiuso';

export const runtime = 'nodejs';

/**
 * UN RESO APPROVATO DEVE POTER ARRIVARE A FINE CORSA.
 *
 * 27/8/2026 (R042) — QUESTA ROTTA NON ESISTEVA, e il commento in cima a
 * `decide` la prometteva già: «transizione RECEIVED -> REFUNDED via altro
 * endpoint». Sotto `app/api/returns` c'erano due sole cartelle, `create` e
 * `[id]/decide`, e l'unica altra scrittura sulla tabella `returns` in tutto il
 * repository azzerava le note alla cancellazione di un account.
 *
 * La conseguenza non era di forma. Il giro dei bonifici esclude dai pagamenti
 * gli ordini con un reso in REQUESTED, APPROVED, SHIPPED_BACK o RECEIVED. Un
 * cliente apre un reso, il negozio lo approva e aspetta la merce indietro: da
 * quel momento il bonifico di quell'ordine è fermo PER SEMPRE, anche se il reso
 * poi non arriva o si chiude di persona. Il negozio vedeva «in attesa» senza
 * scadenza e telefonava; l'amministratore non aveva nessun comando per
 * sbloccare.
 *
 * Qui c'è quel comando. Le tappe sono quelle già dichiarate nello schema del
 * database (migrazione 024), e ognuna parte solo dallo stato giusto:
 *  · APPROVED    → SHIPPED_BACK  il cliente ha rispedito
 *  · SHIPPED_BACK/APPROVED → RECEIVED  la merce è tornata
 *  · RECEIVED    → REFUNDED      i soldi tornano al cliente (chiude il reso)
 *  · qualunque stato aperto → CANCELED  il reso si chiude senza rimborso
 *    (non il recesso: vedi `percheIlRecessoNonSiChiude`)
 *    (merce mai partita, accordo di persona, cliente che ci ripensa): è la
 *    voce che libera il bonifico, e prima non c'era.
 *
 * Chi può: il venditore del reso, o un amministratore.
 */
const Body = z.object({
  stato: z.enum(['SHIPPED_BACK', 'RECEIVED', 'REFUNDED', 'CANCELED']),
  note: z.string().max(1000).optional(),
  refundAmountCents: z.number().int().positive().optional(),
});

/** Da dove si può arrivare a ogni tappa. Fuori da qui non si passa. */
const PARTENZE_AMMESSE: Record<string, string[]> = {
  SHIPPED_BACK: ['APPROVED'],
  RECEIVED: ['APPROVED', 'SHIPPED_BACK'],
  REFUNDED: ['RECEIVED'],
  CANCELED: ['REQUESTED', 'APPROVED', 'SHIPPED_BACK', 'RECEIVED'],
};

/**
 * 31/10/2026 — IL RECESSO NON SI CHIUDE «SENZA RIMBORSO».
 *
 * Il ripensamento entro 14 giorni (motivo CHANGED_MIND) e' il recesso del
 * consumatore: non si puo' rifiutare, e il rimborso e' dovuto appena la merce
 * torna o il cliente prova di averla spedita (Cod. Cons. artt. 52, 56 c.3 e 57).
 * `decide` bloccava il «Rifiuta», ma qui «chiudi senza rimborso» passava da
 * ogni stato aperto: anche con la merce gia' in negozio. Era lo stesso rifiuto,
 * per un'altra porta, e il giro dei bonifici pagava il negozio subito dopo.
 *
 * Resta una sola strada legittima: approvato, il cliente non ha rispedito nulla
 * e i 14 giorni che ha per farlo (art. 57) sono passati. Altrimenti si rimborsa,
 * anche in parte se la merce e' tornata rovinata.
 */
// La regola vive in lib/rimborsi/regole-del-rimborso.ts, la stessa che usa la scheda del negozio.

/**
 * 31/10/2026 — IL CLIENTE PUO' RITIRARE LA SUA RICHIESTA.
 *
 * Un recesso che il cliente lascia cadere prima che la merce parta restava
 * aperto: il negozio non puo' chiuderlo (sarebbe il rifiuto per un'altra porta)
 * e il bonifico dell'ordine stava fermo almeno 14 giorni. Chi ha chiesto il reso
 * puo' ritirarlo finche' la merce non e' in viaggio. Chi e' il cliente lo dice
 * l'ordine, non la riga del reso.
 */
const PARTENZE_DEL_RITIRO = ['REQUESTED', 'APPROVED'];

async function eIlClienteDellOrdine(
  orderId: string,
  utenteId: string,
): Promise<{ sellerId: string | null } | 'guasto' | null> {
  const { data, error } = await getAdminSupabase().from('orders').select('user_id, seller_id').eq('id', orderId).single();
  // 20/11/2026 (R04-009) — Una lettura caduta non è «non sei il cliente»: chi chiama la dice «riprova».
  if (error && (error as { code?: string }).code !== 'PGRST116') return 'guasto';
  const ordine = data as { user_id?: string | null; seller_id?: string | null } | null;
  return ordine?.user_id && ordine.user_id === utenteId ? { sellerId: ordine.seller_id ?? null } : null;
}

/**
 * 13/11/2026 (R17-004) — IL RIMBORSO CON LA CARTA DI QUESTO RESO E' GIA' USCITO.
 *
 * Il negozio approva un reso da 40 € su un ordine con carta da 40 €: Stripe rimborsa e l'ordine
 * conta 40 €, poi cade la scrittura dell'esito sul reso (decide risponde 500, il reso resta
 * APPROVED). Coi passi normali («merce ricevuta», «rimborsato») il residuo dell'ordine e' zero, e qui
 * si rispondeva «già rimborsato per intero» (o «non può superare») prima che `refundOrder` potesse
 * riconoscere il rimborso della chiave del reso: il reso non si chiudeva mai «rimborsato». Sui
 * contanti lo dice il segno sull'ordine (`giaSullOrdine`); sulla carta il testimone e' Stripe. Si
 * guarda solo quando il residuo non basta; una lettura caduta lascia la risposta di prima.
 */
async function ilRimborsoDelResoGiaSullaCarta(
  ordine: OrdineDaRimborsare,
  ret: { id: string; order_id: string },
): Promise<{ refundId: string; centesimi: number } | null> {
  if (!ordine.stripe_payment_intent || !isStripeConfigured()) return null;
  try {
    const visto = await ilRimborsoDellaChiaveGiaUscito(
      { id: ret.order_id, stripe_payment_intent: ordine.stripe_payment_intent },
      `return_${ret.id}`,
      ret.id,
    );
    return visto ? { refundId: visto.uscito.id, centesimi: visto.uscito.amount ?? 0 } : null;
  } catch (err) {
    logger.error('[returns/avanza] rimborsi del pagamento non letti: resta il controllo sul residuo', { returnId: ret.id, err });
    return null;
  }
}

/**
 * Onda 3, R03-004 (collaudo) — Il credito MyCity del rimborso di questo reso è già a diario? (`wallet_ledger`,
 * motivo `cod_refund`, riferimento `return_<id>`: la chiave che `refundOrder` usa per i resi.) 'guasto' se il
 * diario non risponde: «non lo so» non è «non c'è».
 */
const inContanti = (o: OrdineDaRimborsare): boolean => !o.stripe_payment_intent && o.payment_method === 'cod';

async function ilCreditoDelResoADiario(retId: string): Promise<boolean | 'guasto'> {
  try {
    const { data, error } = await getAdminSupabase()
      .from('wallet_ledger')
      .select('delta_cents')
      .eq('reason', 'cod_refund')
      .eq('ref', `return_${retId}`)
      .maybeSingle();
    if (error) return 'guasto';
    return !!data;
  } catch (err) {
    logger.error('[returns/avanza] diario del credito non letto', { returnId: retId, err });
    return 'guasto';
  }
}

async function handler(req: NextRequest, user: { id: string }, params: { id: string }): Promise<NextResponse> {
  let body;
  try {
    body = Body.parse(await jsonRichiesta(req, TETTO_JSON));
  } catch (e) {
  /**
   * 6/9/2026 — «TROPPO GRANDE» E «DATI NON VALIDI» NON SONO LA STESSA COSA.
   *
   * Il tetto sul corpo lancia un errore che porta con sé lo stato giusto (413).
   * Questo `catch` lo raccoglieva insieme a un JSON rotto e rispondeva 400
   * «Dati non validi»: chi manda troppa roba non capisce che deve solo mandarne
   * meno, e nei registri un limite superato non si distingue da un errore del
   * browser. Le rotte AI questa distinzione ce l'hanno da fine agosto (R153),
   * queste tre no.
   */
    if (e instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge('La richiesta è troppo grande: scrivi una nota più corta.');
    return ApiErrors.invalidRequest('Dati non validi', e instanceof Error ? e.message : undefined);
  }

  const supa = await getServerSupabase();
  const { data: ret, error } = await supa
    .from('returns')
    .select('id, status, seller_id, buyer_id, order_id, reason, refund_amount_cents, created_at, refund_id, order_item_id, decided_at')
    .eq('id', params.id)
    .single();

  // 20/11/2026 (R04-009) — Un database che non risponde non è un reso che non c'è: «riprova», non 404.
  // «Non c'è» davvero: PGRST116 («nessuna riga») e 22P02 (un id che non è un UUID: nessun reso può averlo).
  const codiceReso = (error as { code?: string } | null)?.code;
  if (error && codiceReso !== 'PGRST116' && codiceReso !== '22P02') {
    logger.error('[returns/avanza] reso non letto', { returnId: params.id, code: codiceReso });
    return ApiErrors.unavailable('Non riusciamo a leggere il reso adesso: riprova fra poco.');
  }
  if (!ret) return ApiErrors.notFound('Reso non trovato');

  /**
   * 3/9/2026 — IL NEGOZIO LO DICE L'ORDINE, NON IL RESO.
   *
   * Qui c'era `if (ret.seller_id !== user.id)`: il permesso di rimborsare si
   * decideva leggendo una colonna della riga del reso, e quella riga il cliente
   * se la scriveva da solo. Bastava metterci il proprio identificativo per
   * essere «il negozio» e farsi restituire l'ordine intero tenendo la merce.
   * Il venditore vero e' quello dell'ordine, che il cliente non tocca.
   */
  const comando = await chiComandaIlReso(ret.order_id, user.id);
  let ritiro: { sellerId: string | null } | null = null;
  if (!comando.autorizzato) {
    if (comando.motivo === 'guasto') return ApiErrors.unavailable('Non riusciamo a leggere il reso adesso: riprova fra poco.');
    if (comando.motivo === 'ordine-mancante') return ApiErrors.notFound('Ordine del reso non trovato');
    if (body.stato === 'CANCELED') {
      const cliente = await eIlClienteDellOrdine(ret.order_id, user.id);
      if (cliente === 'guasto') return ApiErrors.unavailable("Non riesco a controllare l'ordine del reso: riprova tra poco.");
      ritiro = cliente;
    }
    if (!ritiro) return ApiErrors.forbidden();
    if (!PARTENZE_DEL_RITIRO.includes(ret.status)) {
      return ApiErrors.conflict(
        'La merce è già in viaggio o in negozio: la richiesta non si può più ritirare. Scrivi al negozio.',
      );
    }
    /**
     * 28/11/2026 (onda 3, R03-012) — IL RESO APPROVATO COL RIMBORSO NON SI RITIRA.
     *
     * «Approva» con l'importo (`decide`) scrive APPROVED e la cifra, poi emette il rimborso. Se il cliente
     * ritirava la richiesta in quei secondi, il ritiro passava da APPROVED: al negozio arrivava «↩ Il
     * cliente ha ritirato la richiesta di reso» mentre il rimborso partiva lo stesso, e il giro dei
     * bonifici vedeva l'ordine senza reso aperto. Un reso APPROVED con la cifra del rimborso e senza il suo
     * riferimento ha il rimborso in volo (o già uscito, con la scrittura sul reso caduta): non si ritira.
     * Se il rimborso non parte, `decide` rimette il reso in attesa, e da lì si può ritirare.
     */
    if (ret.status === 'APPROVED' && Number(ret.refund_amount_cents ?? 0) > 0 && !ret.refund_id) {
      return ApiErrors.conflict(
        'Il negozio ha approvato il reso con il rimborso: la richiesta non si può più ritirare. Il rimborso lo trovi nella pagina dell’ordine.',
      );
    }
  }

  // Un «rimborsato» rimasto a meta' si riprende (vedi `ripresa`, piu' sotto).
  const forseRipresa = body.stato === 'REFUNDED' && ret.status === 'REFUNDED' && !ret.refund_id;
  const partenze = PARTENZE_AMMESSE[body.stato];
  if (!forseRipresa && !partenze.includes(ret.status)) {
    return ApiErrors.conflict(`Un reso in ${ret.status} non può passare a ${body.stato}.`);
  }

  if (body.stato === 'CANCELED' && !ritiro) {
    const perche = percheIlRecessoNonSiChiude(ret, Date.now());
    if (perche) return ApiErrors.conflict(perche);
    // Onda 3, R14-015 — con la merce già tornata in negozio, «senza rimborso» solo col motivo scritto.
    const senzaMotivo = percheIlResoTornatoNonSiChiudeSenzaMotivo(ret, body.note);
    if (senzaMotivo) return ApiErrors.conflict(senzaMotivo);
  }

  const admin = getAdminSupabase();

  // Il rimborso si controlla PRIMA di prendere il turno, come su `decide`: un
  // importo impossibile non deve lasciare traccia sul reso, e il venditore deve
  // leggere il motivo invece di un guasto tecnico.
  // R84 — Il tetto lo decide la stessa regola che usa chi muove i soldi: sui
  // contanti conta solo quello che e' stato incassato davvero.
  const COLONNE_ORDINE =
    'stripe_payment_intent, payment_method, gross_total_cents, total_price, refunded_amount_cents, wallet_applied_cents, cash_confirmed_at, payment_status, delivery_status, stripe_refund_id, discount_amount';
  let ordine: OrdineDaRimborsare | null = null;
  let importoRimborso = 0;
  /** R04-012 — La cifra che il negozio aveva chiesto, quando sulla carta ne era già uscita un'altra. */
  let cifraChiesta: number | null = null;
  /**
   * Riesame del 16/10, terzo giro — IL RIMBORSO E' GIA' PARTITO, MA IL RESO NON LO SA.
   *
   * Succede quando la scrittura dell'esito cade dopo il rimborso (in `decide`
   * o qui). Prima il reso restava li': «rimborsato» rispondeva «gia' rimborsato
   * per intero», e l'unica strada era «chiudi senza rimborso», che scriveva al
   * cliente «chiuso senza rimborso» mentre gli dovevamo il bonifico. Adesso, se
   * l'ordine porta gia' il rimborso di questo reso, «rimborsato» lo registra sul
   * reso senza rifarlo (nessun secondo bonifico), e «chiudi» non passa.
   *
   * Collaudo del 17/10, terzo giro — se il tentativo di prima e' morto dopo il segno,
   * l'avviso a chi paga o il credito possono mancare, e registrarlo e basta lasciava il
   * cliente senza soldi: allora «rimborsato» li finisce (vedi `manca`, piu' sotto).
   */
  let giaSullOrdine: { segno: string; centesimi: number } | null = null;
  /**
   * 28/11/2026 (onda 3, R03-004) — IL RIMBORSO IN CREDITO DI QUESTO RESO E' GIA' FINITO.
   *
   * Sui contanti pagati col credito MyCity il rimborso finito lascia sull'ordine il segno
   * `wallet:return_<id>` (lib/stripe/payout.ts). Se poi cadeva la scrittura sul reso, coi passi normali:
   *  · «rimborsato» su un rimborso PIENO trovava il residuo a zero e rispondeva «già rimborsato per
   *    intero»: il reso non si chiudeva mai «rimborsato» (sulla carta lo fa `ilRimborsoDelResoGiaSullaCarta`);
   *  · «chiudi senza rimborso» passava, e al cliente arrivava «chiuso senza rimborso» col credito in tasca.
   * Adesso «rimborsato» lo registra (`refundOrder` riconosce il segno e non rifà niente), e «chiudi» non passa.
   */
  let giaColCredito = false;

  if (body.stato === 'REFUNDED' || body.stato === 'CANCELED') {
    const { data, error: errOrdine } = await conRipiegoSchema(
      'orders.select (avanzamento del reso)',
      () => admin.from('orders').select(COLONNE_ORDINE).eq('id', ret.order_id).single(),
      () => admin.from('orders').select(senzaColonne(COLONNE_ORDINE, COLONNE_124)).eq('id', ret.order_id).single(),
    );
    ordine = (data ?? null) as OrdineDaRimborsare | null;
    if (!ordine) {
      // R04-009 — Lettura caduta: «riprova» anche per il rimborso, non solo per il ritiro.
      return errOrdine && (body.stato === 'CANCELED' || (errOrdine as { code?: string }).code !== 'PGRST116')
        ? ApiErrors.unavailable("Non riesco a controllare l'ordine del reso: riprova tra poco.")
        : ApiErrors.notFound('Ordine del reso non trovato');
    }
    giaSullOrdine = bonificoDellaChiave(ordine as { stripe_refund_id?: string | null }, `return_${ret.id}`);
    giaColCredito = rimborsiGiaScritti(ordine as { stripe_refund_id?: string | null }).has(`wallet:return_${ret.id}`);
    /**
     * Onda 3, R03-004 (collaudo) — IL CREDITO A DIARIO VALE QUANTO IL SEGNO.
     * Il segno nasce con la quota del negozio: se cade quella scrittura (o il processo muore dopo il
     * credito) il segno non c'è, ma il credito di `return_<id>` è a diario. Su un contante con un rimborso
     * deciso si guarda anche il diario: «chiudi senza rimborso» non passa, e «rimborsato» (quando il
     * residuo non basta, più sotto) lascia a `refundOrder` di finire quota e segno. Un diario che non
     * risponde ferma la chiusura («riprova»).
     */
    if (body.stato === 'CANCELED' && !giaColCredito && inContanti(ordine) && Number(ret.refund_amount_cents ?? 0) > 0) {
      const aDiario = await ilCreditoDelResoADiario(ret.id);
      if (aDiario === 'guasto') return ApiErrors.unavailable('Non riesco a controllare il rimborso del reso: riprova tra poco.');
      giaColCredito = aDiario;
    }
  }

  /**
   * Collaudo del 17/10, terzo giro — «RIMBORSATO» RIMASTO A META' SI RIPRENDE.
   * Il turno scrive «rimborsato» prima dei soldi: se la funzione muore dentro il
   * rimborso, il reso resta «rimborsato» senza riferimento, e un secondo
   * «rimborsato» rispondeva 409 mentre il bonifico non l'aveva chiesto nessuno.
   * Se l'ordine porta il bonifico di questo reso, lo si finisce, senza un nuovo turno.
   */
  const ripresa = forseRipresa && !!giaSullOrdine;
  if (forseRipresa && !ripresa) {
    return ApiErrors.conflict(`Un reso in ${ret.status} non può passare a ${body.stato}.`);
  }

  if (body.stato === 'CANCELED' && (giaSullOrdine || giaColCredito)) {
    return ApiErrors.conflict(
      'Il rimborso di questo reso è già partito: non si può chiudere «senza rimborso». ' +
        'Segna la merce come ricevuta e poi il reso come rimborsato: il rimborso non si ripete, si registra.',
    );
  }

  /**
   * Collaudo del 17/10, quarto giro — SE IL BONIFICO E' FINITO, SI REGISTRA E BASTA.
   * Segno e avviso (e credito) ci sono: si registra sul reso senza ripassare dal rimborso, come
   * prima. Si riprende (`refundOrder`) solo se manca un pezzo. Prima ci si ripassava sempre, e un
   * guasto qualsiasi della ripresa faceva leggere «non è partito» su un rimborso finito.
   */
  let manca: 'avviso' | 'credito' | 'niente' | null = null;
  if (body.stato === 'REFUNDED' && giaSullOrdine) {
    // Il rimborso c'e' gia': si registra quello, con la cifra promessa all'approvazione.
    importoRimborso = Number(ret.refund_amount_cents ?? 0) > 0 ? Number(ret.refund_amount_cents) : giaSullOrdine.centesimi;
    try {
      manca = await cosaMancaAlBonifico(`return_${ret.id}`, importoRimborso - giaSullOrdine.centesimi);
    } catch (err) {
      logger.error('[returns/avanza] bonifico gia sull ordine, non si riesce a vedere se e finito', { returnId: ret.id, err });
      return ApiErrors.unavailable("Non riesco a controllare l'ordine del reso: riprova tra poco.");
    }
  } else if (body.stato === 'REFUNDED' && ordine) {
    const rimborsabile = quantoSiPuoRestituire(ordine);
    const residuoCent = rimborsabile.massimoCents;
    // Se non è indicato niente si rimborsa quello che il venditore aveva già
    // promesso quando ha approvato il reso.
    importoRimborso = body.refundAmountCents ?? Number(ret.refund_amount_cents ?? 0) ?? 0;
    if (importoRimborso <= 0) {
      return ApiErrors.invalidRequest('Indica quanto rimborsare al cliente.');
    }
    // R17-004 — Il residuo non basta: forse e' il rimborso di questo reso, gia' uscito sulla carta.
    const giaSullaCarta =
      rimborsabile.perche !== 'ok' || importoRimborso > residuoCent ? await ilRimborsoDelResoGiaSullaCarta(ordine, ret) : null;
    // Si registra quello che e' uscito: `refundOrder` lo riconosce e non lo rifa'.
    // 26/11/2026 (R04-012) — Ma non in silenzio: se il negozio aveva chiesto un'altra cifra, lo sa (campanella qui sotto).
    if (giaSullaCarta && giaSullaCarta.centesimi !== importoRimborso) cifraChiesta = importoRimborso;
    if (giaSullaCarta) importoRimborso = giaSullaCarta.centesimi;
    // Onda 3, R03-004 — Oppure e' il rimborso in credito di questo reso, gia' uscito (vedi `giaColCredito`):
    // col segno `refundOrder` lo restituisce senza rifarlo; senza il segno (credito a diario) finisce quota e
    // segno. In tutti e due i casi, se la cifra e' un'altra, lo dice.
    if (!giaSullaCarta && !giaColCredito && inContanti(ordine) && (rimborsabile.perche !== 'ok' || importoRimborso > residuoCent)) {
      giaColCredito = (await ilCreditoDelResoADiario(ret.id)) === true;
    }
    const giaUscito = !!giaSullaCarta || giaColCredito;
    if (!giaUscito && rimborsabile.perche !== 'ok') {
      return ApiErrors.conflict(motivoNienteDaRestituire(rimborsabile.perche));
    }
    if (!giaUscito && importoRimborso > residuoCent) {
      return ApiErrors.invalidRequest(
        `Il rimborso non può superare quello che resta dell ordine: al massimo ${formatPriceFromCents(residuoCent)}.`,
      );
    }
    /**
     * 31/10/2026 — IL RECESSO SI RIMBORSA PER INTERO.
     * Il collaudo ha chiuso un recesso da 30 € con 1 centesimo: merce tornata, cliente
     * senza soldi, bonifico al negozio libero. Sotto l'intero si passa solo scrivendo
     * il motivo (merce rovinata o usata oltre la prova), che arriva al cliente.
     * Vale anche per l'amministratore.
     */
    if (!giaUscito && eUnRecesso(ret)) {
      let righe: RigaDellOrdine[] | null = null;
      if (ret.order_item_id) {
        const { data: lette, error: errRighe } = await admin
          .from('order_items')
          .select('id, unit_price, quantity')
          .eq('order_id', ret.order_id);
        if (errRighe || !lette) {
          return ApiErrors.unavailable("Non riesco a leggere i prodotti dell'ordine: riprova tra poco.");
        }
        righe = lette as RigaDellOrdine[];
      }
      const nonBasta = percheIlRimborsoDelRecessoNonBasta({
        reso: ret,
        importoCents: importoRimborso,
        interoCents: interoDelRecesso(residuoCent, rigaResaCents(righe, ret.order_item_id ?? null, Math.round(Number((ordine as { discount_amount?: number | string | null } | null)?.discount_amount ?? 0) * 100))),
        motivo: body.note,
      });
      if (nonBasta) return ApiErrors.conflict(nonBasta);
    }
    if (!!ordine.stripe_payment_intent && !isStripeConfigured()) {
      return ApiErrors.unavailable('Stripe non configurato: impossibile emettere il rimborso ora.');
    }
  }

  // Il turno si prende con la scrittura: due schede aperte sullo stesso reso
  // non possono farlo avanzare due volte.
  const statoPrecedente = ret.status;
  const { data: preso, error: errPresa } = ripresa
    ? { data: [{ id: ret.id }], error: null }
    : await admin
        .from('returns')
        .update({
          status: body.stato,
          // 20/11/2026 (R04-008) — La nota del negozio la scrive solo il negozio (o chi amministra), e solo
          // quando ne porta una: il ritiro del cliente, o una tappa senza nota, la lasciava vuota.
          ...(comando.autorizzato && body.note !== undefined ? { decision_notes: body.note } : {}),
          ...(body.stato === 'REFUNDED' ? { refund_amount_cents: importoRimborso } : {}),
        })
        .eq('id', params.id)
        .eq('status', statoPrecedente)
        .select('id');

  if (errPresa) return ApiErrors.internal('Aggiornamento del reso fallito');
  if (!preso || preso.length === 0) {
    return ApiErrors.conflict("Il reso è già stato aggiornato da un'altra sessione");
  }

  let refundId: string | null = null;
  /** R71 — quanto del rimborso va pagato col bonifico, a mano. */
  let bonificoCents = 0;
  if (body.stato === 'REFUNDED' && giaSullOrdine && manca === 'niente') {
    // Il rimborso e' gia' partito e finito (vedi sopra): si registra, non si rifa'.
    refundId = giaSullOrdine.segno;
    bonificoCents = giaSullOrdine.centesimi;
  } else if (body.stato === 'REFUNDED') {
    // R71 — Sui contanti il rimborso va col bonifico, sempre (refundOrder). Se e'
    // gia' sull'ordine (vedi sopra) refundOrder non lo rifa': finisce quello che manca.
    try {
      const res = await refundOrder({
        orderId: ret.order_id,
        amountCents: importoRimborso,
        reason: body.note ?? 'requested_by_customer',
        metadata: { return_id: ret.id },
        idempotencyKey: `return_${ret.id}`,
        notifyBuyer: true,
        resoChiestoIl: (ret as { created_at?: string | null }).created_at ?? null,
      });
      refundId = res.refundId;
      bonificoCents = res.bonificoCents ?? 0;
    } catch (err) {
      logger.error('[returns/avanza] rimborso fallito', err);
      // I soldi non sono usciti: il reso torna dov'era, così resta lavorabile
      // invece di restare fermo su «rimborsato» senza rimborso.
      // 5/11/2026 — Se anche il ritorno indietro cade, il reso resta «rimborsato»
      // senza soldi: si avvisa chi amministra e non si dice «riprova».
      const { error: errRitorno } = ripresa
        ? { error: null }
        : await admin
            .from('returns')
            .update({ status: statoPrecedente })
            .eq('id', params.id)
            .eq('status', 'REFUNDED');
      if (errRitorno) {
        logger.error('[returns/avanza] reso non rimesso com era dopo un rimborso non partito', {
          returnId: params.id, message: errRitorno.message,
        });
        try {
          await notifyAdmins(
            '⚠️ Reso bloccato: rimborso non partito',
            `Il rimborso del reso ${params.id.slice(0, 6).toUpperCase()} non è partito e il reso è rimasto «rimborsato»: ` +
              `nessun soldo è uscito. Riportalo a ${statoPrecedente} dal pannello prima di rimborsarlo.`,
            '/admin/orders',
            { unaVoltaPer: `reso-bloccato:${params.id}` },
          );
        } catch (e) {
          logger.error('[returns/avanza] avviso del reso bloccato non inviato', { returnId: params.id, e });
        }
        return ApiErrors.internal(
          "Il rimborso non è partito e il reso non si è potuto rimettere com'era: abbiamo avvisato l'amministrazione. Non riprovare per ora.",
        );
      }
      // 17/10/2026 — Come `decide`: il negozio legge i due casi che deve
      // conoscere, e per tutto il resto una frase sola. Mai il testo grezzo
      // dell'errore (R138: niente messaggi interni).
      if (err instanceof AccreditoGiaUscitoConAltroImporto) return ApiErrors.conflict(err.message);
      if (err instanceof RimborsoInAttesaDellaDivisione) return ApiErrors.conflict(err.message);
      // Il bonifico era gia' registrato sull'ordine: quello resta, manca un pezzo.
      if (manca === 'avviso' || manca === 'credito') return ApiErrors.badGateway(bonificoDaFinire(manca));
      return ApiErrors.badGateway("Il rimborso non è partito: riprova o scrivi all'assistenza.");
    }
  }
  if (body.stato === 'REFUNDED') {
    const { error: updErr } = await admin
      .from('returns')
      .update({ refund_id: refundId, refunded_at: new Date().toISOString() })
      .eq('id', params.id);
    /**
     * Riesame del 16/10 — UNA SCRITTURA CADUTA NON E' UN «OK».
     *
     * I soldi sono gia' partiti (o il bonifico e' gia' registrato sull'ordine).
     * Il negozio leggeva «rimborsato» come se fosse tutto a posto. Qui si ferma,
     * e `decide` fa lo stesso (terzo giro del riesame): chi amministra riceve un
     * avviso con reso, ordine e cifra, e chi ha premuto legge che la
     * registrazione non e' riuscita.
     */
    if (updErr) {
      const avviso = avvisoDelRimborsoNonRegistrato({
        resoId: params.id, ordineId: ret.order_id, refundId, bonificoCents, resoGiaRimborsato: true,
      });
      try {
        await notifyAdmins(avviso.titolo, avviso.testo, avviso.link);
      } catch (e) {
        logger.error('[returns/avanza] avviso del rimborso non registrato non inviato', { returnId: params.id, e });
      }
      return ApiErrors.internal(RIMBORSO_PARTITO_MA_NON_REGISTRATO);
    }
  }

  const TITOLO: Record<string, string> = {
    SHIPPED_BACK: '📦 Reso: merce in viaggio',
    RECEIVED: '📥 Reso: merce ricevuta dal negozio',
    CANCELED: '✕ Reso chiuso senza rimborso',
  };
  await scriviCampanella(admin, {
    // #33 — la categoria decide se la persona vuole ancora ricevere questo
    // tipo di avviso: senza, gli interruttori non spegnevano niente.
    category: 'order',
    user_id: ritiro ? (ritiro.sellerId ?? ret.seller_id) : ret.buyer_id,
    // 17/10 (semplificazione) — Sui contanti il bonifico a questo punto e' solo
    // da fare: il titolo non dice «rimborsato», come non lo dice la pagina dell'ordine.
    // Sul misto dice anche il credito gia' tornato (titoloDelResoRimborsato).
    title:
      body.stato === 'REFUNDED'
        ? titoloDelResoRimborsato({ importoCents: importoRimborso, bonificoCents })
        : ritiro
          ? '↩ Il cliente ha ritirato la richiesta di reso'
          : TITOLO[body.stato],
    body: body.note ?? null,
    link: ritiro ? `/seller/orders/${ret.order_id}` : `/orders/${ret.order_id}`,
  }, { dove: 'returns-avanza', ordine: ret.order_id, reso: ret.id });
  /**
   * 28/11/2026 (onda 3, R14-015) — IL RESO CHIUSO SENZA RIMBORSO DAL NEGOZIO ARRIVA AL CLIENTE PER EMAIL.
   * Prima solo la campanella, mentre il rifiuto da `decide` manda l'email col motivo. Con la merce già
   * tornata è lo stesso rifiuto, per un'altra porta: il cliente lo legge, col motivo (obbligatorio da
   * RECEIVED, qui sopra). Il ritiro del cliente non manda niente a lui. Best-effort, una per reso.
   */
  if (body.stato === 'CANCELED' && !ritiro && ret.buyer_id) {
    try {
      const { data: cliente } = await admin.auth.admin.getUserById(ret.buyer_id);
      const email = cliente?.user?.email;
      if (email) {
        const t = resoChiusoSenzaRimborsoAlClienteTemplate({ orderId: ret.order_id, merceTornata: statoPrecedente === 'RECEIVED', nota: body.note ?? null });
        const res = await sendEmail({
          to: email, subject: t.subject, html: t.html, text: t.text, tipo: 'transazionale',
          idempotencyKey: `reso-chiuso:${ret.id}`, rimandaA: ret.buyer_id,
        });
        if (!res.ok) logger.warn('[returns/avanza] email del reso chiuso senza rimborso non partita', { returnId: ret.id });
      }
    } catch (e) {
      logger.warn('[returns/avanza] email del reso chiuso senza rimborso non partita', { returnId: ret.id, e });
    }
  }
  if (body.stato === 'REFUNDED' && cifraChiesta !== null && comando.autorizzato && comando.sellerOrdine) {
    await scriviCampanella(admin, {
      category: 'order',
      user_id: comando.sellerOrdine,
      title: `Reso chiuso con ${formatPriceFromCents(importoRimborso)}: la cifra già uscita sulla carta`,
      body: `Avevi indicato ${formatPriceFromCents(cifraChiesta)}, ma il rimborso con la carta di questo reso era già uscito per ` +
        `${formatPriceFromCents(importoRimborso)}: il reso si chiude con quella cifra, e il rimborso non si rifà.`,
      link: `/seller/orders/${ret.order_id}`,
    }, { dove: 'returns-avanza', ordine: ret.order_id, reso: ret.id });
  }

  return NextResponse.json({ ok: true, status: body.stato, refundId }, { status: 200 });
}

// Stesso freno della decisione sul reso: tocca i soldi.
// 30/8/2026 (R017) — L'ADATTATORE A MANO NON C'E' PIU'.
//
// Qui c'era la riga che tutte le rotte dinamiche si riscrivevano: prendeva il
// secondo argomento di Next, ne aspettava la promessa e la riportava dentro
// l'involucro. Copiata tredici volte, e in ognuna bastava dimenticare l'`await`
// per far arrivare `undefined` alla query. Adesso i pezzi dell'indirizzo li
// risolve l'involucro, una volta sola, e arrivano gia' pronti nel contesto.
export const POST = withAuthRateLimit(
  { name: 'returns-avanza', max: 30, windowMs: 10 * 60_000 },
  ({ req, user, params }) => handler(req, user, { id: String(params.id) }),
);
