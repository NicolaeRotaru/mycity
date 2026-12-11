import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getServerSupabase, getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { sendEmail } from '@/lib/email/client';
import { notifyAdmins } from '@/lib/stripe/webhook/comune';
import { resoRichiestoAlNegozioTemplate } from '@/lib/rimborsi/email-dei-resi';
import { withAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors } from '@/lib/api/responses';
import { CorpoTroppoGrande, jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { fotoDiCasa } from '@/lib/storage/foto-di-casa';
import {
  MOTIVO_RIPENSAMENTO,
  prodottiAllAcquisto,
  esclusioniDaApplicare,
  notaDegliEsclusi,
  rifiutoDelRecesso,
  type CategoriaDelRecesso,
  type ProdottoPerIlRecesso,
  type RigaConLAcquisto,
} from '@/lib/ordini/recesso';
import { scriviCampanella } from '@/lib/ordini/campanella';
import { recessoAperto } from '@/lib/ordini/termine-del-recesso';
import { segnaIDeperibili } from '@/lib/ordini/recesso-per-categoria';
import { FRASE_RESO_APERTO, percheNonSiChiedeUnAltroReso, type ResoGiaChiesto } from '@/lib/ordini/un-altro-reso';

export const runtime = 'nodejs';

const REASON = z.enum(['DAMAGED', 'WRONG_ITEM', 'NOT_AS_DESCRIBED', 'CHANGED_MIND', 'LATE', 'OTHER']);

const Body = z.object({
  orderId: z.string().uuid(),
  orderItemId: z.string().uuid().optional(),
  reason: REASON,
  notes: z.string().max(2000).optional(),
  // 27/8/2026 (R021) — Era `z.string().url()`, che con zod 3 accetta anche
  // `javascript:` e `data:`. Quel valore finisce dentro un `<a href>` nella
  // scheda che il negoziante apre per decidere il reso: un indirizzo scelto
  // dall'utente dentro un collegamento, senza nessuna verifica. Le foto di un
  // reso stanno nel nostro archivio, e solo li'.
  photoUrls: z
    .array(z.string().refine(fotoDiCasa, 'Le foto del reso devono stare nell archivio di MyCity'))
    .max(8)
    .optional(),
});

// 28/11/2026 (R09-015, onda 2) — La regola dei prodotti esclusi dal recesso per categoria e per
// conservazione in frigorifero vive una volta sola in lib/ordini/recesso-per-categoria.ts: la leggono
// anche la scheda prodotto e il carrello PRIMA dell'acquisto. Qui c'era una copia, ed era già diversa
// (aveva il frigorifero, le altre no): il negozio rifiutava un reso che la scheda non annunciava.

type ClientDelCliente = Awaited<ReturnType<typeof getServerSupabase>>;
type EsitoDelRipensamento = { rifiuto: string | null; nota: string | null } | { errore: NextResponse };

/**
 * «Cambio idea» su quest'ordine (o su questa sua riga) si puo' chiedere?
 * La stessa lettura per l'invio (POST) e per la pagina che decide se offrire il motivo (GET):
 * le righe col client del cliente, i prodotti e le categorie col servizio (un pane tolto dalla
 * vetrina dopo l'ordine resta pane). Se una lettura non riesce non si decide al buio.
 */
async function esitoDelRipensamento(
  supa: ClientDelCliente,
  orderId: string,
  orderItemId: string | undefined,
): Promise<EsitoDelRipensamento> {
  // `*` e non i nomi: `recesso_all_acquisto` (migrazione 999zb) può non esserci ancora.
  let domandaRighe = supa.from('order_items').select('*').eq('order_id', orderId);
  if (orderItemId) domandaRighe = domandaRighe.eq('id', orderItemId);
  const { data: righe, error: rErr } = await domandaRighe;
  if (rErr) {
    logger.error(rErr, { context: 'returns-recesso-righe' });
    return { errore: ApiErrors.internal('Non riesco a verificare i prodotti dell\'ordine: riprova fra poco.') };
  }
  const righeOrdine = (righe ?? []) as RigaConLAcquisto[];
  const ids = [
    ...new Set(righeOrdine.map((r) => r.product_id).filter((x): x is string => typeof x === 'string')),
  ];
  const conLaCopia = righeOrdine.some((r) => r.recesso_all_acquisto != null);
  if (ids.length === 0 && !conLaCopia) return { rifiuto: null, nota: null };
  let prodotti: unknown[] = [];
  if (ids.length > 0) {
    const { data, error: pErr } = await getAdminSupabase()
      .from('products')
      .select('*')
      .in('id', ids);
    if (pErr) {
      logger.error(pErr, { context: 'returns-recesso-prodotti' });
      return { errore: ApiErrors.internal('Non riesco a verificare se i prodotti sono esclusi dal recesso: riprova fra poco.') };
    }
    prodotti = data ?? [];
  }
  // R13-021 — Un prodotto per riga, com'era quando il cliente ha comprato (`order_items.recesso_all_acquisto`):
  // la spunta accesa dopo la vendita non toglie il recesso, e un ritocco della scheda non toglie al pane
  // venduto l'esclusione che aveva. Senza la copia (righe di prima della 999zb) vale il prodotto com'è;
  // senza copia e senza prodotto (tolto dal catalogo) la riga conta come recedibile.
  const elenco = prodottiAllAcquisto(righeOrdine, prodotti as Array<ProdottoPerIlRecesso & { id?: string }>);
  let categorie: CategoriaDelRecesso[] = [];
  if (elenco.some((p) => typeof p.category_id === 'string')) {
    // `*` e non i nomi: `richiede_dichiarazioni_alimentari` (migrazione 363) può non esserci ancora.
    const { data, error: cErr } = await getAdminSupabase().from('categories').select('*');
    if (cErr) {
      logger.error(cErr, { context: 'returns-recesso-categorie' });
      return { errore: ApiErrors.internal('Non riesco a verificare se i prodotti sono esclusi dal recesso: riprova fra poco.') };
    }
    categorie = (data ?? []) as CategoriaDelRecesso[];
  }
  // R13-002 — La spunta del negozio conta solo su un alimento (`esclusioniDaApplicare`): su un maglione
  // spuntato il reso nasce, e il rifiuto dice il motivo vero (fresco per il dato, o detto dal negozio).
  const dalDato = segnaIDeperibili(elenco.map((p) => ({ ...p, non_recedibile: false })), categorie);
  const perRiga = esclusioniDaApplicare(elenco, dalDato, categorie);
  return {
    rifiuto: rifiutoDelRecesso(MOTIVO_RIPENSAMENTO, perRiga),
    nota: notaDegliEsclusi(MOTIVO_RIPENSAMENTO, perRiga),
  };
}

const DomandaDellaPagina = z.object({ orderId: z.string().uuid(), orderItemId: z.string().uuid().optional() });

/**
 * 27/11/2026 — LA PAGINA DEL RESO CHIEDE QUI SE OFFRIRE «HO CAMBIATO IDEA».
 * La pagina lo chiedeva a /api/returns/ripensamento, che guardava solo la spunta del negozio:
 * su un pane non spuntato (Panificio) il motivo restava proposto e il rifiuto arrivava solo
 * all'invio, da qui. Ora risponde la stessa funzione che decide l'invio, anche per la sola
 * riga scelta (ordine misto: il pane si', il miele no). Solo lettura: GET resta aperto anche
 * al cliente sospeso, come il reso.
 */
export const GET = withAuthRateLimit({ name: 'returns-create-ripensamento', max: 60, windowMs: 60 * 60_000 }, async ({ user, req }): Promise<NextResponse> => {
  const url = new URL(req.url);
  const parsed = DomandaDellaPagina.safeParse({
    orderId: url.searchParams.get('orderId'),
    orderItemId: url.searchParams.get('orderItemId') || undefined,
  });
  if (!parsed.success) return ApiErrors.invalidRequest('Ordine non valido');
  const supa = await getServerSupabase();
  const { data: order, error: oErr } = await supa.from('orders').select('id, user_id').eq('id', parsed.data.orderId).maybeSingle();
  if (oErr) return ApiErrors.internal('Non riesco a leggere l\'ordine: riprova fra poco.');
  if (!order) return ApiErrors.notFound('Ordine non trovato');
  if (order.user_id !== user.id) return ApiErrors.forbidden();
  const esito = await esitoDelRipensamento(supa, parsed.data.orderId, parsed.data.orderItemId);
  if ('errore' in esito) return esito.errore;
  return NextResponse.json({ ok: true, rifiuto: esito.rifiuto });
});

/**
 * Apre una richiesta di reso. Vincoli:
 *  - L'ordine deve essere DELIVERED
 *  - L'utente deve esserne il buyer
 *  - Entro 14 giorni dalla consegna (recesso legale)
 *
 * Lo stato iniziale e' REQUESTED. Il seller ricevera' notifica e
 * potra' approvare/rifiutare via /api/returns/[id]/decide.
 */
// Rate limit: 10 reso / ora per utente (anti-spam reso fraudolento)
export const POST = withAuthRateLimit({ name: 'returns-create', max: 10, windowMs: 60 * 60_000 }, async ({ user, req }): Promise<NextResponse> => {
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
    if (e instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge('La richiesta è troppo grande: allega meno foto o scrivi una nota più corta.');
    return ApiErrors.invalidRequest('Dati non validi', e instanceof Error ? e.message : undefined);
  }

  const supa = await getServerSupabase();
  const { data: order, error: oErr } = await supa
    .from('orders')
    .select('id, user_id, seller_id, delivery_status, delivered_at, total_price, created_at, payment_status')
    .eq('id', body.orderId)
    .single();

  // R04 — Una lettura caduta non è un ordine che manca: PGRST116 («nessuna riga») è il solo «non c'è»,
  // il resto è un guasto passeggero (503, «riprova»), come in decide e avanza.
  if (oErr && (oErr as { code?: string }).code !== 'PGRST116') {
    logger.warn('[returns] ordine del reso non letto', { orderId: body.orderId, code: (oErr as { code?: string }).code });
    return ApiErrors.unavailable('Non riesco a leggere l\'ordine: riprova fra poco.');
  }
  if (!order) return ApiErrors.notFound('Ordine non trovato');
  if (order.user_id !== user.id) return ApiErrors.forbidden();
  if (order.delivery_status !== 'DELIVERED') return ApiErrors.invalidRequest("L'ordine non risulta consegnato");

  /**
   * Vincolo 14 giorni dalla consegna (recesso).
   *
   * 27/8/2026 (R128) — IL TERMINE SALTAVA DEL TUTTO SENZA LA DATA DI CONSEGNA.
   * Il conto stava dentro `if (order.delivered_at)`: colonna vuota, blocco non
   * eseguito, reso aperto senza nessun limite di tempo. Oggi il caso non si
   * raggiunge perche' tutte le strade verso DELIVERED scrivono anche la data —
   * ma e' una difesa che, quando si rompe, si rompe nel verso sbagliato: lascia
   * passare invece di rifiutare. E il giorno in cui una strada nuova chiude un
   * ordine senza scrivere la data si aprono due difetti insieme, perche' la
   * stessa colonna governa l'ammissibilita' dei bonifici
   * (`release-payouts` filtra su `delivered_at`).
   *
   * Senza la data di consegna si conta dalla data dell'ordine: e' sempre
   * precedente alla consegna, quindi il cliente non perde mai giorni che gli
   * spettano, e il termine non sparisce.
   */
  const baseRecesso = order.delivered_at ?? order.created_at;
  // 12/11/2026 (R07-005) — a giorni di calendario di Piacenza, non a blocchi di 24 ore:
  // il quattordicesimo giorno il reso si chiedeva solo fino all'ora della consegna.
  if (baseRecesso && !recessoAperto(baseRecesso)) {
    return ApiErrors.invalidRequest('Termine per il recesso scaduto (14 giorni dalla consegna).');
  }

  // 186 — L'articolo indicato non veniva verificato: si poteva chiedere il reso
  // di un prodotto di un ALTRO ordine, e il negoziante si trovava una richiesta
  // che non torna con niente. Se c'è un articolo, deve essere di quest'ordine.
  if (body.orderItemId) {
    const { data: riga, error: errRiga } = await supa
      .from('order_items')
      .select('id')
      .eq('id', body.orderItemId)
      .eq('order_id', body.orderId)
      .maybeSingle();
    if (errRiga) {
      logger.warn('[returns] articolo del reso non letto', { orderId: body.orderId, code: (errRiga as { code?: string }).code });
      return ApiErrors.unavailable('Non riesco a controllare l\'articolo dell\'ordine: riprova fra poco.');
    }
    if (!riga) return ApiErrors.invalidRequest("L'articolo indicato non appartiene a questo ordine");
  }

  // Anti-doppione: max 1 reso open per ordine
  /**
   * 31/10/2026 — «CAMBIO IDEA» NON VALE SUI PRODOTTI ESCLUSI DAL RECESSO.
   * Pane, freschi e ordinazioni (products.non_recedibile, migrazione 180).
   * I prodotti si leggono col servizio: un prodotto nascosto dopo l'ordine
   * resta escluso. Se la lettura non riesce non si decide al buio.
   * `*` e non la colonna per nome: prima della migrazione 180 la colonna non
   * c'e', la riga arriva senza, e vale «nessun prodotto escluso» (vero: nessun
   * negozio ha ancora potuto segnarne uno), salvo la categoria (CATEGORIE_DEPERIBILI,
   * 26/11: il pane resta escluso anche senza spunta). Dopo la 180 e i tipi rigenerati
   * (lib/database.types.ts) si puo' tornare a 'id, name, non_recedibile'.
   */
  // Ordine misto (torta esclusa + miele): il reso nasce, e la nota dice al negozio cosa non rimborsare.
  let notaRecesso: string | null = null;
  if (body.reason === MOTIVO_RIPENSAMENTO) {
    const esito = await esitoDelRipensamento(supa, body.orderId, body.orderItemId);
    if ('errore' in esito) return esito.errore;
    if (esito.rifiuto) return ApiErrors.invalidRequest(esito.rifiuto);
    notaRecesso = esito.nota;
  } else if (body.reason === 'OTHER' || body.reason === 'LATE') {
    /**
     * 28/11/2026 (R04-001, onda 2) — «ALTRO» SUL PANE ARRIVA AL NEGOZIO CON L'AVVISO.
     * «Altro» con la nota «ho cambiato idea» su un pane passava come un reso qualsiasi, e il
     * forno non aveva niente che gli dicesse che quel prodotto il recesso non ce l'ha. «Altro»
     * non si rifiuta (può essere un pezzo mancante, e la garanzia vale sempre): decide il negozio,
     * ma con la nota dei prodotti esclusi. Se la lettura cade, il reso nasce lo stesso, senza nota.
     * R04 — Lo stesso per «Consegna troppo in ritardo»: un ripensamento travestito da ritardo
     * arrivava al forno senza avviso. Non si rifiuta: decide il negozio, con la stessa nota.
     */
    const esito = await esitoDelRipensamento(supa, body.orderId, body.orderItemId);
    if (!('errore' in esito)) {
      notaRecesso = esito.rifiuto
        ? 'Prodotto escluso dal recesso (art. 59 Cod. Cons.): se il cliente ci ha solo ripensato, il reso non è dovuto. Per un difetto o un errore la garanzia vale sempre.'
        : esito.nota;
    }
  }

  const { data: existing } = await supa
    .from('returns')
    .select('id, status')
    .eq('order_id', body.orderId)
    .in('status', ['REQUESTED', 'APPROVED', 'SHIPPED_BACK', 'RECEIVED'])
    .limit(1)
    .maybeSingle();
  if (existing) return ApiErrors.invalidRequest(FRASE_RESO_APERTO);

  /**
   * 28/11/2026 (onda 3, R18-004) — DOPO UN RESO RIMBORSATO, LA STESSA REGOLA DELLA PAGINA.
   * Qui si guardavano solo i resi aperti: su un ordine già rimborsato (per intero, o col reso
   * dell'intero ordine, o di questo stesso articolo) la richiesta passava (201), il negozio ne
   * riceveva una inutile e il bonifico del resto tornava fermo. La regola è una sola
   * (lib/ordini/un-altro-reso.ts) e la leggono anche il modulo e la pagina dell'ordine. Se la
   * lettura dei resi rimborsati cade si decide come prima (solo gli aperti): una richiesta in più
   * non sposta soldi, la decide il negozio.
   */
  let rimborsati: ResoGiaChiesto[] = [];
  try {
    const letti = await supa
      .from('returns')
      .select('status, order_item_id')
      .eq('order_id', body.orderId)
      .in('status', ['REFUNDED']);
    if (letti.error) throw new Error(letti.error.message);
    if (Array.isArray(letti.data)) rimborsati = letti.data as ResoGiaChiesto[];
  } catch (e) {
    logger.warn('[returns] resi rimborsati non letti: decido sui soli aperti', { orderId: body.orderId, e });
  }
  const nonSiPuo = percheNonSiChiedeUnAltroReso({
    resi: rimborsati,
    pagamento: (order as { payment_status?: string | null }).payment_status ?? null,
    articolo: body.orderItemId ?? null,
  });
  if (nonSiPuo) return ApiErrors.conflict(nonSiPuo);

  const admin = getAdminSupabase();
  const { data: ret, error: insErr } = await admin
    .from('returns')
    .insert({
      order_id: body.orderId,
      order_item_id: body.orderItemId ?? null,
      buyer_id: user.id,
      seller_id: order.seller_id,
      reason: body.reason,
      notes: [body.notes, notaRecesso].filter(Boolean).join('\n\n') || null,
      photo_urls: body.photoUrls ?? [],
      status: 'REQUESTED',
    })
    .select('id')
    .single();

  if (insErr || !ret) {
    // 186 — Il controllo qui sopra non è atomico: due invii ravvicinati lo
    // superano entrambi. L'indice unico parziale della migrazione 119 è la
    // guardia vera; qui si traduce il suo rifiuto in una risposta che si capisce
    // invece che in un errore interno.
    if (insErr?.code === '23505') {
      return ApiErrors.conflict('Esiste già una richiesta di reso aperta per questo ordine');
    }
    logger.error(insErr, { context: 'returns-insert' });
    return ApiErrors.internal('Creazione reso fallita');
  }

  // Notifica seller (best-effort)
  await scriviCampanella(admin, {
    user_id: order.seller_id,
    /**
     * 30/8/2026 (R127) — La categoria, scritta invece che ereditata.
     *
     * Il valore e' lo stesso che il database metteva da solo, e resta giusto:
     * un reso e' l'aggiornamento di un ordine, e un negoziante che spegne gli
     * avvisi d'ordine sta spegnendo anche questo di sua volonta'. Scriverlo
     * serve a far vedere che e' una scelta: l'avviso di ammanco di cassa,
     * qualche riga piu' in la' nella stessa radiografia, ereditava questa
     * stessa predefinita e li' era sbagliata.
     */
    category: 'order',
    title: 'Nuova richiesta di reso',
    body: `Il cliente ha richiesto il reso per l'ordine #${order.id.slice(0, 8)}`,
    link: `/seller/orders/${order.id}`,
  }, {
    dove: 'returns-create',
    ordine: order.id,
    reso: ret.id,
    ripiego: {
      titolo: 'Nuova richiesta di reso (avviso al negozio non scritto)',
      corpo: `Reso richiesto per l'ordine #${order.id.slice(0, 8)}, ma l'avviso al negozio non è partito: avvisalo tu.`,
      link: '/admin/orders',
    },
  });

  // 5/11/2026 — Il negozio lo sa anche per email, e chi amministra con un avviso:
  // il reso ferma il bonifico dell'ordine. Best-effort: il reso e' gia' scritto.
  try {
    const { data: venditore } = await admin.auth.admin.getUserById(order.seller_id);
    const email = venditore?.user?.email;
    if (email) {
      const t = resoRichiestoAlNegozioTemplate({ orderId: order.id, motivo: body.reason });
      // R04 — Con la chiave e `rimandaA`, come reso approvato e reso chiuso: se Resend ha un intoppo
      // l'email torna in coda (lib/email/client.ts) invece di restare solo nel log.
      const res = await sendEmail({
        to: email, subject: t.subject, html: t.html, text: t.text, tipo: 'transazionale',
        idempotencyKey: `reso-richiesto:${ret.id}`, rimandaA: order.seller_id,
      });
      if (!res.ok) logger.warn('[returns] email della richiesta di reso al negozio non partita', { orderId: order.id });
    }
  } catch (e) {
    logger.warn('[returns] email della richiesta di reso al negozio non partita', { orderId: order.id, e });
  }
  try {
    await notifyAdmins(
      'Nuova richiesta di reso',
      `Reso chiesto sull'ordine #${order.id.slice(0, 8)}: il bonifico di quell'ordine resta fermo finché il negozio non decide.`,
      `/admin/orders`,
      { unaVoltaPer: `reso-nuovo:${ret.id}` },
    );
  } catch (e) {
    logger.warn('[returns] avviso agli amministratori della richiesta di reso non partito', { orderId: order.id, e });
  }

  return NextResponse.json({ id: ret.id, status: 'REQUESTED' }, { status: 201 });
});
