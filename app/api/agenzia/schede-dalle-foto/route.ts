import { NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase/server';
import { ApiErrors } from '@/lib/api/responses';
import { CorpoTroppoGrande, jsonRichiesta } from '@/lib/api/corpo';
import { portaColSegreto } from '@/lib/api/porta-col-segreto';
import { logger } from '@/lib/logger';
import { tabellaNonAncoraCreata } from '@/lib/digitalizzazione/tabella-mancante';
import { fotoDelProdotto } from '@/lib/products/schede-dalle-foto-server';
import { controllaLaScheda, controllaNelNegozio, fraseDelProblema, testiDelProdotto } from '@/lib/products/controllo-della-scheda';
import { categoriaAlimentare } from '@/lib/products/prontoPerLaVendita';
import { findLabelForKey } from '@/lib/category-attributes';
import type { CategoryRow } from '@/lib/products/aiPatch';
import {
  campiPerLAd,
  caratteristicheDellaProposta,
  nomeDelNegozio,
  prezzoPer,
  PropostaDellAd,
  REGOLE_PER_L_AD,
  SCHEDE_PER_GIRO,
  VARIABILE_SEGRETO_SCHEDE,
} from '@/lib/products/schede-dalle-foto';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * /api/agenzia/schede-dalle-foto — LA PORTA DELL'AD PER LE SCHEDE DALLE FOTO (9/12/2026, lib/products/schede-dalle-foto.ts).
 *
 * Chiusa dal segreto SCHEDE_DALLE_FOTO_SEGRETO (intestazione x-mycity-segreto, solo https): senza segreto su
 * Vercel resta chiusa (503). Accetta anche x-mycity-secret: è il nome con cui il segreto lo mette il proxy della
 * sessione cloud dell'AD, che così non lo vede mai (lib/api/porta-col-segreto.ts).
 *
 * GET: le schede «da_scrivere», le più vecchie prima (al massimo SCHEDE_PER_GIRO), con foto, nome breve, prezzo e
 * negozio; in più le categorie vere, i campi ammessi per categoria e le regole. L'AD guarda le foto e risponde
 * con una proposta per prodotto. Le schede che non si possono scrivere (prodotto sparito, già pubblicato o senza foto
 * leggibili) qui si chiudono «scartate» col motivo, e il negozio senza foto riceve un avviso.
 * POST { product_id, proposta, nota? }: la proposta si salva sulla scheda, che passa a «in_attesa». Solo se la
 * scheda era «da_scrivere»: una proposta già scritta non si riscrive, e una già decisa da Nicola nemmeno.
 * Il prodotto del negozio qui NON cambia: cambia solo quando Nicola approva, da Admin.
 */

const TETTO = 64 * 1024;

const porta = (req: Request) =>
  portaColSegreto(req, { segreto: process.env[VARIABILE_SEGRETO_SCHEDE], nome: 'schede-dalle-foto', max: 120, ancheInglese: true });

type RigaDaScrivere = { id: string; product_id: string; seller_id: string; creata_il: string };

export async function GET(req: Request): Promise<NextResponse> {
  const chiusa = await porta(req);
  if (chiusa) return chiusa;
  const admin = getAdminSupabase();
  const { data, error } = await admin
    .from('schede_dalle_foto')
    .select('id, product_id, seller_id, creata_il')
    .eq('stato', 'da_scrivere')
    .order('creata_il', { ascending: true })
    .limit(SCHEDE_PER_GIRO);
  if (error) {
    if (tabellaNonAncoraCreata(error)) return ApiErrors.unavailable('La tabella delle schede non c\'è ancora: va applicata la migrazione 999zr.');
    logger.error('[agenzia-schede-dalle-foto] schede non lette', { message: error.message });
    return ApiErrors.unavailable('Riprova fra poco.');
  }
  const righe = (data ?? []) as RigaDaScrivere[];
  const idProdotti = [...new Set(righe.map((r) => r.product_id))];
  const idNegozi = [...new Set(righe.map((r) => r.seller_id))];
  const [prodotti, negozi, categorie] = await Promise.all([
    idProdotti.length
      ? admin.from('products').select('id, name, price, unit, images, status').in('id', idProdotti)
      : Promise.resolve({ data: [], error: null }),
    idNegozi.length
      ? admin.from('profiles').select('id, store_name, full_name').in('id', idNegozi)
      : Promise.resolve({ data: [], error: null }),
    admin.from('categories').select('id, name, slug, parent_id').order('name'),
  ]);
  if (prodotti.error || negozi.error || categorie.error) {
    logger.error('[agenzia-schede-dalle-foto] dettagli non letti', {
      message: prodotti.error?.message ?? negozi.error?.message ?? categorie.error?.message,
    });
    return ApiErrors.unavailable('Riprova fra poco.');
  }
  type Prodotto = { id: string; name: string | null; price: number | null; unit: string | null; images: unknown; status: string | null };
  type Negozio = { id: string; store_name: string | null; full_name: string | null };
  type Categoria = { id: string; name: string; slug: string; parent_id: string | null };
  const perProdotto = new Map(((prodotti.data ?? []) as Prodotto[]).map((p) => [p.id, p]));
  const perNegozio = new Map(((negozi.data ?? []) as Negozio[]).map((n) => [n.id, n]));
  const elenco = (categorie.data ?? []) as Categoria[];

  // Una scheda che non si può scrivere non resta «da scrivere» per sempre: bloccherebbe la coda dell'AD (ne legge
  // SCHEDE_PER_GIRO per volta) e il negozio leggerebbe «la stiamo scrivendo» all'infinito. Si chiude «scartata»,
  // senza nessuno che l'abbia decisa (decisa_da vuoto), col motivo nella nota.
  const daChiudere: Array<{ riga: RigaDaScrivere; motivo: string; avvisa: boolean }> = [];
  for (const r of righe) {
    const p = perProdotto.get(r.product_id);
    if (!p) daChiudere.push({ riga: r, motivo: 'Il prodotto non c\'è più.', avvisa: false });
    else if (p.status !== 'draft') daChiudere.push({ riga: r, motivo: 'Il negozio l\'ha già pubblicato o nascosto prima della scheda.', avvisa: false });
    else if (fotoDelProdotto(p.images).length === 0) daChiudere.push({ riga: r, motivo: 'Il prodotto non ha foto leggibili.', avvisa: true });
  }
  for (const { riga, motivo, avvisa } of daChiudere) {
    const { data: chiusa, error: erroreChiusura } = await admin
      .from('schede_dalle_foto')
      .update({ stato: 'scartata', nota: motivo, decisa_il: new Date().toISOString() })
      .eq('id', riga.id)
      .eq('stato', 'da_scrivere')
      .select('id')
      .maybeSingle();
    if (erroreChiusura) {
      logger.error('[agenzia-schede-dalle-foto] scheda non chiusa', { id: riga.id, message: erroreChiusura.message });
      continue;
    }
    if (!chiusa || !avvisa) continue;
    {
      const nome = (perProdotto.get(riga.product_id)?.name ?? '').trim() || 'il tuo prodotto';
      const { error: erroreAvviso } = await admin.from('notifications').insert({
        user_id: riga.seller_id,
        category: 'system',
        title: 'Non siamo riusciti a scrivere la scheda',
        // Niente «rimandale da Manda le foto»: nascerebbe una seconda bozza uguale (revisione del 9/12).
        body: `Le foto di «${nome.slice(0, 60)}» non si leggono. Il prodotto resta in bozza, e i clienti non lo vedono: aggiungi le foto e completalo dal modulo.`,
        link: `/seller/products/${riga.product_id}/edit`,
      });
      if (erroreAvviso) logger.error('[agenzia-schede-dalle-foto] negozio non avvisato', { id: riga.id, message: erroreAvviso.message });
    }
  }

  const schede = righe.flatMap((r) => {
    if (daChiudere.some((d) => d.riga.id === r.id)) return [];
    const p = perProdotto.get(r.product_id);
    const foto = fotoDelProdotto(p?.images);
    if (!p || foto.length === 0) return [];
    return [{
      product_id: r.product_id,
      negozio: nomeDelNegozio(perNegozio.get(r.seller_id)),
      nome_scritto_dal_negozio: p.name ?? '',
      prezzo: p.price,
      // L'unità l'ha scelta il negozio: serve all'AD per capire cosa guarda («3,50 al chilo»), non la propone.
      prezzo_per: prezzoPer(p.unit),
      foto,
      arrivata_il: r.creata_il,
    }];
  });
  return NextResponse.json(
    {
      ok: true,
      data: {
        schede,
        categorie: elenco
          .filter((c) => !c.parent_id)
          .map((c) => ({
            slug: c.slug,
            nome: c.name,
            sottocategorie: elenco.filter((f) => f.parent_id === c.id).map((f) => f.name),
          })),
        campi_per_radice: campiPerLAd(),
        regole: REGOLE_PER_L_AD,
      },
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(req: Request): Promise<NextResponse> {
  const chiusa = await porta(req);
  if (chiusa) return chiusa;
  let corpo: unknown;
  try {
    corpo = await jsonRichiesta(req, TETTO);
  } catch (e) {
    if (e instanceof CorpoTroppoGrande) return ApiErrors.payloadTooLarge('Proposta troppo grande (oltre 64 KB).');
    return ApiErrors.invalidRequest('Corpo non leggibile.');
  }
  const esito = PropostaDellAd.safeParse(corpo);
  if (!esito.success) {
    const primo = esito.error.issues[0];
    return ApiErrors.invalidRequest(`Proposta non valida: ${primo?.path.join('.') || 'corpo'} — ${primo?.message ?? ''}`.trim());
  }
  const { product_id, proposta, nota } = esito.data;
  const admin = getAdminSupabase();

  // La categoria si controlla qui, come la leggerà l'approvazione (categoriaDellaProposta in aiPatch): lo slug di una
  // principale e il nome di una sua sottocategoria. Una proposta che non entrerebbe torna all'AD, non a Nicola.
  const { data: categorie, error: erroreCategorie } = await admin
    .from('categories')
    .select('id, name, slug, parent_id, richiede_dichiarazioni_alimentari');
  if (erroreCategorie) {
    logger.error('[agenzia-schede-dalle-foto] categorie non lette', { message: erroreCategorie.message });
    return ApiErrors.unavailable('Riprova fra poco.');
  }
  const elenco = (categorie ?? []) as Array<{ id: string; name: string; slug: string; parent_id: string | null }>;
  const radice = elenco.find((c) => !c.parent_id && c.slug === proposta.category_slug);
  if (!radice) {
    return ApiErrors.invalidRequest(`Proposta non valida: «${proposta.category_slug}» non è lo slug di una categoria principale.`);
  }
  let categoriaScelta = radice.id;
  if (proposta.subcategory_name) {
    const nome = proposta.subcategory_name.trim().toLowerCase();
    const sotto = elenco.find((c) => c.parent_id === radice.id && c.name.trim().toLowerCase() === nome);
    if (!sotto) {
      return ApiErrors.invalidRequest(`Proposta non valida: in «${radice.name}» non c'è la sottocategoria «${proposta.subcategory_name}».`);
    }
    categoriaScelta = sotto.id;
  }

  // Il controllo della scheda (9/12 sera, lib/products/controllo-della-scheda.ts): un testo dell'AD con una promessa,
  // un allergene, un contatto o un prodotto vietato torna all'AD, che lo riscrive prima che arrivi a Nicola. Le
  // parole del negozio (il suo nome breve, i suoi campi) restano sue: una sua promessa non è colpa dell'AD.
  const [{ data: prodottoLetto, error: erroreProdotto }, { data: schedaLetta, error: erroreScheda }] = await Promise.all([
    admin.from('products').select('name, description, tags, attributes, tipo').eq('id', product_id).maybeSingle(),
    admin.from('schede_dalle_foto').select('bozza_iniziale').eq('product_id', product_id).maybeSingle(),
  ]);
  if (erroreProdotto || erroreScheda) {
    if (erroreScheda && tabellaNonAncoraCreata(erroreScheda)) {
      return ApiErrors.unavailable('La tabella delle schede non c\'è ancora: va applicata la migrazione 999zr.');
    }
    logger.error('[agenzia-schede-dalle-foto] prodotto non letto per il controllo', {
      product_id,
      message: erroreProdotto?.message ?? erroreScheda?.message,
    });
    return ApiErrors.unavailable('Riprova fra poco.');
  }
  const delNegozio = prodottoLetto as
    | { name?: string | null; description?: string | null; tags?: unknown; attributes?: unknown; tipo?: string | null }
    | null;
  const alimento = categoriaAlimentare(elenco as unknown as CategoryRow[], categoriaScelta);
  const bozza = (schedaLetta as { bozza_iniziale?: { name?: string | null } | null } | null)?.bozza_iniziale;
  const problemi = controllaLaScheda({
    testi: testiDelProdotto({
      prodotto: { ...proposta, attributes: caratteristicheDellaProposta(proposta) },
      campiDellAd: new Set(['name', 'description', 'tags', 'attributes']),
      etichetta: findLabelForKey,
    }),
    scrittoDalNegozio: [
      bozza?.name ?? '',
      delNegozio?.name ?? '',
      delNegozio?.description ?? '',
      ...(Array.isArray(delNegozio?.tags) ? (delNegozio.tags as unknown[]).map(String) : []),
      ...Object.values((delNegozio?.attributes as Record<string, unknown> | null) ?? {}).map(String),
    ],
    alimento,
  }).filter((p) => p.colpa === 'ad');
  // Un alimento nella categoria che l'AD ha scelto e che non è di cibo (10/12): allergeni e ingredienti non verrebbero
  // chiesti. La categoria l'ha scelta l'AD, quindi torna a lui. Gli altri controlli del negozio li fa l'«Approva».
  problemi.push(
    ...controllaNelNegozio({
      prodotto: { id: product_id, name: proposta.name, category_id: categoriaScelta, tipo: delNegozio?.tipo ?? null },
      alimento,
      categoriaDellAd: true,
    }).filter((p) => p.regola === 'categoria'),
  );
  if (problemi.length > 0) {
    return ApiErrors.invalidRequest(
      `Il controllo della scheda l'ha fermata: ${problemi.map(fraseDelProblema).join('; ')}. Riscrivi quei campi e rimandala.`,
      { problemi: problemi.map(fraseDelProblema) },
    );
  }

  const { data: salvata, error } = await admin
    .from('schede_dalle_foto')
    .update({ stato: 'in_attesa', proposta, nota: nota || null, proposta_il: new Date().toISOString() })
    .eq('product_id', product_id)
    .eq('stato', 'da_scrivere')
    .select('id')
    .maybeSingle();
  if (error) {
    if (tabellaNonAncoraCreata(error)) return ApiErrors.unavailable('La tabella delle schede non c\'è ancora: va applicata la migrazione 999zr.');
    logger.error('[agenzia-schede-dalle-foto] proposta non salvata', { product_id, message: error.message });
    return ApiErrors.unavailable('Riprova fra poco.');
  }
  if (!salvata) return ApiErrors.conflict('Per questo prodotto non c\'è una scheda da scrivere: è già scritta o già decisa.');
  return NextResponse.json({ ok: true, data: { id: (salvata as { id: string }).id, stato: 'in_attesa' } }, { status: 200 });
}
