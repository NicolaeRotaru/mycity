import { NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase/server';
import { ApiErrors } from '@/lib/api/responses';
import { CorpoTroppoGrande, jsonRichiesta } from '@/lib/api/corpo';
import { portaColSegreto } from '@/lib/api/porta-col-segreto';
import { logger } from '@/lib/logger';
import { tabellaNonAncoraCreata } from '@/lib/digitalizzazione/tabella-mancante';
import { PRODUCT_SNAPSHOT_COLS } from '@/lib/products/aiSnapshot';
import type { CategoryRow } from '@/lib/products/aiPatch';
import {
  nomeDelNegozio,
  PRODOTTI_PER_NEGOZIO,
  PropostaDellAd,
  PropostaSalvata,
  REGOLE_PER_L_AD,
  RICHIESTE_PER_GIRO,
  VARIABILE_SEGRETO_RICHIESTE,
} from '@/lib/ad/richieste-dei-negozi';
import { fotografiaDelPiano, pianoDelLavoro, valoreLeggibile, type ProdottoDelNegozio } from '@/lib/ad/richieste-dei-negozi-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * /api/agenzia/richieste-negozi — LA PORTA DELL'AD PER LE RICHIESTE DEI NEGOZI (9/12/2026, lib/ad/richieste-dei-negozi.ts).
 *
 * Chiusa dalla stessa chiave della porta delle schede dalle foto (SCHEDE_DALLE_FOTO_SEGRETO, intestazione
 * x-mycity-segreto o x-mycity-secret dal proxy della sessione cloud, solo https): senza chiave su Vercel resta chiusa.
 *
 * GET: le richieste «da_fare», le più vecchie prima (al massimo RICHIESTE_PER_GIRO). Per ognuna il testo del negozio,
 * i suoi prodotti con i valori di adesso, la descrizione del negozio, i suoi numeri degli ultimi 30 giorni e, se
 * Nicola l'ha rimandata, la sua nota e la proposta di prima. In più le categorie vere e le regole.
 * POST { richiesta_id, riassunto, messaggio, prodotti, negozio?, nota? }: il lavoro si controlla con lo stesso conto
 * dell'approvazione (lib/ad/richieste-dei-negozi-server.ts). Un lavoro che non entrerebbe torna all'AD con i motivi,
 * non arriva a Nicola. Se entra, la richiesta passa «in_attesa» con la fotografia dei campi com'erano.
 * La vetrina qui NON cambia: cambia solo quando Nicola approva, da Admin.
 */

const TETTO = 64 * 1024;
const porta = (req: Request) =>
  portaColSegreto(req, { segreto: process.env[VARIABILE_SEGRETO_RICHIESTE], nome: 'richieste-negozi', max: 120, ancheInglese: true });

const MIGRAZIONE = 'La tabella delle richieste non c\'è ancora: va applicata la migrazione 999zs.';
const COLONNE_PRODOTTO = 'id, seller_id, name, description, price, unit, stock, status, category_id, tags, has_variants, tipo, tolto_dallo_staff_at';

type RigaDaFare = { id: string; seller_id: string; testo: string; nota_nicola: string | null; proposta: unknown; creata_il: string };
type Negozio = { id: string; store_name: string | null; full_name: string | null; store_description: string | null };
type Prodotto = {
  id: string; seller_id: string; name: string | null; description: string | null; price: number | string | null; unit: string | null;
  stock: number | null; status: string | null; category_id: string | null; tags: string[] | null; has_variants: boolean | null;
  tipo?: string | null; tolto_dallo_staff_at?: string | null;
};
type Ordine = { seller_id: string; total_price: number | string | null; delivery_status: string | null; payment_status?: string | null };

export async function GET(req: Request): Promise<NextResponse> {
  const chiusa = await porta(req);
  if (chiusa) return chiusa;
  const admin = getAdminSupabase();
  const { data, error } = await admin
    .from('richieste_negozi')
    .select('id, seller_id, testo, nota_nicola, proposta, creata_il')
    .eq('stato', 'da_fare')
    .order('creata_il', { ascending: true })
    .limit(RICHIESTE_PER_GIRO);
  if (error) {
    if (tabellaNonAncoraCreata(error)) return ApiErrors.unavailable(MIGRAZIONE);
    logger.error('[agenzia-richieste-negozi] richieste non lette', { message: error.message });
    return ApiErrors.unavailable('Riprova fra poco.');
  }
  const righe = (data ?? []) as RigaDaFare[];
  const idNegozi = [...new Set(righe.map((r) => r.seller_id))];
  const dal = new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString();

  const [negozi, categorie, ordini, ...prodottiPerNegozio] = await Promise.all([
    idNegozi.length
      ? admin.from('profiles').select('id, store_name, full_name, store_description').in('id', idNegozi)
      : Promise.resolve({ data: [], error: null }),
    admin.from('categories').select('id, name, slug, parent_id').order('name'),
    idNegozi.length
      ? admin.from('orders').select('seller_id, total_price, delivery_status, payment_status').in('seller_id', idNegozi).gte('created_at', dal).limit(5000)
      : Promise.resolve({ data: [], error: null }),
    // Un negozio con mille prodotti non toglie posto agli altri: ognuno ha i suoi PRODOTTI_PER_NEGOZIO.
    ...idNegozi.map((id) =>
      admin.from('products').select(COLONNE_PRODOTTO).eq('seller_id', id).order('name').limit(PRODOTTI_PER_NEGOZIO),
    ),
  ]);
  const caduta = [negozi, categorie, ordini, ...prodottiPerNegozio].find((l) => l.error);
  if (caduta?.error) {
    logger.error('[agenzia-richieste-negozi] dettagli non letti', { message: (caduta.error as { message?: string }).message });
    return ApiErrors.unavailable('Riprova fra poco.');
  }
  const perNegozio = new Map(((negozi.data ?? []) as Negozio[]).map((n) => [n.id, n]));
  const elenco = (categorie.data ?? []) as CategoryRow[];
  const prodotti = prodottiPerNegozio.flatMap((l) => (l.data ?? []) as Prodotto[]);
  const ordiniLetti = (ordini.data ?? []) as Ordine[];

  const numeri = (sellerId: string) => {
    // Come la pagella del negozio (lib/agenzia/pagella.ts): un pagamento fallito non è un ordine.
    const suoi = ordiniLetti.filter((o) => o.seller_id === sellerId && o.payment_status !== 'FAILED');
    const consegnati = suoi.filter((o) => o.delivery_status === 'DELIVERED');
    return {
      ordini: suoi.length,
      consegnati: consegnati.length,
      annullati: suoi.filter((o) => o.delivery_status === 'CANCELED').length,
      // Quello che hanno pagato i clienti (total_price), non quello che resta al negozio dopo le commissioni.
      totale_consegnati_euro: Math.round(consegnati.reduce((s, o) => s + Number(o.total_price ?? 0), 0) * 100) / 100,
      letti_fino_a: ordiniLetti.length >= 5000 ? 'al tetto di 5000 ordini: i numeri possono essere più alti' : 'tutti',
    };
  };

  const richieste = righe.map((r) => {
    const negozio = perNegozio.get(r.seller_id);
    const precedente = PropostaSalvata.safeParse(r.proposta);
    return {
      richiesta_id: r.id,
      negozio: nomeDelNegozio(negozio),
      descrizione_del_negozio: negozio?.store_description ?? null,
      testo: r.testo,
      arrivata_il: r.creata_il,
      nota_di_nicola: r.nota_nicola,
      proposta_precedente: r.nota_nicola && precedente.success ? precedente.data : null,
      numeri_ultimi_30_giorni: numeri(r.seller_id),
      prodotti: prodotti
        .filter((p) => p.seller_id === r.seller_id)
        .map((p) => ({
          product_id: p.id,
          nome: p.name ?? '',
          descrizione: p.description ?? '',
          prezzo: p.price === null ? null : Number(p.price),
          unita: p.unit,
          disponibilita: p.tipo === 'servizio' ? 'servizio' : p.has_variants ? 'a varianti' : valoreLeggibile('stock', p.stock, elenco),
          stato: p.tolto_dallo_staff_at ? 'tolto dallo staff dopo una segnalazione' : p.status,
          categoria: valoreLeggibile('category_id', p.category_id, elenco),
          parole_chiave: p.tags ?? [],
        })),
    };
  });

  return NextResponse.json(
    {
      ok: true,
      data: {
        richieste,
        categorie: elenco
          .filter((c) => !c.parent_id)
          .map((c) => ({ slug: c.slug, nome: c.name, sottocategorie: elenco.filter((f) => f.parent_id === c.id).map((f) => f.name) })),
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
  const { richiesta_id, nota, ...lavoro } = esito.data;
  const admin = getAdminSupabase();

  const { data: riga, error: erroreRiga } = await admin
    .from('richieste_negozi')
    .select('id, seller_id, stato, testo')
    .eq('id', richiesta_id)
    .maybeSingle();
  if (erroreRiga) {
    if (tabellaNonAncoraCreata(erroreRiga)) return ApiErrors.unavailable(MIGRAZIONE);
    logger.error('[agenzia-richieste-negozi] richiesta non letta', { richiesta_id, message: erroreRiga.message });
    return ApiErrors.unavailable('Riprova fra poco.');
  }
  const richiesta = riga as { id: string; seller_id: string; stato: string; testo?: string | null } | null;
  if (!richiesta) return ApiErrors.notFound('Questa richiesta non c\'è.');
  if (richiesta.stato !== 'da_fare') return ApiErrors.conflict('Questa richiesta non è da fare: il lavoro è già preparato o già deciso da Nicola.');

  const ids = lavoro.prodotti.map((p) => p.product_id);
  const [prodottiLetti, categorieLette, profilo] = await Promise.all([
    ids.length
      ? admin.from('products').select(`${PRODUCT_SNAPSHOT_COLS}, seller_id, tipo, tolto_dallo_staff_at`).in('id', ids)
      : Promise.resolve({ data: [], error: null }),
    admin.from('categories').select('id, name, slug, parent_id, richiede_dichiarazioni_alimentari'),
    admin.from('profiles').select('store_description').eq('id', richiesta.seller_id).maybeSingle(),
  ]);
  if (prodottiLetti.error || categorieLette.error || profilo.error) {
    logger.error('[agenzia-richieste-negozi] dettagli non letti', {
      richiesta_id,
      message: prodottiLetti.error?.message ?? categorieLette.error?.message ?? profilo.error?.message,
    });
    return ApiErrors.unavailable('Riprova fra poco.');
  }
  const prodotti = (prodottiLetti.data ?? []) as unknown as ProdottoDelNegozio[];
  const descrizioneNegozio = (profilo.data as { store_description?: string | null } | null)?.store_description ?? null;
  const proposta = PropostaSalvata.parse(lavoro);
  const piano = pianoDelLavoro({
    proposta,
    sellerId: richiesta.seller_id,
    prodotti,
    categorie: (categorieLette.data ?? []) as CategoryRow[],
    descrizioneNegozio,
    testoDelNegozio: richiesta.testo ?? null,
  });
  if (piano.problemi.length > 0) {
    return ApiErrors.invalidRequest(
      `Il lavoro non entrerebbe così: ${piano.problemi.join('; ')}. Togli queste modifiche e, se serve, dillo al negozio nel messaggio.`,
      { problemi: piano.problemi },
    );
  }

  const { data: salvata, error } = await admin
    .from('richieste_negozi')
    .update({
      stato: 'in_attesa',
      proposta,
      prima: fotografiaDelPiano(piano, prodotti, descrizioneNegozio),
      nota_ad: nota || null,
      proposta_il: new Date().toISOString(),
    })
    .eq('id', richiesta_id)
    .eq('stato', 'da_fare')
    .select('id')
    .maybeSingle();
  if (error) {
    logger.error('[agenzia-richieste-negozi] proposta non salvata', { richiesta_id, message: error.message });
    return ApiErrors.unavailable('Riprova fra poco.');
  }
  if (!salvata) return ApiErrors.conflict('Questa richiesta non è più da fare: il lavoro è già preparato o già deciso da Nicola.');
  return NextResponse.json({ ok: true, data: { id: richiesta_id, stato: 'in_attesa', soloRisposta: piano.soloRisposta } });
}
