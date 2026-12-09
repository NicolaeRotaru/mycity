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
 * POST { id, azione, nota? }:
 *  · «approva»: le modifiche entrano nella vetrina del negozio. Solo se i campi da cambiare sono ancora come quando
 *    l'AD ha preparato il lavoro: quello che il negozio ha cambiato nel frattempo resta suo, e la richiesta torna in
 *    attesa. Il negozio riceve il messaggio dell'AD nella campanella;
 *  · «scarta»: niente cambia; il negozio riceve un avviso, con la nota di Nicola se c'è;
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

/** Le colonne semplici su cui la scrittura controlla di nuovo «ancora come le ho lette» (le liste le guarda il conto prima). */
const COLONNE_CONTROLLATE = ['name', 'description', 'price', 'unit', 'stock', 'status', 'category_id'] as const;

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
    // Prendo la richiesta: solo se è ancora «in_attesa». Un secondo clic trova zero righe.
    const { data: presa, error: errorePresa } = await admin
      .from('richieste_negozi')
      .update(nuovo)
      .eq('id', id)
      .eq('stato', 'in_attesa')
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
    const rimettiInAttesa = async (motivo: string) => {
      const { error } = await admin
        .from('richieste_negozi')
        .update({ stato: 'in_attesa', decisa_il: null, decisa_da: null })
        .eq('id', id)
        .eq('stato', 'approvata');
      if (error) logger.error('[admin-richieste-negozi] richiesta non rimessa in attesa', { id, motivo, message: error.message });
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

    // La scrittura: prodotto per prodotto, e solo se le colonne sono ancora come le abbiamo lette un attimo fa.
    const scritti = new Set<string>();
    const nonEntrati: string[] = [];
    for (const v of piano.prodotti) {
      if (Object.keys(v.update).length === 0) continue;
      const attuale = lettura.prodotti.find((p) => p.id === v.productId)!;
      let scrittura = admin.from('products').update(v.update).eq('id', v.productId).eq('seller_id', riga.seller_id);
      for (const colonna of COLONNE_CONTROLLATE) {
        if (!(colonna in v.update)) continue;
        const letto = (attuale as unknown as Record<string, unknown>)[colonna];
        scrittura = letto === null || letto === undefined ? scrittura.is(colonna, null) : scrittura.eq(colonna, letto as string);
      }
      const { data: aggiornato, error } = await scrittura.select('id').maybeSingle();
      if (error) {
        logger.error('[admin-richieste-negozi] prodotto non aggiornato', { id, productId: v.productId, code: error.code ?? null, message: error.message });
        nonEntrati.push(`${v.nome}: ${erroreDiSalvataggio(error).messaggio}`);
        continue;
      }
      if (!aggiornato) {
        nonEntrati.push(`${v.nome}: il negozio l'ha cambiato proprio adesso`);
        continue;
      }
      scritti.add(v.productId);
      const voce = tracciaDellaModifica({
        prodottoId: v.productId,
        attoreId: user.id,
        origine: 'ad-richiesta-negozio',
        prima: attuale as unknown as Record<string, unknown>,
        dopo: v.update,
        campiDallAi: Object.keys(v.update),
      });
      if (voce) await writeAudit(voce);
    }
    let negozioScritto = false;
    if (piano.negozio.update) {
      let scrittura = admin.from('profiles').update(piano.negozio.update).eq('id', riga.seller_id);
      scrittura = descrizione === null ? scrittura.is('store_description', null) : scrittura.eq('store_description', descrizione);
      const { data: aggiornato, error } = await scrittura.select('id').maybeSingle();
      if (error || !aggiornato) {
        if (error) logger.error('[admin-richieste-negozi] descrizione non aggiornata', { id, message: error.message });
        nonEntrati.push(error ? 'Descrizione del negozio: non salvata, riprova' : 'Descrizione del negozio: il negozio l\'ha cambiata proprio adesso');
      } else {
        negozioScritto = true;
        logger.info('[admin-richieste-negozi] descrizione del negozio riscritta', { id, seller_id: riga.seller_id, da: user.id });
      }
    }

    const daScrivere = piano.prodotti.filter((v) => Object.keys(v.update).length > 0).length + (piano.negozio.update ? 1 : 0);
    if (daScrivere > 0 && scritti.size === 0 && !negozioScritto) {
      // Non è entrato niente: la richiesta torna in attesa, come se il clic non ci fosse stato.
      await rimettiInAttesa('niente-scritto');
      return ApiErrors.conflict(`Non è entrato niente (${nonEntrati.join('; ')}). Ricarica la pagina e guarda di nuovo.`);
    }

    const esito = { cambiati: righeDellEsito(piano, scritti, negozioScritto), non_entrati: nonEntrati };
    const { error: erroreEsito } = await admin.from('richieste_negozi').update({ esito }).eq('id', id);
    if (erroreEsito) logger.error('[admin-richieste-negozi] esito non salvato', { id, message: erroreEsito.message });

    const avvisato = await avvisaIlNegozio(admin, riga, {
      title: 'L\'AD ha fatto quello che hai chiesto',
      body: nonEntrati.length > 0
        ? `${proposta.data.messaggio} (Una parte non è entrata: la trovi in «Scrivi all'AD».)`
        : proposta.data.messaggio,
    });
    return apiSuccess({ id, stato: 'approvata' as const, cambiati: esito.cambiati, nonEntrati, negozioAvvisato: avvisato });
  },
);
