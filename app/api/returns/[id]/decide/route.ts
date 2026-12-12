import { NextResponse, type NextRequest } from 'next/server';
import { formatPriceFromCents } from '@/lib/format';
import { z } from 'zod';
import { getServerSupabase, getAdminSupabase } from '@/lib/supabase/server';
import { isStripeConfigured } from '@/lib/stripe/client';
import { AccreditoGiaUscitoConAltroImporto, RimborsoInAttesaDellaDivisione, refundOrder } from '@/lib/stripe/payout';
import { logger } from '@/lib/logger';
import { withAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors } from '@/lib/api/responses';
import { jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { COLONNE_124, conRipiegoSchema, senzaColonne } from '@/lib/db/migrazione-124';
import { chiComandaIlReso } from '../../chi-comanda-il-reso';
import {
  eUnRecesso,
  interoDelRecesso,
  ultimoGiornoPerRispedire,
  motivoNienteDaRestituire,
  percheIlRimborsoDelRecessoNonBasta,
  quantoSiPuoRestituire,
  rigaResaCents,
  type OrdineDaRimborsare,
  type RigaDellOrdine,
} from '@/lib/rimborsi/regole-del-rimborso';
import { avvisoDelRimborsoNonRegistrato, RIMBORSO_PARTITO_MA_NON_REGISTRATO } from '@/lib/rimborsi/bonifici-da-fare';
import { notifyAdmins } from '@/lib/stripe/webhook/comune';
import { sendEmail } from '@/lib/email/client';
import { resoRifiutatoAlClienteTemplate } from '@/lib/rimborsi/email-dei-resi';
import { resoApprovatoAlClienteTemplate } from '@/lib/rimborsi/email-del-reso-approvato';
import { scriviCampanella } from '@/lib/ordini/campanella';

export const runtime = 'nodejs';

const Body = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  notes: z.string().max(1000).optional(),
  refundAmountCents: z.number().int().positive().optional(),
});

/**
 * Seller decide sul reso (APPROVED o REJECTED). Se APPROVED ed e' stato
 * fornito refundAmountCents, emette subito un rimborso parziale Stripe;
 * altrimenti il rimborso e' lasciato a quando il pacco torna indietro
 * (transizione RECEIVED -> REFUNDED via altro endpoint).
 */
async function handler(req: NextRequest, user: { id: string }, params: { id: string }): Promise<NextResponse> {
  let body;
  try {
    body = Body.parse(await jsonRichiesta(req, TETTO_JSON));
  } catch (e) {
    return ApiErrors.invalidRequest('Dati non validi', e instanceof Error ? e.message : undefined);
  }

  const supa = await getServerSupabase();
  const { data: ret, error } = await supa
    .from('returns')
    .select('id, status, seller_id, buyer_id, order_id, reason, refund_amount_cents, created_at, order_item_id')
    .eq('id', params.id)
    .single();

  // 20/11/2026 (R04-009) — Un database che non risponde non è un reso che non c'è: «riprova», non 404.
  // «Non c'è» davvero: PGRST116 («nessuna riga») e 22P02 (un id che non è un UUID: nessun reso può averlo).
  const codiceReso = (error as { code?: string } | null)?.code;
  if (error && codiceReso !== 'PGRST116' && codiceReso !== '22P02') {
    logger.error('[returns/decide] reso non letto', { returnId: params.id, code: codiceReso });
    return ApiErrors.unavailable('Non riusciamo a leggere il reso adesso: riprova fra poco.');
  }
  if (!ret) return ApiErrors.notFound('Reso non trovato');

  /**
   * 3/9/2026 — IL NEGOZIO LO DICE L'ORDINE, NON IL RESO.
   *
   * Stessa riga sbagliata di `avanza`, e per lo stesso motivo: `ret.seller_id`
   * e' un campo della riga del reso, e la riga la scriveva il cliente. Chi
   * decide su un reso e' il venditore dell'ORDINE (oppure un amministratore),
   * e lo si legge dal server. La regola sta in un posto solo per tutte e due
   * le rotte: quando si corregge, si corregge ovunque.
   */
  const comando = await chiComandaIlReso(ret.order_id, user.id);
  if (!comando.autorizzato) {
    if (comando.motivo === 'guasto') return ApiErrors.unavailable('Non riusciamo a leggere il reso adesso: riprova fra poco.');
    return comando.motivo === 'ordine-mancante'
      ? ApiErrors.notFound('Ordine del reso non trovato')
      : ApiErrors.forbidden();
  }

  if (ret.status !== 'REQUESTED') {
    return ApiErrors.conflict('Questo reso è già stato deciso.');
  }

  const admin = getAdminSupabase();

  // 🟠-22: il recesso (CHANGED_MIND) entro 14 giorni è INCONDIZIONATO (Cod. Cons.
  // art. 52-59): il venditore non può rifiutarlo. Può solo approvarlo ed elaborare
  // il rimborso (eventualmente alla restituzione del bene). Gli altri motivi
  // (danneggiato, sbagliato, ecc.) restano valutabili.
  if (ret.reason === 'CHANGED_MIND' && body.decision === 'REJECTED') {
    return ApiErrors.invalidRequest(
      'Il recesso entro 14 giorni è incondizionato e non può essere rifiutato (Cod. Cons. art. 52-59): approva ed elabora il rimborso.',
    );
  }

  /**
   * 27/8/2026 (R138) — IL TETTO SULL'IMPORTO ARRIVAVA TROPPO TARDI, E IN FORMA
   * DI GUASTO.
   *
   * Lo schema del corpo accettava qualunque importo positivo, e la
   * rivendicazione scriveva su `returns.refund_amount_cents` l'importo CHIESTO,
   * non quello uscito. Il tetto vero stava a valle, dentro `refundOrder`, che
   * su un residuo a zero solleva un errore tecnico: quell'errore usciva come
   * 502 con il messaggio interno in chiaro. Al venditore arrivava «Rimborso
   * fallito: refundOrder: importo rimborso non valido» invece di «l'ordine e'
   * gia' stato rimborsato per intero», e nel pannello restava un numero che non
   * corrisponde a nessun movimento.
   *
   * Il controllo sta adesso PRIMA della rivendicazione: cosi' un importo
   * impossibile non lascia nessuna traccia sul reso, e l'importo scritto e'
   * quello che esce davvero (`refundOrder` non deve piu' tagliarlo).
   */
  const chiedeRimborso = body.decision === 'APPROVED' && !!body.refundAmountCents;
  // R84 — Il tetto lo decide la stessa regola che usa chi muove i soldi: sui
  // contanti conta solo quello che e' stato incassato davvero.
  const COLONNE_ORDINE =
    'stripe_payment_intent, payment_method, gross_total_cents, total_price, refunded_amount_cents, wallet_applied_cents, cash_confirmed_at, payment_status, delivery_status, discount_amount';
  let ordine: OrdineDaRimborsare | null = null;

  if (chiedeRimborso) {
    const { data, error: errOrdine } = await conRipiegoSchema(
      'orders.select (decisione sul reso)',
      () => admin.from('orders').select(COLONNE_ORDINE).eq('id', ret.order_id).single(),
      () => admin.from('orders').select(senzaColonne(COLONNE_ORDINE, COLONNE_124)).eq('id', ret.order_id).single(),
    );
    ordine = (data ?? null) as OrdineDaRimborsare | null;
    // R04-009 — Lettura caduta: «riprova», non «ordine non trovato».
    if (!ordine && errOrdine && (errOrdine as { code?: string }).code !== 'PGRST116') {
      return ApiErrors.unavailable("Non riesco a controllare l'ordine del reso: riprova tra poco.");
    }
    if (!ordine) return ApiErrors.notFound('Ordine del reso non trovato');

    const rimborsabile = quantoSiPuoRestituire(ordine);
    if (rimborsabile.perche !== 'ok') {
      return ApiErrors.conflict(motivoNienteDaRestituire(rimborsabile.perche));
    }
    const residuoCent = rimborsabile.massimoCents;
    if (body.refundAmountCents! > residuoCent) {
      return ApiErrors.invalidRequest(
        `Il rimborso non può superare quello che resta dell ordine: al massimo ${formatPriceFromCents(residuoCent)}.`,
      );
    }
    /**
     * 31/10/2026 — IL RECESSO SI RIMBORSA PER INTERO ANCHE DA QUI.
     * `avanza` rifiutava 1 centesimo su un recesso da 30 €, ma «Approva reso» con
     * l'importo accanto lo emetteva subito e scriveva REFUNDED: la stessa chiusura,
     * per l'altra porta. La regola e' la stessa di `avanza` (lib/rimborsi): sotto
     * l'intero solo con il motivo nella nota, che arriva al cliente.
     */
    if (eUnRecesso(ret)) {
      const orderItemId = (ret as { order_item_id?: string | null }).order_item_id ?? null;
      let righe: RigaDellOrdine[] | null = null;
      if (orderItemId) {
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
        importoCents: body.refundAmountCents!,
        interoCents: interoDelRecesso(residuoCent, rigaResaCents(righe, orderItemId, Math.round(Number((ordine as { discount_amount?: number | string | null } | null)?.discount_amount ?? 0) * 100))),
        motivo: body.notes,
      });
      if (nonBasta) return ApiErrors.conflict(nonBasta);
    }
  }

  let refundId: string | null = null;
  let refundedAt: string | null = null;
  let newStatus: string = body.decision;
  /** R71 — quanto del rimborso va pagato col bonifico, a mano. */
  let bonificoCents = 0;

  /**
   * 21/8/2026 — PRIMA SI PRENDE IL TURNO, POI ESCONO I SOLDI.
   *
   * Qui il rimborso partiva PRIMA della guardia di stato, e il commento diceva
   * che tanto era «protetto dalla chiave di idempotenza di Stripe». Vero per il
   * denaro: Stripe rimborsa una volta sola. Falso per i conti nostri:
   * `accumula_rimborso` e' un incremento senza chiave, quindi due decisioni
   * partite insieme sullo stesso reso incrementavano DUE VOLTE
   * `refunded_amount_cents`. L'ordine risultava rimborsato per il doppio di
   * quello che era davvero uscito, il residuo che spettava al cliente diventava
   * irrimborsabile e il rendiconto del negozio sottraeva due volte la stessa
   * cifra.
   *
   * Adesso la rivendicazione dello stato viene prima: passa una decisione sola.
   * Se poi il rimborso fallisce, lo stato torna indietro (piu' sotto), cosi' il
   * reso resta decidibile invece di restare bloccato a meta'.
   */
  const statoRivendicato = body.decision === 'APPROVED' ? 'APPROVED' : body.decision;
  // Onda 3, R14-016 — l'ora della decisione serve anche all'email: da lì corrono i giorni per rispedire.
  const decisoIl = new Date().toISOString();
  const { data: rivendicato, error: errRivendica } = await admin
    .from('returns')
    .update({
      status: statoRivendicato,
      decided_at: decisoIl,
      decided_by: user.id,
      decision_notes: body.notes ?? null,
      refund_amount_cents: body.refundAmountCents ?? null,
    })
    .eq('id', params.id)
    .eq('status', 'REQUESTED')
    .select('id');

  if (errRivendica) return ApiErrors.internal('Update fallito');
  if (!rivendicato || rivendicato.length === 0) {
    return ApiErrors.conflict("Reso già deciso da un'altra sessione");
  }

  /**
   * Rimette il reso in attesa: si usa solo quando i soldi non sono usciti.
   * 5/11/2026 — Il ritorno indietro puo' cadere (lo stesso database che ha fatto
   * fallire il rimborso): allora il reso resta «deciso» senza soldi usciti, e un
   * «riprova» porterebbe solo a «gia' deciso». Si avvisa chi amministra e si
   * risponde senza promettere che riprovare basti. Torna false se e' caduto.
   */
  const rimettiInAttesa = async (): Promise<boolean> => {
    const { error: errRitorno } = await admin
      .from('returns')
      .update({ status: 'REQUESTED', decided_at: null, decided_by: null, refund_amount_cents: null })
      .eq('id', params.id)
      .eq('status', statoRivendicato);
    if (!errRitorno) return true;
    logger.error('[returns] reso non rimesso in attesa dopo un rimborso non partito', {
      returnId: params.id, message: errRitorno.message,
    });
    try {
      await notifyAdmins(
        'Reso bloccato: rimborso non partito',
        `Il rimborso del reso ${params.id.slice(0, 6).toUpperCase()} non è partito e il reso non è tornato in attesa: ` +
          'risulta deciso ma nessun soldo è uscito. Rimettilo in attesa dal pannello prima di rimborsarlo.',
        '/admin/orders',
        { unaVoltaPer: `reso-bloccato:${params.id}` },
      );
    } catch (e) {
      logger.error('[returns] avviso del reso bloccato non inviato', { returnId: params.id, e });
    }
    return false;
  };
  const RESO_BLOCCATO =
    "Il rimborso non è partito e il reso non si è potuto rimettere in attesa: abbiamo avvisato l'amministrazione. Non riprovare per ora.";

  if (chiedeRimborso) {
    const isCard = !!ordine?.stripe_payment_intent;
    const isCod = !isCard && ordine?.payment_method === 'cod';

    // Carta ma Stripe non configurato → NON marcare come rimborsato in silenzio.
    if (isCard && !isStripeConfigured()) {
      if (!(await rimettiInAttesa())) return ApiErrors.internal(RESO_BLOCCATO);
      return ApiErrors.unavailable('Stripe non configurato: impossibile emettere il rimborso ora.');
    }

    if (isCard || isCod) {
      // refundOrder gestisce il refund reale Stripe (carta + claw-back) e il
      // rimborso dei contanti (R71: col bonifico, sempre; il credito MyCity solo
      // per la parte pagata col credito). Idempotente via idempotencyKey return_<id>.
      try {
        const res = await refundOrder({
          orderId: ret.order_id,
          amountCents: body.refundAmountCents!,
          reason: body.notes ?? 'requested_by_customer',
          metadata: { return_id: ret.id },
          idempotencyKey: `return_${ret.id}`,
          notifyBuyer: true,
          resoChiestoIl: (ret as { created_at?: string | null }).created_at ?? null,
          /**
           * 28/11/2026 (onda 3, R14-017) — QUI LA MERCE CE L'HA ANCORA IL CLIENTE.
           *
           * `refundOrder` legge la chiave `return_…` come «la merce è tornata in negozio», e su un ordine
           * consegnato rimborsato per intero la rimetteva in vendita. Ma questo rimborso parte
           * all'approvazione, prima che il cliente rispedisca: il negozio vendeva un pezzo che non aveva,
           * e lo scopriva un cliente che aveva già pagato. La merce che torna dopo la rimette il negozio
           * a mano (il reso si chiude qui, rimborsato); la regola «nel dubbio non si somma» è quella di
           * lib/ordini/rimessa-a-scaffale.ts. Il rimborso dai passi normali (`avanza`, dopo «merce
           * ricevuta») la rimette come prima.
           */
          merceNonTorna: true,
        });
        refundId = res.refundId;
        refundedAt = new Date().toISOString();
        newStatus = 'REFUNDED';
        bonificoCents = res.bonificoCents ?? 0;
      } catch (err) {
        logger.error('[returns] refund failed', err);
        // I soldi non sono usciti: il reso torna decidibile invece di restare
        // fermo su «approvato» senza rimborso.
        if (!(await rimettiInAttesa())) return ApiErrors.internal(RESO_BLOCCATO);
        // Collaudo del 15/10, secondo giro (R82) — tranne una cosa, che il
        // negozio deve leggere com'e': un tentativo precedente ha GIA' dato al
        // cliente del credito, con una cifra diversa da questa. «Riprova» era
        // falso: riprovando con la cifra nuova si fermava di nuovo, e il
        // negozio non sapeva quale cifra rimettere. Gli altri errori restano
        // nascosti dietro la frase generica (R138: niente messaggi interni).
        if (err instanceof AccreditoGiaUscitoConAltroImporto) return ApiErrors.conflict(err.message);
        // 16/10 (terzo riesame) — e un rimborso che aspetta la divisione di un rimborso dal cruscotto
        // sullo stesso carrello: «riprova» da solo non cambia niente finché la divisione non è fatta.
        if (err instanceof RimborsoInAttesaDellaDivisione) return ApiErrors.conflict(err.message);
        return ApiErrors.badGateway("Il rimborso non è partito: riprova o scrivi all'assistenza.");
      }
    }
  }

  // Il turno era gia' stato preso sopra: qui si scrive solo l'esito del
  // rimborso. Se lo stato non e' cambiato (rifiuto, o approvazione senza
  // rimborso immediato) questa scrittura non tocca niente di nuovo.
  if (newStatus !== statoRivendicato || refundId) {
    const { data: scritte, error: errScrittura } = await admin
      .from('returns')
      .update({ status: newStatus, refund_id: refundId, refunded_at: refundedAt })
      .eq('id', params.id)
      .eq('status', statoRivendicato)
      .select('id');
    // 5/11/2026 — Zero righe toccate non e' una scrittura riuscita: un'altra
    // scheda (o il cliente che ritira il reso) ha cambiato lo stato mentre il
    // rimborso usciva. Senza questo la rotta diceva «rimborsato» su un reso
    // che il rimborso non l'ha scritto.
    const updErr = errScrittura ?? (!scritte || scritte.length === 0 ? { message: 'nessuna riga del reso aggiornata' } : null);
    /**
     * Riesame del 16/10, terzo giro — QUI I SOLDI SONO GIA' PARTITI.
     *
     * Si arriva a questa scrittura solo dopo `refundOrder`: sull'ordine il
     * rimborso e' gia' registrato (sui contanti, col segno del bonifico). Se
     * cadeva, la rotta diceva solo «Update fallito» e al negozio restava una sola
     * strada: chiudere il reso «senza rimborso». Adesso chi amministra riceve
     * l'avviso con reso, ordine e cifra del bonifico, e il negozio legge che non
     * deve ripetere il rimborso.
     */
    if (updErr) {
      const avviso = avvisoDelRimborsoNonRegistrato({
        resoId: params.id, ordineId: ret.order_id, refundId, bonificoCents,
      });
      try {
        await notifyAdmins(avviso.titolo, avviso.testo, avviso.link);
      } catch (e) {
        logger.error('[returns] avviso del rimborso non registrato non inviato', { returnId: params.id, e });
      }
      return ApiErrors.internal(RIMBORSO_PARTITO_MA_NON_REGISTRATO);
    }
  }

  // Notifica buyer
  await scriviCampanella(admin, {
    user_id: ret.buyer_id,
    title: body.decision === 'APPROVED' ? 'Reso approvato' : 'Reso rifiutato',
    body: body.notes ?? null,
    link: `/orders/${ret.order_id}`,
  }, { dove: 'returns-decide', ordine: ret.order_id, reso: ret.id });

  // 5/11/2026 — Al cliente a cui il reso viene rifiutato arriva anche un'email,
  // col motivo del negozio o, se manca, con chi scrivere. Best-effort.
  if (body.decision === 'REJECTED' && ret.buyer_id) {
    try {
      const { data: cliente } = await admin.auth.admin.getUserById(ret.buyer_id);
      const email = cliente?.user?.email;
      if (email) {
        const t = resoRifiutatoAlClienteTemplate({ orderId: ret.order_id, nota: body.notes ?? null });
        // R04 — Con la chiave e `rimandaA`, come il reso approvato qui sotto: se Resend ha un intoppo
        // l'email torna in coda (lib/email/client.ts) invece di restare solo nel log.
        const res = await sendEmail({
          to: email, subject: t.subject, html: t.html, text: t.text, tipo: 'transazionale',
          idempotencyKey: `reso-rifiutato:${ret.id}`, rimandaA: ret.buyer_id,
        });
        if (!res.ok) logger.warn('[returns] email del reso rifiutato non partita', { returnId: ret.id });
      }
    } catch (e) {
      logger.warn('[returns] email del reso rifiutato non partita', { returnId: ret.id, e });
    }
  }

  /**
   * 28/11/2026 (onda 3, R14-016) — AL CLIENTE A CUI IL RESO VIENE APPROVATO ARRIVA ANCHE UN'EMAIL.
   *
   * Prima solo la campanella. Ma sul recesso è l'approvazione a far partire i 14 giorni per
   * rispedire: passati quelli il negozio può chiudere il reso senza rimborso
   * (`percheIlRecessoNonSiChiude`), e chi non riapriva il sito non sapeva di dover spedire. L'email
   * dice dove riportare la merce e, sul recesso, l'ultimo giorno (lo stesso conto della chiusura).
   * Solo quando il reso resta da rispedire: con il rimborso subito (REFUNDED) l'email è quella del
   * rimborso, mandata da `refundOrder`. Best-effort, con una chiave per reso contro i doppioni.
   */
  if (body.decision === 'APPROVED' && newStatus === 'APPROVED' && ret.buyer_id) {
    try {
      const [{ data: cliente }, { data: negozio }] = await Promise.all([
        admin.auth.admin.getUserById(ret.buyer_id),
        comando.sellerOrdine
          ? admin.from('profiles').select('store_name, store_address').eq('id', comando.sellerOrdine).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      const email = cliente?.user?.email;
      if (email) {
        const n = negozio as { store_name?: string | null; store_address?: string | null } | null;
        const t = resoApprovatoAlClienteTemplate({
          orderId: ret.order_id,
          negozio: n?.store_name ?? null,
          indirizzo: n?.store_address ?? null,
          ultimoGiorno: ultimoGiornoPerRispedire({ reason: ret.reason, status: 'APPROVED', created_at: ret.created_at, decided_at: decisoIl }),
          nota: body.notes ?? null,
        });
        const res = await sendEmail({
          to: email, subject: t.subject, html: t.html, text: t.text, tipo: 'transazionale',
          idempotencyKey: `reso-approvato:${ret.id}`, rimandaA: ret.buyer_id,
        });
        if (!res.ok) logger.warn('[returns] email del reso approvato non partita', { returnId: ret.id });
      }
    } catch (e) {
      logger.warn('[returns] email del reso approvato non partita', { returnId: ret.id, e });
    }
  }

  // Email di rimborso: già inviata da refundOrder (notifyBuyer: true).

  return NextResponse.json({ ok: true, status: newStatus, refundId }, { status: 200 });
}

// Rate limit: 30 decisioni / 10 min per seller (anti-abuse refund Stripe)
// 30/8/2026 (R017) — L'ADATTATORE A MANO NON C'E' PIU'.
//
// Qui c'era la riga che tutte le rotte dinamiche si riscrivevano: prendeva il
// secondo argomento di Next, ne aspettava la promessa e la riportava dentro
// l'involucro. Copiata tredici volte, e in ognuna bastava dimenticare l'`await`
// per far arrivare `undefined` alla query. Adesso i pezzi dell'indirizzo li
// risolve l'involucro, una volta sola, e arrivano gia' pronti nel contesto.
export const POST = withAuthRateLimit(
  { name: 'returns-decide', max: 30, windowMs: 10 * 60_000 },
  ({ req, user, params }) => handler(req, user, { id: String(params.id) }),
);
