import { type NextResponse } from 'next/server';
import { withAdminAuth, withAdminAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors, apiSuccess } from '@/lib/api/responses';
import { CorpoTroppoGrande, jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { writeAudit } from '@/lib/audit';
import { logger } from '@/lib/logger';
import { getAdminSupabase } from '@/lib/supabase/server';
import { tabellaNonAncoraCreata } from '@/lib/digitalizzazione/tabella-mancante';
import { messaggioDichiarazioniProtette, resolveAiPatch, type CategoryRow } from '@/lib/products/aiPatch';
import { PRODUCT_SNAPSHOT_COLS, type ProductRow } from '@/lib/products/aiSnapshot';
import { daCompletareDopoLaModifica, erroreDiSalvataggio, messaggioDaCompletare } from '@/lib/products/prontoPerLaVendita';
import { tracciaDellaModifica } from '@/lib/products/salvataggio-tracciato';
import { DecisioneDiNicola, nomeDelNegozio, patchDallaProposta, SchedaProposta } from '@/lib/products/schede-dalle-foto';
import { fotoDelProdotto } from '@/lib/products/schede-dalle-foto-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * /api/admin/schede-dalle-foto — NICOLA APPROVA O SCARTA OGNI SCHEDA (9/12/2026, lib/products/schede-dalle-foto.ts).
 *
 * GET: le schede «in_attesa» (l'AD ha scritto la proposta), con foto, prezzo e nome del negozio, più quante sono
 * ancora «da_scrivere».
 * POST { id, azione }:
 *  · «scarta»: la scheda passa a «scartata», la bozza del negozio non cambia;
 *  · «approva»: la scheda passa ad «approvata» e la proposta entra nella bozza del negozio con le stesse regole
 *    delle proposte dell'assistente (`resolveAiPatch`: allergeni e ingredienti fuori, categoria vera, caratteristiche
 *    ammesse). Il prezzo e lo stato non si toccano: il prodotto resta bozza e lo pubblica il negozio, che riceve un
 *    avviso. Il controllo dei contenuti lo fa Nicola, che legge la scheda prima di approvarla: qui non si chiama il
 *    filtro dell'IA, che è spento (lib/funzioni-al-lancio.ts).
 *
 * La scheda si prende prima di toccare il prodotto (da «in_attesa» ad «approvata» in una scrittura sola): due clic
 * di fila, o due schede aperte, non applicano la proposta due volte. Se poi la bozza non si aggiorna, la scheda
 * torna «in_attesa».
 */

type RigaInAttesa = {
  id: string;
  product_id: string;
  seller_id: string;
  proposta: unknown;
  nota: string | null;
  creata_il: string;
  proposta_il: string | null;
};

export const GET = withAdminAuth(async (): Promise<NextResponse> => {
  const admin = getAdminSupabase();
  const [inAttesa, daScrivere] = await Promise.all([
    admin
      .from('schede_dalle_foto')
      .select('id, product_id, seller_id, proposta, nota, creata_il, proposta_il')
      .eq('stato', 'in_attesa')
      .order('proposta_il', { ascending: true })
      .limit(50),
    admin.from('schede_dalle_foto').select('id', { count: 'exact', head: true }).eq('stato', 'da_scrivere'),
  ]);
  if (inAttesa.error) {
    if (tabellaNonAncoraCreata(inAttesa.error)) return apiSuccess({ attiva: false, daScrivere: 0, schede: [] });
    logger.error('[admin-schede-dalle-foto] schede non lette', { message: inAttesa.error.message });
    return ApiErrors.unavailable('Non riesco a leggere le schede adesso. Riprova fra poco.');
  }
  const righe = (inAttesa.data ?? []) as RigaInAttesa[];
  const idProdotti = [...new Set(righe.map((r) => r.product_id))];
  const idNegozi = [...new Set(righe.map((r) => r.seller_id))];

  const [prodotti, negozi, categorie] = await Promise.all([
    idProdotti.length
      ? admin.from('products').select('id, name, price, images, status').in('id', idProdotti)
      : Promise.resolve({ data: [], error: null }),
    idNegozi.length
      ? admin.from('profiles').select('id, store_name, full_name').in('id', idNegozi)
      : Promise.resolve({ data: [], error: null }),
    admin.from('categories').select('id, name, slug, parent_id'),
  ]);
  if (prodotti.error || negozi.error || categorie.error) {
    logger.error('[admin-schede-dalle-foto] dettagli non letti', {
      message: prodotti.error?.message ?? negozi.error?.message ?? categorie.error?.message,
    });
    return ApiErrors.unavailable('Non riesco a leggere le schede adesso. Riprova fra poco.');
  }
  type Prodotto = { id: string; name: string | null; price: number | null; images: unknown; status: string | null };
  type Negozio = { id: string; store_name: string | null; full_name: string | null };
  const perProdotto = new Map(((prodotti.data ?? []) as Prodotto[]).map((p) => [p.id, p]));
  const perNegozio = new Map(((negozi.data ?? []) as Negozio[]).map((n) => [n.id, n]));
  const tutte = (categorie.data ?? []) as CategoryRow[];
  /** «Alimentari › Dolci», letta come la leggerà l'approvazione: lo slug della principale e il nome della sottocategoria. */
  const categoriaLeggibile = (p: SchedaProposta): string | null => {
    const radice = tutte.find((c) => !c.parent_id && c.slug === p.category_slug);
    if (!radice) return null;
    const nome = p.subcategory_name?.trim().toLowerCase();
    const figlia = nome ? tutte.find((c) => c.parent_id === radice.id && c.name.trim().toLowerCase() === nome) : undefined;
    return figlia ? `${radice.name} › ${figlia.name}` : radice.name;
  };

  const schede = righe.map((r) => {
    const prodotto = perProdotto.get(r.product_id);
    const letta = SchedaProposta.safeParse(r.proposta);
    return {
      id: r.id,
      productId: r.product_id,
      negozio: nomeDelNegozio(perNegozio.get(r.seller_id)),
      nomeScritto: prodotto?.name ?? '',
      prezzo: prodotto?.price ?? null,
      statoProdotto: prodotto?.status ?? null,
      foto: fotoDelProdotto(prodotto?.images),
      proposta: letta.success ? letta.data : null,
      categoria: letta.success ? categoriaLeggibile(letta.data) : null,
      nota: r.nota,
      creataIl: r.creata_il,
      propostaIl: r.proposta_il,
    };
  });
  return apiSuccess({ attiva: true, daScrivere: daScrivere.count ?? 0, schede });
});

type RigaScheda = { id: string; product_id: string; seller_id: string; proposta: unknown };

export const POST = withAdminAuthRateLimit(
  { name: 'admin-schede-dalle-foto', max: 120, windowMs: 60_000 },
  async ({ req, user }): Promise<NextResponse> => {
    let corpo: unknown;
    try {
      corpo = await jsonRichiesta(req, TETTO_JSON);
    } catch (errore) {
      if (errore instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge(errore.message);
      return ApiErrors.invalidRequest('JSON non valido');
    }
    const letta = DecisioneDiNicola.safeParse(corpo);
    if (!letta.success) return ApiErrors.invalidRequest('Scegli una scheda e «approva» o «scarta».');
    const { id, azione } = letta.data;
    const admin = getAdminSupabase();
    const adesso = new Date().toISOString();

    // Prendo la scheda: solo se è ancora «in_attesa». Un secondo clic trova zero righe.
    const { data: presa, error: errorePresa } = await admin
      .from('schede_dalle_foto')
      .update({ stato: azione === 'approva' ? 'approvata' : 'scartata', decisa_il: adesso, decisa_da: user.id })
      .eq('id', id)
      .eq('stato', 'in_attesa')
      .select('id, product_id, seller_id, proposta')
      .maybeSingle();
    if (errorePresa) {
      if (tabellaNonAncoraCreata(errorePresa)) return ApiErrors.unavailable('La tabella delle schede non c\'è ancora: va applicata la migrazione 999zr.');
      logger.error('[admin-schede-dalle-foto] scheda non presa', { id, message: errorePresa.message });
      return ApiErrors.unavailable('Non riesco a salvare la decisione adesso. Riprova fra poco.');
    }
    if (!presa) return ApiErrors.conflict('Questa scheda è già stata decisa, o non c\'è più. Ricarica la pagina.');
    const scheda = presa as RigaScheda;

    if (azione === 'scarta') return apiSuccess({ id, stato: 'scartata' as const });

    // Da qui in poi, se qualcosa va storto la scheda torna «in_attesa»: Nicola può riprovare o scartarla.
    const rimettiInAttesa = async (motivo: string) => {
      const { error } = await admin
        .from('schede_dalle_foto')
        .update({ stato: 'in_attesa', decisa_il: null, decisa_da: null })
        .eq('id', id)
        .eq('stato', 'approvata');
      if (error) logger.error('[admin-schede-dalle-foto] scheda non rimessa in attesa', { id, motivo, message: error.message });
    };

    const proposta = SchedaProposta.safeParse(scheda.proposta);
    if (!proposta.success) {
      await rimettiInAttesa('proposta-illeggibile');
      return ApiErrors.invalidRequest('La proposta salvata non è leggibile: scartala, l\'AD la riscrive al prossimo giro.');
    }

    const [{ data: riga, error: erroreProdotto }, { data: categorieLette, error: erroreCategorie }] = await Promise.all([
      admin.from('products').select(`${PRODUCT_SNAPSHOT_COLS}, seller_id`).eq('id', scheda.product_id).maybeSingle(),
      admin.from('categories').select('id, name, slug, parent_id, richiede_dichiarazioni_alimentari').order('name'),
    ]);
    if (erroreProdotto || erroreCategorie) {
      await rimettiInAttesa('lettura');
      logger.error('[admin-schede-dalle-foto] prodotto o categorie non letti', { id, message: erroreProdotto?.message ?? erroreCategorie?.message });
      return ApiErrors.unavailable('Non riesco a leggere il prodotto adesso. Riprova fra poco.');
    }
    if (!riga || (riga as { seller_id?: string }).seller_id !== scheda.seller_id) {
      await rimettiInAttesa('prodotto-assente');
      return ApiErrors.notFound('Il prodotto del negozio non c\'è più: scarta la scheda.');
    }
    const attuale = riga as unknown as ProductRow;
    if (attuale.status !== 'draft') {
      await rimettiInAttesa('non-piu-bozza');
      return ApiErrors.conflict('Il negozio ha già pubblicato o nascosto questo prodotto: la scheda non si applica sopra il suo lavoro. Scartala.');
    }

    const categorie = (categorieLette ?? []) as CategoryRow[];
    const { update, changed, protetti, rifiutati } = resolveAiPatch({
      patch: patchDallaProposta(proposta.data),
      current: {
        attributes: attuale.attributes ?? null,
        category_id: attuale.category_id,
        has_variants: attuale.has_variants,
        price: attuale.price,
      },
      categories: categorie,
    });
    // Il prezzo non arriva mai dalla scheda; lo stato nemmeno. Se un giorno resolveAiPatch li lasciasse passare,
    // qui si fermano lo stesso.
    delete (update as Record<string, unknown>).price;
    delete (update as Record<string, unknown>).status;

    if (Object.keys(update).length === 0) {
      await rimettiInAttesa('niente-da-applicare');
      const motivi = [
        ...(protetti.length > 0 ? [messaggioDichiarazioniProtette(protetti)] : []),
        ...rifiutati.map((r) => r.motivo),
      ];
      return ApiErrors.invalidRequest(motivi.length > 0 ? motivi.join('; ') : 'La scheda non cambia niente nella bozza: scartala.');
    }

    const { mancanti, categoriaNuova } = daCompletareDopoLaModifica({ prima: attuale, update, categories: categorie });
    if (mancanti.length > 0) {
      await rimettiInAttesa('da-completare');
      return ApiErrors.invalidRequest(messaggioDaCompletare(mancanti, categoriaNuova));
    }

    const { error: erroreAggiornamento } = await admin
      .from('products')
      .update(update)
      .eq('id', scheda.product_id)
      .eq('seller_id', scheda.seller_id)
      .eq('status', 'draft')
      .select('id')
      .single();
    if (erroreAggiornamento) {
      await rimettiInAttesa('aggiornamento');
      logger.error('[admin-schede-dalle-foto] bozza non aggiornata', { id, code: erroreAggiornamento.code ?? null, message: erroreAggiornamento.message });
      const esito = erroreDiSalvataggio(erroreAggiornamento);
      return esito.tipo === 'regola' ? ApiErrors.invalidRequest(esito.messaggio) : ApiErrors.unavailable(esito.messaggio);
    }

    const voce = tracciaDellaModifica({
      prodottoId: scheda.product_id,
      attoreId: user.id,
      origine: 'ad-schede-dalle-foto',
      prima: attuale as unknown as Record<string, unknown>,
      dopo: update as Record<string, unknown>,
      campiDallAi: Object.keys(update),
    });
    if (voce) await writeAudit(voce);

    const { error: erroreAvviso } = await admin.from('notifications').insert({
      user_id: scheda.seller_id,
      category: 'system',
      title: 'La scheda del tuo prodotto è pronta',
      body: 'Dalle tue foto abbiamo scritto nome, descrizione e categoria. Controllala, aggiungi allergeni e ingredienti se servono, e pubblicala quando ti va bene.',
      link: `/seller/products/${scheda.product_id}/edit`,
    });
    if (erroreAvviso) logger.error('[admin-schede-dalle-foto] negozio non avvisato', { id, message: erroreAvviso.message });

    return apiSuccess({ id, stato: 'approvata' as const, changed, rifiutati, negozioAvvisato: !erroreAvviso });
  },
);
