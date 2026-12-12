import { type NextResponse } from 'next/server';
import { withAdminAuth, withAdminAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors, apiSuccess } from '@/lib/api/responses';
import { CorpoTroppoGrande, jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { writeAudit } from '@/lib/audit';
import { logger } from '@/lib/logger';
import { getAdminSupabase } from '@/lib/supabase/server';
import { tabellaNonAncoraCreata } from '@/lib/digitalizzazione/tabella-mancante';
import type { CategoryRow } from '@/lib/products/aiPatch';
import { PRODUCT_SNAPSHOT_COLS } from '@/lib/products/aiSnapshot';
import { erroreDiSalvataggio } from '@/lib/products/prontoPerLaVendita';
import { tracciaDellaModifica } from '@/lib/products/salvataggio-tracciato';
import { corto, DecisioneDiNicola, nomeDelNegozio, PropostaSalvata } from '@/lib/ad/richieste-dei-negozi';
import {
  cambiatoNelFrattempo,
  etichetta,
  pianoDelLavoro,
  righeDellEsito,
  type Fotografia,
  type PianoDelLavoro,
  type ProdottoDelNegozio,
} from '@/lib/ad/richieste-dei-negozi-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * /api/admin/richieste-negozi — NICOLA DECIDE IL LAVORO DELL'AD (9/12/2026, lib/ad/richieste-dei-negozi.ts).
 *
 * GET: le richieste «in_attesa» con quello che il negozio ha chiesto e quello che «Approva» cambierebbe adesso,
 * prima → dopo, calcolato con lo stesso conto dell'approvazione; più quante sono ancora da fare per l'AD.
 * `?conteggio=1`: solo quante aspettano Nicola, per il pallino nel menu.
 * `?da_fare=1`: le richieste ancora «da_fare» (l'AD non ha preparato niente), per poterle scartare.
 * POST { id, azione, nota? }:
 *  · «approva»: le modifiche entrano nella vetrina del negozio tutte insieme o nessuna (funzione del database
 *    `applica_richiesta_negozio`, migrazione 999zs). Solo se i campi da cambiare sono ancora come quando l'AD ha
 *    preparato il lavoro: quello che il negozio ha cambiato nel frattempo resta suo, e la richiesta torna in attesa.
 *    Il negozio riceve il messaggio dell'AD nella campanella;
 *  · «scarta»: niente cambia; il negozio riceve un avviso, con la nota di Nicola se c'è. Vale anche per una richiesta
 *    ancora «da_fare»: se il giro dell'AD non la manda, resta ferma e occupa uno dei posti del negozio. Cambia solo lo
 *    stato (nessuna riga si cancella), e il lavoro dell'AD arrivato dopo non la riprende (scrive solo su «da_fare»);
 *  · «rimanda»: la richiesta torna all'AD («da_fare») con la nota di Nicola, che dice cosa cambiare.
 *
 * La richiesta si prende prima di toccare la vetrina (da «in_attesa» al suo stato nuovo in una scrittura sola): due
 * clic di fila non applicano il lavoro due volte. Se un controllo prima della scrittura non passa, torna «in_attesa».
 */

const RICHIESTE_PER_PAGINA = 50;
const MIGRAZIONE = 'La tabella delle richieste non c\'è ancora: va applicata la migrazione 999zs.';

type RigaInAttesa = {
  id: string;
  seller_id: string;
  testo: string;
  proposta: unknown;
  prima: Fotografia | null;
  nota_ad: string | null;
  creata_il: string;
  proposta_il: string | null;
};

type Admin = ReturnType<typeof getAdminSupabase>;

/** I prodotti toccati, le categorie e la descrizione di adesso: quello che serve al conto. */
async function letturaPerIlConto(admin: Admin, sellerIds: string[], productIds: string[]) {
  const [prodotti, categorie, negozi] = await Promise.all([
    productIds.length
      ? admin.from('products').select(`${PRODUCT_SNAPSHOT_COLS}, seller_id, tipo, tolto_dallo_staff_at`).in('id', productIds)
      : Promise.resolve({ data: [], error: null }),
    admin.from('categories').select('id, name, slug, parent_id, richiede_dichiarazioni_alimentari').order('name'),
    sellerIds.length
      ? admin.from('profiles').select('id, store_name, full_name, store_description').in('id', sellerIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const errore = prodotti.error ?? categorie.error ?? negozi.error;
  return {
    errore,
    prodotti: (prodotti.data ?? []) as unknown as ProdottoDelNegozio[],
    categorie: (categorie.data ?? []) as CategoryRow[],
    negozi: new Map(
      ((negozi.data ?? []) as Array<{ id: string; store_name: string | null; full_name: string | null; store_description: string | null }>).map(
        (n) => [n.id, n],
      ),
    ),
  };
}

export const GET = withAdminAuth(async ({ req }): Promise<NextResponse> => {
  const admin = getAdminSupabase();
  if (new URL(req.url).searchParams.get('conteggio') === '1') {
    const { count, error } = await admin.from('richieste_negozi').select('id', { count: 'exact', head: true }).eq('stato', 'in_attesa');
    if (error) {
      if (tabellaNonAncoraCreata(error)) return apiSuccess({ daApprovare: 0 });
      logger.error('[admin-richieste-negozi] conteggio non letto', { message: error.message });
      return ApiErrors.unavailable('Non riesco a contare le richieste adesso.');
    }
    return apiSuccess({ daApprovare: count ?? 0 });
  }
  if (new URL(req.url).searchParams.get('da_fare') === '1') return richiesteDaFare(admin);

  const [inAttesa, daFare] = await Promise.all([
    admin
      .from('richieste_negozi')
      .select('id, seller_id, testo, proposta, prima, nota_ad, creata_il, proposta_il', { count: 'exact' })
      .eq('stato', 'in_attesa')
      .order('proposta_il', { ascending: true })
      .limit(RICHIESTE_PER_PAGINA),
    admin.from('richieste_negozi').select('id', { count: 'exact', head: true }).eq('stato', 'da_fare'),
  ]);
  if (inAttesa.error) {
    if (tabellaNonAncoraCreata(inAttesa.error)) return apiSuccess({ attiva: false, daFare: 0, daApprovare: 0, richieste: [] });
    logger.error('[admin-richieste-negozi] richieste non lette', { message: inAttesa.error.message });
    return ApiErrors.unavailable('Non riesco a leggere le richieste adesso. Riprova fra poco.');
  }
  const righe = (inAttesa.data ?? []) as RigaInAttesa[];
  const proposte = new Map(righe.map((r) => [r.id, PropostaSalvata.safeParse(r.proposta)]));
  const idProdotti = [...new Set([...proposte.values()].flatMap((p) => (p.success ? p.data.prodotti.map((x) => x.product_id) : [])))];
  const lettura = await letturaPerIlConto(admin, [...new Set(righe.map((r) => r.seller_id))], idProdotti);
  if (lettura.errore) {
    logger.error('[admin-richieste-negozi] dettagli non letti', { message: lettura.errore.message });
    return ApiErrors.unavailable('Non riesco a leggere le richieste adesso. Riprova fra poco.');
  }

  const richieste = righe.map((r) => {
    const negozio = lettura.negozi.get(r.seller_id);
    const letta = proposte.get(r.id);
    if (!letta?.success) {
      return { id: r.id, negozio: nomeDelNegozio(negozio), testo: r.testo, creataIl: r.creata_il, propostaIl: r.proposta_il, notaAd: r.nota_ad, leggibile: false as const };
    }
    // Quello che «Approva» scriverebbe adesso, con lo stesso conto dell'approvazione.
    const piano = pianoDelLavoro({
      proposta: letta.data,
      sellerId: r.seller_id,
      prodotti: lettura.prodotti,
      categorie: lettura.categorie,
      descrizioneNegozio: negozio?.store_description ?? null,
      testoDelNegozio: r.testo,
    });
    return {
      id: r.id,
      negozio: nomeDelNegozio(negozio),
      testo: r.testo,
      creataIl: r.creata_il,
      propostaIl: r.proposta_il,
      notaAd: r.nota_ad,
      leggibile: true as const,
      riassunto: letta.data.riassunto,
      messaggio: letta.data.messaggio,
      prodotti: piano.prodotti.map((v) => ({ productId: v.productId, nome: v.nome, cambi: v.cambi })),
      negozioCambia: piano.negozio.cambi,
      problemi: piano.problemi,
      cambiatoNelFrattempo: cambiatoNelFrattempo(piano, r.prima, lettura.prodotti, negozio?.store_description ?? null),
      soloRisposta: piano.soloRisposta,
    };
  });
  return apiSuccess({ attiva: true, daFare: daFare.count ?? 0, daApprovare: inAttesa.count ?? righe.length, richieste });
});

/** Le richieste che l'AD non ha ancora preparato, dalla più vecchia: Nicola le può scartare. */
async function richiesteDaFare(admin: Admin): Promise<NextResponse> {
  const { data, count, error } = await admin
    .from('richieste_negozi')
    .select('id, seller_id, testo, creata_il, nota_nicola', { count: 'exact' })
    .eq('stato', 'da_fare')
    .order('creata_il', { ascending: true })
    .limit(RICHIESTE_PER_PAGINA);
  if (error) {
    if (tabellaNonAncoraCreata(error)) return apiSuccess({ attiva: false, daFare: 0, ferme: [] });
    logger.error('[admin-richieste-negozi] richieste da fare non lette', { message: error.message });
    return ApiErrors.unavailable('Non riesco a leggere le richieste adesso. Riprova fra poco.');
  }
  const righe = (data ?? []) as Array<{ id: string; seller_id: string; testo: string; creata_il: string; nota_nicola: string | null }>;
  const sellerIds = [...new Set(righe.map((r) => r.seller_id))];
  const negozi = sellerIds.length
    ? await admin.from('profiles').select('id, store_name, full_name').in('id', sellerIds)
    : { data: [], error: null };
  if (negozi.error) logger.warn('[admin-richieste-negozi] nomi dei negozi non letti', { message: negozi.error.message });
  const nomi = new Map(((negozi.data ?? []) as Array<{ id: string; store_name: string | null; full_name: string | null }>).map((n) => [n.id, n]));
  const ferme = righe.map((r) => ({
    id: r.id, negozio: nomeDelNegozio(nomi.get(r.seller_id)), testo: r.testo, creataIl: r.creata_il, notaNicola: r.nota_nicola,
  }));
  return apiSuccess({ attiva: true, daFare: count ?? ferme.length, ferme });
}

type RigaPresa = { id: string; seller_id: string; testo: string; proposta: unknown; prima: Fotografia | null };

/** L'avviso al negozio, col link alla sua pagina delle richieste. Un avviso che non parte non annulla la decisione. */
async function avvisaIlNegozio(admin: Admin, riga: RigaPresa, testo: { title: string; body: string }): Promise<boolean> {
  const { error } = await admin.from('notifications').insert({
    user_id: riga.seller_id,
    category: 'system',
    title: testo.title,
    body: corto(testo.body, 600),
    link: '/seller/scrivi-all-ad',
  });
  if (error) logger.error('[admin-richieste-negozi] negozio non avvisato', { id: riga.id, message: error.message });
  return !error;
}

/** Le parole per Nicola di un rifiuto della scrittura: quale prodotto (o la descrizione) e perché. */
function rifiutoDellaScrittura(
  error: { code?: string | null; message?: string | null; details?: string | null; hint?: string | null },
  piano: PianoDelLavoro,
): { stato: 'conflitto' | 'regola' | 'guasto'; testo: string } {
  const dettaglio = String(error.details ?? '');
  const productId = dettaglio.startsWith('prodotto:') ? dettaglio.slice('prodotto:'.length) : null;
  const dove = productId
    ? piano.prodotti.find((v) => v.productId === productId)?.nome ?? 'un prodotto'
    : dettaglio === 'negozio' ? 'Descrizione del negozio' : null;
  const colonna = String(error.hint ?? '');
  switch (error.message) {
    case 'RN_CAMBIATO':
      return { stato: 'conflitto', testo: `${dove ?? 'Un prodotto'}: ${colonna ? `«${etichetta(colonna)}» ` : ''}è cambiato proprio adesso` };
    case 'RN_SPARITO':
      return { stato: 'conflitto', testo: `${dove ?? 'Un prodotto'}: non c'è più, o non è di questo negozio` };
    case 'RN_NON_PRESA':
      return { stato: 'conflitto', testo: 'la richiesta è già stata decisa da un altro clic' };
    case 'RN_FORMA':
    case 'RN_COLONNA':
    case 'RN_SENZA_PRIMA':
      return { stato: 'guasto', testo: 'il lavoro non ha la forma che il database si aspetta' };
  }
  const { tipo, messaggio } = erroreDiSalvataggio(error);
  return { stato: tipo === 'regola' ? 'regola' : 'guasto', testo: dove ? `${dove}: ${messaggio}` : messaggio };
}

/** La funzione non c'è ancora: il database ha la versione vecchia della 999zs, o nessuna. */
const funzioneMancante = (error: { code?: string | null }) => error.code === 'PGRST202';

export const POST = withAdminAuthRateLimit(
  { name: 'admin-richieste-negozi', max: 120, windowMs: 60_000 },
  async ({ req, user }): Promise<NextResponse> => {
    let corpo: unknown;
    try {
      corpo = await jsonRichiesta(req, TETTO_JSON);
    } catch (errore) {
      if (errore instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge(errore.message);
      return ApiErrors.invalidRequest('JSON non valido');
    }
    const letta = DecisioneDiNicola.safeParse(corpo);
    if (!letta.success) return ApiErrors.invalidRequest(letta.error.issues[0]?.message ?? 'Scegli una richiesta e cosa farne.');
    const { id, azione } = letta.data;
    const nota = letta.data.nota?.trim() || null;
    const admin = getAdminSupabase();
    const adesso = new Date().toISOString();

    const nuovo =
      azione === 'approva'
        ? { stato: 'approvata', decisa_il: adesso, decisa_da: user.id }
        : azione === 'scarta'
          ? { stato: 'scartata', decisa_il: adesso, decisa_da: user.id, nota_nicola: nota }
          : { stato: 'da_fare', nota_nicola: nota, decisa_il: null, decisa_da: null };
    // Prendo la richiesta: solo se è ancora «in_attesa» (o «da_fare», per scartarla). Un secondo clic trova zero righe.
    const { data: presa, error: errorePresa } = await admin
      .from('richieste_negozi')
      .update(nuovo)
      .eq('id', id)
      .in('stato', azione === 'scarta' ? ['in_attesa', 'da_fare'] : ['in_attesa'])
      .select('id, seller_id, testo, proposta, prima')
      .maybeSingle();
    if (errorePresa) {
      if (tabellaNonAncoraCreata(errorePresa)) return ApiErrors.unavailable(MIGRAZIONE);
      logger.error('[admin-richieste-negozi] richiesta non presa', { id, message: errorePresa.message });
      return ApiErrors.unavailable('Non riesco a salvare la decisione adesso. Riprova fra poco.');
    }
    if (!presa) return ApiErrors.conflict('Questa richiesta è già stata decisa, o non c\'è più. Ricarica la pagina.');
    const riga = presa as RigaPresa;

    if (azione === 'rimanda') return apiSuccess({ id, stato: 'da_fare' as const });

    if (azione === 'scarta') {
      const avvisato = await avvisaIlNegozio(admin, riga, {
        title: 'La tua richiesta all\'AD non è stata fatta',
        body: nota
          ? `«${corto(riga.testo, 80)}»: non la facciamo. ${nota}`
          : `«${corto(riga.testo, 80)}»: questa volta non la facciamo, e la tua vetrina resta com'è. Se vuoi, riscrivila spiegando meglio cosa ti serve.`,
      });
      return apiSuccess({ id, stato: 'scartata' as const, negozioAvvisato: avvisato });
    }

    // Da qui in poi, se un controllo non passa la richiesta torna «in_attesa»: Nicola può riprovare, rimandarla o scartarla.
    // Mai una richiesta col lavoro già entrato (esito scritto): quella resta «approvata».
    const rimettiInAttesa = async (motivo: string): Promise<'rimessa' | 'non-rimessa' | 'errore'> => {
      const { data, error } = await admin
        .from('richieste_negozi')
        .update({ stato: 'in_attesa', decisa_il: null, decisa_da: null })
        .eq('id', id)
        .eq('stato', 'approvata')
        .is('esito', null)
        .select('id');
      if (error) {
        logger.error('[admin-richieste-negozi] richiesta non rimessa in attesa', { id, motivo, message: error.message });
        return 'errore';
      }
      return Array.isArray(data) && data.length > 0 ? 'rimessa' : 'non-rimessa';
    };

    const proposta = PropostaSalvata.safeParse(riga.proposta);
    if (!proposta.success) {
      await rimettiInAttesa('proposta-illeggibile');
      return ApiErrors.invalidRequest('Il lavoro salvato non si legge: rimandalo all\'AD.');
    }
    const lettura = await letturaPerIlConto(admin, [riga.seller_id], proposta.data.prodotti.map((p) => p.product_id));
    if (lettura.errore) {
      await rimettiInAttesa('lettura');
      logger.error('[admin-richieste-negozi] dettagli non letti', { id, message: lettura.errore.message });
      return ApiErrors.unavailable('Non riesco a leggere i prodotti adesso. Riprova fra poco.');
    }
    const descrizione = lettura.negozi.get(riga.seller_id)?.store_description ?? null;
    const piano: PianoDelLavoro = pianoDelLavoro({
      proposta: proposta.data,
      sellerId: riga.seller_id,
      prodotti: lettura.prodotti,
      categorie: lettura.categorie,
      descrizioneNegozio: descrizione,
      testoDelNegozio: riga.testo,
    });
    if (piano.problemi.length > 0) {
      await rimettiInAttesa('problemi');
      return ApiErrors.invalidRequest(`Il lavoro non entra più così (${piano.problemi.join('; ')}): rimandalo all'AD.`);
    }
    const cambiati = cambiatoNelFrattempo(piano, riga.prima, lettura.prodotti, descrizione);
    if (cambiati.length > 0) {
      await rimettiInAttesa('cambiato-nel-frattempo');
      return ApiErrors.conflict(`Dopo la proposta è cambiato qualcosa (dal negozio, da un ordine o da un'altra richiesta): ${cambiati.join(', ')}. Il lavoro non si scrive sopra: rimandalo all'AD.`);
    }

    // La scrittura: tutto o niente, in una transazione sola del database (applica_richiesta_negozio, migrazione 999zs).
    // Ogni colonna da cambiare porta il valore letto un attimo fa: si scrive solo se la riga ha ancora quello. Un
    // rifiuto qualsiasi (un grilletto, un controllo, la guardia) annulla tutto, anche l'esito.
    const daScrivere = piano.prodotti.filter((v) => Object.keys(v.update).length > 0);
    const prodotti = daScrivere.map((v) => {
      const attuale = lettura.prodotti.find((p) => p.id === v.productId) as unknown as Record<string, unknown>;
      const attesi = Object.fromEntries(Object.keys(v.update).map((colonna) => [colonna, attuale[colonna] ?? null]));
      return { id: v.productId, cambi: v.update, attesi };
    });
    const negozio = piano.negozio.update ? { cambi: piano.negozio.update, attesi: { store_description: descrizione } } : null;
    const esito = {
      cambiati: righeDellEsito(piano, new Set(daScrivere.map((v) => v.productId)), Boolean(piano.negozio.update)),
      non_entrati: [] as string[],
    };
    const { error: erroreScrittura } = await admin.rpc('applica_richiesta_negozio', {
      p_richiesta: id,
      p_prodotti: prodotti,
      p_negozio: negozio,
      p_esito: esito,
    });
    let rispostaPersa = false;
    if (erroreScrittura) {
      // La risposta può perdersi DOPO che il database ha scritto (la rete, il server che si ferma). La richiesta torna
      // in attesa solo se l'esito è ancora vuoto: tornata vuol dire che niente è entrato, e niente entrerà più (la
      // funzione vuole una richiesta «approvata»). Non tornata: si guarda l'esito.
      const rimessa = await rimettiInAttesa('scrittura-rifiutata');
      if (rimessa !== 'rimessa') {
        const { data: dopo, error: erroreRilettura } = await admin.from('richieste_negozi').select('esito').eq('id', id).maybeSingle();
        if (erroreRilettura || (dopo as { esito?: unknown } | null)?.esito == null) {
          logger.error('[admin-richieste-negozi] lavoro forse non scritto', {
            id, code: erroreScrittura.code ?? null, message: erroreScrittura.message, rimessa, rilettura: erroreRilettura?.message ?? null,
          });
          return ApiErrors.unavailable('Non so se il lavoro è entrato: fra un minuto ricarica la pagina e guarda la vetrina del negozio prima di riprovare.');
        }
        rispostaPersa = true;
        logger.warn('[admin-richieste-negozi] risposta persa, ma il lavoro è entrato', { id, code: erroreScrittura.code ?? null, message: erroreScrittura.message });
      }
    }
    if (erroreScrittura && !rispostaPersa) {
      if (funzioneMancante(erroreScrittura)) {
        logger.error('[admin-richieste-negozi] manca la funzione della scrittura', { id, message: erroreScrittura.message });
        return ApiErrors.unavailable('Manca la funzione che scrive il lavoro tutto insieme: va applicata la migrazione 999zs (versione del 9/12 sera).');
      }
      const rifiuto = rifiutoDellaScrittura(erroreScrittura, piano);
      logger.error('[admin-richieste-negozi] lavoro non scritto', {
        id, code: erroreScrittura.code ?? null, message: erroreScrittura.message, details: erroreScrittura.details ?? null,
      });
      const testo = `Non è entrato niente, la vetrina è com'era (${rifiuto.testo}).`;
      if (rifiuto.stato === 'guasto') return ApiErrors.unavailable(`${testo} Riprova fra poco.`);
      return ApiErrors.conflict(`${testo} Ricarica la pagina e guarda di nuovo, o rimandala all'AD.`);
    }

    // Il registro di ogni prodotto cambiato, dopo la scrittura: un registro che non parte non annulla la vetrina.
    for (const v of daScrivere) {
      const voce = tracciaDellaModifica({
        prodottoId: v.productId,
        attoreId: user.id,
        origine: 'ad-richiesta-negozio',
        prima: lettura.prodotti.find((p) => p.id === v.productId) as unknown as Record<string, unknown>,
        dopo: v.update,
        campiDallAi: Object.keys(v.update),
      });
      if (voce) await writeAudit(voce);
    }
    if (piano.negozio.update) {
      logger.info('[admin-richieste-negozi] descrizione del negozio riscritta', { id, seller_id: riga.seller_id, da: user.id });
    }

    const avvisato = await avvisaIlNegozio(admin, riga, {
      title: 'L\'AD ha fatto quello che hai chiesto',
      body: proposta.data.messaggio,
    });
    return apiSuccess({ id, stato: 'approvata' as const, cambiati: esito.cambiati, nonEntrati: [] as string[], negozioAvvisato: avvisato });
  },
);
