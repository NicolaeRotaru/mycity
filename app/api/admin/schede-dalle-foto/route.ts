import { type NextResponse } from 'next/server';
import { withAdminAuth, withAdminAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors, apiSuccess } from '@/lib/api/responses';
import { CorpoTroppoGrande, jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { writeAudit } from '@/lib/audit';
import { logger } from '@/lib/logger';
import { getAdminSupabase } from '@/lib/supabase/server';
import { tabellaNonAncoraCreata } from '@/lib/digitalizzazione/tabella-mancante';
import { messaggioDichiarazioniProtette, type CategoryRow } from '@/lib/products/aiPatch';
import { findLabelForKey } from '@/lib/category-attributes';
import { PRODUCT_SNAPSHOT_COLS, type ProductRow } from '@/lib/products/aiSnapshot';
import {
  categoriaAlimentare,
  daCompletareDopoLaModifica,
  erroreDiSalvataggio,
  messaggioDaCompletare,
} from '@/lib/products/prontoPerLaVendita';
import {
  controllaLaScheda,
  controllaNelNegozio,
  fraseDelProblema,
  fraseDelProblemaPerIlNegozio,
  PERCHE,
  normalizza,
  testiDelProdotto,
  type AltroProdottoDelNegozio,
  type ProblemaDellaScheda,
} from '@/lib/products/controllo-della-scheda';
import { tracciaDellaModifica } from '@/lib/products/salvataggio-tracciato';
import { soloSullaRadiceDegliAlimentari } from '@/lib/ordini/recesso-per-categoria';
import {
  cambiatoDalNegozio,
  caratteristicheDellaProposta,
  DecisioneDiNicola,
  mancaPerLaVetrina,
  nomeDelNegozio,
  SchedaProposta,
  type BozzaIniziale,
} from '@/lib/products/schede-dalle-foto';
import { cosaEntraDallaScheda, fotoDelProdotto } from '@/lib/products/schede-dalle-foto-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * /api/admin/schede-dalle-foto — NICOLA APPROVA O SCARTA OGNI SCHEDA (9/12/2026, lib/products/schede-dalle-foto.ts).
 *
 * GET: le schede «in_attesa» (l'AD ha scritto la proposta), con foto, prezzo e nome del negozio, più quante sono
 * ancora «da_scrivere».
 * POST { id, azione }:
 *  · «scarta»: la scheda passa a «scartata», la bozza del negozio non cambia, e il negozio riceve un avviso;
 *  · «approva»: la scheda passa ad «approvata» e la proposta entra nella bozza del negozio con le stesse regole
 *    delle proposte dell'assistente (`resolveAiPatch`: allergeni e ingredienti fuori, categoria vera, caratteristiche
 *    ammesse). Il prezzo e l'unità non si toccano, e nemmeno i campi che il negozio ha cambiato lui dopo aver
 *    mandato le foto (`bozza_iniziale` dice com'era la bozza appena nata). Poi, se la scheda è completa per la
 *    vendita con le regole del modulo (`daCompletareDopoLaModifica`: foto, nome, descrizione, prezzo, categoria,
 *    campi obbligatori, e per un alimento allergeni e ingredienti, che dichiara solo il negozio), il prodotto va
 *    in vetrina da solo (Nicola, 9/12/2026 sera: «io approvo tutto e tu glielo metti da solo»). Se manca
 *    qualcosa resta bozza, e l'avviso al negozio dice cosa manca. Il controllo dei contenuti lo fa Nicola, che
 *    legge la scheda prima di approvarla: qui non si chiama il filtro dell'IA, che è spento (lib/funzioni-al-lancio.ts).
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
  bozza_iniziale: BozzaIniziale | null;
  nota: string | null;
  creata_il: string;
  proposta_il: string | null;
};

/** Quante schede mostra la pagina in una volta; il conteggio vero arriva a parte. */
const SCHEDE_PER_PAGINA = 50;

export const GET = withAdminAuth(async ({ req }): Promise<NextResponse> => {
  const admin = getAdminSupabase();
  // `?conteggio=1`: solo quante schede aspettano Nicola, per il pallino della voce nel menu. Una lettura leggera:
  // niente prodotti, foto né anteprime. Se la tabella non c'è ancora il pallino resta spento (0).
  if (new URL(req.url).searchParams.get('conteggio') === '1') {
    const { count, error } = await admin.from('schede_dalle_foto').select('id', { count: 'exact', head: true }).eq('stato', 'in_attesa');
    if (error) {
      if (tabellaNonAncoraCreata(error)) return apiSuccess({ daApprovare: 0 });
      logger.error('[admin-schede-dalle-foto] conteggio non letto', { message: error.message });
      return ApiErrors.unavailable('Non riesco a contare le schede adesso.');
    }
    return apiSuccess({ daApprovare: count ?? 0 });
  }
  const [inAttesa, daScrivere] = await Promise.all([
    admin
      .from('schede_dalle_foto')
      .select('id, product_id, seller_id, proposta, bozza_iniziale, nota, creata_il, proposta_il', { count: 'exact' })
      .eq('stato', 'in_attesa')
      .order('proposta_il', { ascending: true })
      .limit(SCHEDE_PER_PAGINA),
    admin.from('schede_dalle_foto').select('id', { count: 'exact', head: true }).eq('stato', 'da_scrivere'),
  ]);
  if (inAttesa.error) {
    if (tabellaNonAncoraCreata(inAttesa.error)) return apiSuccess({ attiva: false, daScrivere: 0, daApprovare: 0, schede: [] });
    logger.error('[admin-schede-dalle-foto] schede non lette', { message: inAttesa.error.message });
    return ApiErrors.unavailable('Non riesco a leggere le schede adesso. Riprova fra poco.');
  }
  const righe = (inAttesa.data ?? []) as RigaInAttesa[];
  const idProdotti = [...new Set(righe.map((r) => r.product_id))];
  const idNegozi = [...new Set(righe.map((r) => r.seller_id))];

  const [prodotti, negozi, categorie, delNegozio] = await Promise.all([
    idProdotti.length
      ? admin.from('products').select(`${PRODUCT_SNAPSHOT_COLS}, seller_id, tipo, tolto_dallo_staff_at`).in('id', idProdotti)
      : Promise.resolve({ data: [], error: null }),
    idNegozi.length
      ? admin.from('profiles').select('id, store_name, full_name').in('id', idNegozi)
      : Promise.resolve({ data: [], error: null }),
    admin.from('categories').select('id, name, slug, parent_id, richiede_dichiarazioni_alimentari'),
    // Gli altri prodotti dei negozi: il controllo guarda prezzi fuori scala e doppioni (10/12). Negozio per negozio,
    // letti come li legge l'«Approva».
    Promise.all(idNegozi.map(async (id) => [id, await altriProdottiDelNegozio(admin, id)] as const)),
  ]);
  const erroreAltri = delNegozio.find(([, letti]) => letti.error)?.[1].error;
  if (prodotti.error || negozi.error || categorie.error || erroreAltri) {
    logger.error('[admin-schede-dalle-foto] dettagli non letti', {
      message: prodotti.error?.message ?? negozi.error?.message ?? categorie.error?.message ?? erroreAltri?.message,
    });
    return ApiErrors.unavailable('Non riesco a leggere le schede adesso. Riprova fra poco.');
  }
  type Prodotto = ProductRow & { seller_id: string; tipo?: string | null; tolto_dallo_staff_at?: string | null };
  type Negozio = { id: string; store_name: string | null; full_name: string | null };
  const perProdotto = new Map(((prodotti.data ?? []) as Prodotto[]).map((p) => [p.id, p]));
  const perNegozio = new Map(((negozi.data ?? []) as Negozio[]).map((n) => [n.id, n]));
  const altriPerNegozio = new Map(delNegozio.map(([id, letti]) => [id, letti.altri ?? []]));
  const altriDelNegozio = (sellerId: string) => altriPerNegozio.get(sellerId) ?? [];
  const inVetrina = new Map(await Promise.all(idNegozi.map(async (id) => [id, await negozioVisibile(admin, id)] as const)));
  const tutte = (categorie.data ?? []) as CategoryRow[];
  /** «Alimentari › Dolci», letta come la leggerà l'approvazione: lo slug della principale e il nome della sottocategoria. */
  const categoriaLeggibile = (p: SchedaProposta): string | null => {
    const radice = tutte.find((c) => !c.parent_id && c.slug === p.category_slug);
    if (!radice) return null;
    const nome = p.subcategory_name?.trim().toLowerCase();
    const figlia = nome ? tutte.find((c) => c.parent_id === radice.id && c.name.trim().toLowerCase() === nome) : undefined;
    return figlia ? `${radice.name} › ${figlia.name}` : radice.name;
  };

  /** «Alimentari › Dolci» per una categoria già scelta (per id). */
  const categoriaPerId = (id: unknown): string | null => {
    const c = tutte.find((x) => x.id === id);
    if (!c) return null;
    const padre = c.parent_id ? tutte.find((x) => x.id === c.parent_id) : undefined;
    return padre ? `${padre.name} › ${c.name}` : c.name;
  };

  /** Quello che il negozio ha già scritto lui e che «Approva» lascerà com'è. */
  const giaScritto = (r: RigaInAttesa, p: Prodotto | undefined): string[] => {
    if (!p) return [];
    const c = cambiatoDalNegozio(r.bozza_iniziale, p as unknown as BozzaIniziale);
    return [
      ...(c.nome ? ['nome'] : []),
      ...(c.descrizione ? ['descrizione'] : []),
      ...(c.categoria ? ['categoria'] : []),
      ...(c.paroleChiave ? ['parole chiave'] : []),
      ...(c.caratteristiche.length > 0 ? [`caratteristiche (${c.caratteristiche.map((k) => findLabelForKey(k).toLowerCase()).join(', ')})`] : []),
    ];
  };

  // Quello che «Approva» scriverebbe adesso, calcolato come lo calcola l'approvazione: allergeni e dichiarazioni
  // non entrano, i campi del negozio restano suoi, le caratteristiche che la categoria non ha cadono.
  const esitoDiOgni = new Map(
    righe.map((r) => {
      const prodotto = perProdotto.get(r.product_id);
      const letta = SchedaProposta.safeParse(r.proposta);
      const esito =
        letta.success && prodotto && prodotto.seller_id === r.seller_id
          ? cosaEntraDallaScheda({ proposta: letta.data, bozzaIniziale: r.bozza_iniziale, attuale: prodotto, categorie: tutte })
          : null;
      return [r.id, esito] as const;
    }),
  );
  /**
   * R13-007 — Gli altri prodotti del negozio come li vedrà il confronto dei doppioni, con le altre schede in attesa dello
   * stesso negozio COL NOME CHE PROPONGONO: una bozza gemella ha ancora il nome vecchio ed è «bozza» (non conta), ma al
   * suo «Approva» entra con il nome nuovo, e il secondo «Approva» lo trovava solo allora. Vale come «in attesa di approvazione».
   */
  const altriConLeSchedeInAttesa = (r: RigaInAttesa): AltroProdottoDelNegozio[] => {
    const altreSchede = righe.filter((x) => x.seller_id === r.seller_id && x.product_id !== r.product_id);
    const nomiProposti = new Map<string, string>();
    for (const x of altreSchede) {
      const nome = esitoDiOgni.get(x.id)?.update.name;
      const nomeFinale = typeof nome === 'string' ? nome : perProdotto.get(x.product_id)?.name;
      if (typeof nomeFinale === 'string' && nomeFinale.trim()) nomiProposti.set(x.product_id, nomeFinale);
    }
    // Le altre voci restano com'erano (categoria e prezzo contano per il prezzo fuori scala): cambiano nome e stato.
    return altriDelNegozio(r.seller_id).map((a) => {
      const nome = nomiProposti.get(a.id);
      return nome === undefined ? a : { ...a, name: nome, status: 'pending_approval' };
    });
  };

  const schede = righe.map((r) => {
    const prodotto = perProdotto.get(r.product_id);
    const letta = SchedaProposta.safeParse(r.proposta);
    const esito = esitoDiOgni.get(r.id) ?? null;
    const anteprima = esito
      ? {
          nome: typeof esito.update.name === 'string' ? esito.update.name : null,
          descrizione: typeof esito.update.description === 'string' ? esito.update.description : null,
          categoria: 'category_id' in esito.update ? categoriaPerId(esito.update.category_id) : null,
          paroleChiave: Array.isArray(esito.update.tags) ? (esito.update.tags as unknown[]).map(String) : null,
          caratteristiche: esito.caratteristiche,
          tenuti: esito.tenuti,
          nonEntrano: [
            ...(esito.protetti.length > 0 ? [messaggioDichiarazioniProtette(esito.protetti)] : []),
            ...esito.rifiutati.map((x) => x.motivo),
          ],
          nienteDaCambiare: Object.keys(esito.update).length === 0,
          // Cosa manca perché al «sì» il prodotto vada in vetrina da solo: vuoto = ci va.
          perVendere: [
            ...daCompletareDopoLaModifica({
              prima: prodotto as unknown as ProductRow,
              update: { ...esito.update, status: 'available' },
              categories: tutte,
            }).mancanti,
            ...mancaPerLaVetrina(prodotto as Prodotto),
            ...sottocategoriaDegliAlimenti(tutte, 'category_id' in esito.update ? esito.update.category_id : prodotto?.category_id),
          ],
          ...(() => {
            const problemi = controlloDelProdotto({
              attuale: prodotto as unknown as ProductRow,
              update: esito.update,
              bozzaIniziale: r.bozza_iniziale,
              categorie: tutte,
              altri: altriConLeSchedeInAttesa(r),
            });
            return {
              // Cosa ha trovato il controllo della scheda. Se il problema è nel testo dell'AD, l'«Approva» non passa.
              controllo: problemi.map(fraseDelProblema),
              controlloFerma: problemi.some((p) => p.colpa === 'ad'),
            };
          })(),
        }
      : null;
    return {
      id: r.id,
      productId: r.product_id,
      negozio: nomeDelNegozio(perNegozio.get(r.seller_id)),
      // Se il negozio è visibile ai clienti (negozio_in_vetrina): un negozio in prova o in verifica vende, ma nessuno
      // lo vede. `null` = non lo so, e la card non promette niente (collaudo del 9/12 sera).
      negozioInVetrina: inVetrina.get(r.seller_id) ?? null,
      nomeScritto: prodotto?.name ?? '',
      prezzo: prodotto?.price ?? null,
      unita: prodotto?.unit ?? null,
      statoProdotto: prodotto?.status ?? null,
      foto: fotoDelProdotto(prodotto?.images),
      descrizioneAttuale: typeof prodotto?.description === 'string' && prodotto.description.trim() ? prodotto.description : null,
      giaScrittoDalNegozio: giaScritto(r, prodotto),
      // La proposta com'è letta dall'approvazione: chiavi normalizzate, dichiarazioni fuori. Non si mostrano come se
      // entrassero; quello che entra davvero è nell'anteprima.
      proposta: letta.success ? { ...letta.data, attributes: caratteristicheDellaProposta(letta.data) } : null,
      anteprima,
      categoria: letta.success ? categoriaLeggibile(letta.data) : null,
      nota: r.nota,
      creataIl: r.creata_il,
      propostaIl: r.proposta_il,
    };
  });
  return apiSuccess({ attiva: true, daScrivere: daScrivere.count ?? 0, daApprovare: inAttesa.count ?? righe.length, schede });
});

type RigaScheda = { id: string; product_id: string; seller_id: string; proposta: unknown; bozza_iniziale: BozzaIniziale | null };

/**
 * Il controllo della scheda (lib/products/controllo-della-scheda.ts) sul prodotto INTERO come andrà davanti ai clienti:
 * i campi che porta la scheda dell'AD sopra quelli del negozio. Le parole del negozio (il suo nome breve, quello che ha
 * scritto lui) restano sue: una sua promessa non è colpa dell'AD. Prezzo e pezzi li scrive il negozio.
 */
function controlloDelProdotto(opts: {
  attuale: ProductRow & { tipo?: string | null };
  update: Record<string, unknown>;
  bozzaIniziale: BozzaIniziale | null;
  categorie: CategoryRow[];
  /** Gli altri prodotti dello stesso negozio, per i prezzi fuori scala e i doppioni. */
  altri: readonly AltroProdottoDelNegozio[];
}): ProblemaDellaScheda[] {
  const { attuale, update } = opts;
  const finale = { ...attuale, ...update } as ProductRow & { tipo?: string | null } & Record<string, unknown>;
  const attributiDelNegozio = (attuale.attributes ?? {}) as Record<string, unknown>;
  const alimento = categoriaAlimentare(opts.categorie, (finale.category_id as string | null | undefined) ?? null);
  const nelTesto = controllaLaScheda({
    testi: testiDelProdotto({
      prodotto: finale,
      campiDellAd: new Set(Object.keys(update)),
      attributiPrima: attuale.attributes,
      etichetta: findLabelForKey,
    }),
    scrittoDalNegozio: [
      opts.bozzaIniziale?.name ?? '',
      attuale.name ?? '',
      attuale.description ?? '',
      ...(Array.isArray(attuale.tags) ? attuale.tags.map(String) : []),
      ...Object.values(attributiDelNegozio).map(String),
    ],
    alimento,
    prezzo: {
      valore: attuale.price === null || attuale.price === undefined ? null : Number(attuale.price),
      dellAd: false,
      unita: attuale.unit ?? null,
    },
    pezzi: { valore: attuale.stock, dellAd: false },
  });
  // Il prodotto nel suo negozio (10/12): categoria di cibo, allergeni evidenti, prezzo fuori scala, doppioni. Sono
  // domande per il negozio: il prodotto resta bozza, l'«Approva» resta acceso.
  const nelNegozio = controllaNelNegozio({
    prodotto: { ...finale, id: attuale.id },
    alimento,
    altri: opts.altri,
  });
  return [...nelTesto, ...nelNegozio];
}

/** Le colonne degli altri prodotti del negozio che servono al controllo. */
const ALTRI_PRODOTTI_COLS = 'id, seller_id, name, category_id, price, unit, status';
/**
 * Un negozio con più prodotti di così è raro: oltre, il confronto guarda i primi in ordine di id, e il registro lo dice.
 * Il database può darne meno di quante se ne chiedono (PostgREST ne dà al massimo `max_rows`, 1000 in
 * supabase/config.toml): lo scopre il conteggio esatto.
 */
const ALTRI_PRODOTTI_MASSIMI = 5000;

/**
 * Gli altri prodotti di UN negozio, letti nello stesso modo dalla card e dall'«Approva»: solo quel negozio, in ordine
 * di id, con lo stesso tetto. Prima la card li leggeva per tutti i negozi in coda insieme e senza ordine, l'«Approva»
 * negozio per negozio: con più negozi in coda, o oltre il tetto, confrontavano liste diverse (la card diceva «nessun
 * doppione», l'«Approva» lo trovava, o il contrario). Se il negozio ha più prodotti di quanti ne arrivano, il troncamento
 * non passa in silenzio: il conteggio esatto lo scopre e il registro lo scrive.
 */
async function altriProdottiDelNegozio(
  admin: ReturnType<typeof getAdminSupabase>,
  sellerId: string,
): Promise<{ altri: AltroProdottoDelNegozio[]; error: null } | { altri: null; error: { message: string } }> {
  const { data, error, count } = await admin
    .from('products')
    .select(ALTRI_PRODOTTI_COLS, { count: 'exact' })
    .eq('seller_id', sellerId)
    .order('id', { ascending: true })
    .limit(ALTRI_PRODOTTI_MASSIMI);
  if (error) return { altri: null, error };
  const altri = (data ?? []) as unknown as AltroProdottoDelNegozio[];
  if (typeof count === 'number' && count > altri.length) {
    logger.warn('[admin-schede-dalle-foto] il negozio ha più prodotti di quanti ne legge il controllo: confronta solo i primi', {
      sellerId,
      letti: altri.length,
      totale: count,
    });
  }
  return { altri, error: null };
}

/**
 * Un alimento sulla sola radice «Alimentari» non dice se è fresco ed escluso dal recesso: la porta unica del
 * salvataggio non lo mette in vendita (CUC-R04-001), e la vetrina automatica nemmeno (collaudo del 9/12 sera).
 */
function sottocategoriaDegliAlimenti(categorie: CategoryRow[], categoryId: unknown): string[] {
  return soloSullaRadiceDegliAlimentari(categorie, categoryId) ? ['la sottocategoria degli alimenti (non basta «Alimentari»)'] : [];
}

/**
 * Perché il prodotto resta bozza, detto al negozio: cosa manca per la vetrina e cosa ha trovato il controllo, tutte e
 * due le cose. Prima, se mancava qualcosa, le domande del controllo si perdevano: su un alimento dalle foto mancano
 * quasi sempre gli allergeni, e il dubbio sul prezzo non arrivava mai (collaudo del 10/12). Una frase per cosa trovata,
 * senza doppioni. Con un vietato non si dice «pubblicala tu», e non si promette una persona che non c'è.
 */
function perchéResta(mancano: readonly string[], problemi: ProblemaDellaScheda[]): string {
  const vietati = frasiPerIlNegozio(problemi.filter((p) => p.regola === 'vietato'));
  const altre = frasiPerIlNegozio(problemi.filter((p) => p.regola !== 'vietato'));
  const parti: string[] = [];
  // R13-009 — Un vietato è la cosa più importante e apre l'avviso; quello che manca per la vetrina viene dopo.
  if (vietati.length > 0) parti.push(`Prima di tutto: ${vietati.join('; ')}.`);
  if (mancano.length > 0) parti.push(`Per metterla in vetrina manca${vietati.length > 0 ? ' anche' : ''}: ${mancano.join(', ')}.`);
  if (altre.length > 0) parti.push(`${mancano.length > 0 || vietati.length > 0 ? 'Guarda anche questo' : "Non l'abbiamo messa in vendita da sola"}: ${altre.join('; ')}.`);
  // Un nome che sembra cibo può essere un falso allarme: si dice cosa fare nell'uno e nell'altro caso.
  if (problemi.some((p) => p.regola === 'categoria')) {
    parti.push('Se è davvero un alimento, cambia la categoria in una di «Alimentari» dal tuo pannello, così potrai scrivere allergeni e ingredienti; se non lo è, lasciala com\'è.');
  }
  if (vietati.length > 0) {
    parti.push("Se pensi che sia un errore, scrivicelo da «Scrivi all'AD».");
  } else {
    parti.push(mancano.length > 0 ? 'Completala dal tuo pannello e pubblicala.' : 'Guardala dal tuo pannello: se va bene, pubblicala tu.');
  }
  return parti.join(' ');
}

const DOVE_NEL_TESTO: Readonly<Record<string, string>> = { nome: 'nel nome', descrizione: 'nella descrizione', 'parole chiave': 'nelle parole chiave' };
/** Le regole che guardano un pezzo di testo e possono trovarlo in più campi: la stessa parola si dice una volta. */
const REGOLE_PER_CAMPO: ReadonlySet<string> = new Set(['vietato', 'contatti', 'promessa', 'allergeni']);

/**
 * Una frase per cosa trovata, senza doppioni: la stessa parola trovata per la stessa ragione nel nome e nella
 * descrizione è una frase sola («nel nome e nella descrizione c'è «pistola»: …»).
 */
function frasiPerIlNegozio(problemi: ProblemaDellaScheda[]): string[] {
  const gruppi = new Map<string, ProblemaDellaScheda[]>();
  for (const p of problemi) {
    const chiave = REGOLE_PER_CAMPO.has(p.regola) ? `${p.regola}|${normalizza(p.trovato)}|${p.dettaglio ?? ''}` : `${p.regola}|${p.campo}|${p.trovato}|${p.dettaglio ?? ''}`;
    gruppi.set(chiave, [...(gruppi.get(chiave) ?? []), p]);
  }
  const frasi = [...gruppi.values()].map((gruppo) => {
    const campi = [...new Set(gruppo.map((p) => p.campo))];
    if (campi.length < 2) return fraseDelProblemaPerIlNegozio(gruppo[0]);
    const dove = campi.map((c) => DOVE_NEL_TESTO[c] ?? `in «${c}»`);
    const doveDetto = dove.length > 2 ? `${dove.slice(0, -1).join(', ')} e ${dove[dove.length - 1]}` : dove.join(' e ');
    return `${doveDetto} c'è «${gruppo[0].trovato}»: ${gruppo[0].dettaglio ?? PERCHE[gruppo[0].regola]}`;
  });
  return [...new Set(frasi)];
}

/**
 * Il negozio è visibile ai clienti? È la regola pubblica del database (negozio_in_vetrina, migrazioni 709 e 999zm):
 * dal 24/11 un negozio nuovo nasce in prova, e i suoi prodotti in vendita non li vede nessuno. Se la domanda non
 * riesce la risposta è `null`, e nessuno promette che i clienti lo vedono (collaudo del 9/12 sera).
 */
async function negozioVisibile(admin: ReturnType<typeof getAdminSupabase>, sellerId: string): Promise<boolean | null> {
  const { data, error } = await admin.rpc('negozio_in_vetrina', { p_id: sellerId });
  if (error || typeof data !== 'boolean') {
    if (error) logger.warn('[admin-schede-dalle-foto] vetrina del negozio non letta', { sellerId, message: error.message });
    return null;
  }
  return data;
}

const nomeCorto = (nome: string | null | undefined) => {
  const pulito = (nome ?? '').trim() || 'il tuo prodotto';
  return pulito.length > 60 ? `${pulito.slice(0, 59)}…` : pulito;
};

/** L'avviso al negozio, col link alla bozza. Un avviso che non parte non annulla la decisione: si dice e basta. */
async function avvisaIlNegozio(
  admin: ReturnType<typeof getAdminSupabase>,
  scheda: RigaScheda,
  testo: { title: string; body: string },
): Promise<boolean> {
  const { error } = await admin.from('notifications').insert({
    user_id: scheda.seller_id,
    category: 'system',
    title: testo.title,
    body: testo.body,
    link: `/seller/products/${scheda.product_id}/edit`,
  });
  if (error) logger.error('[admin-schede-dalle-foto] negozio non avvisato', { id: scheda.id, message: error.message });
  return !error;
}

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
      .select('id, product_id, seller_id, proposta, bozza_iniziale')
      .maybeSingle();
    if (errorePresa) {
      if (tabellaNonAncoraCreata(errorePresa)) return ApiErrors.unavailable('La tabella delle schede non c\'è ancora: va applicata la migrazione 999zr.');
      logger.error('[admin-schede-dalle-foto] scheda non presa', { id, message: errorePresa.message });
      return ApiErrors.unavailable('Non riesco a salvare la decisione adesso. Riprova fra poco.');
    }
    if (!presa) return ApiErrors.conflict('Questa scheda è già stata decisa, o non c\'è più. Ricarica la pagina.');
    const scheda = presa as RigaScheda;

    if (azione === 'scarta') {
      // Il modulo ha promesso «ti avvisiamo»: il negozio lo sa anche quando la scheda non si fa. Ma solo se il
      // prodotto è ancora una sua bozza: se l'ha già pubblicato (o il prodotto non c'è più) un avviso che parla di
      // «bozza» lo confonde, e il link porterebbe al vuoto. Niente «rimanda le foto»: nascerebbe una seconda
      // bozza uguale (revisione del 9/12).
      const { data: letta, error: erroreLettura } = await admin
        .from('products')
        .select('name, status, seller_id')
        .eq('id', scheda.product_id)
        .maybeSingle();
      if (erroreLettura) {
        // Un guasto passeggero non vale «non era più in bozza»: la scheda resta scartata, e la pagina dice a Nicola
        // che l'avviso non è partito (collaudo del 9/12).
        logger.error('[admin-schede-dalle-foto] prodotto non letto allo scarto', { id, message: erroreLettura.message });
        return apiSuccess({ id, stato: 'scartata' as const, negozioAvvisato: false });
      }
      const bozza = letta as { name?: string | null; status?: string | null; seller_id?: string | null } | null;
      if (!bozza || bozza.seller_id !== scheda.seller_id || bozza.status !== 'draft') {
        return apiSuccess({ id, stato: 'scartata' as const, negozioAvvisato: null });
      }
      const avvisato = await avvisaIlNegozio(admin, scheda, {
        title: 'La scheda dalle foto non cambia la tua bozza',
        body: `Per «${nomeCorto(bozza.name)}» non aggiungiamo niente alla tua bozza: resta come l'hai lasciata, e i clienti non la vedono. Completala dal modulo e pubblicala quando è pronta.`,
      });
      return apiSuccess({ id, stato: 'scartata' as const, negozioAvvisato: avvisato });
    }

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
      return ApiErrors.invalidRequest('La proposta salvata non è leggibile. Scartala: il negozio riceve l\'avviso e completa la bozza lui.');
    }

    const [
      { data: riga, error: erroreProdotto },
      { data: categorieLette, error: erroreCategorie },
      { altri: altriLetti, error: erroreAltri },
    ] = await Promise.all([
      admin.from('products').select(`${PRODUCT_SNAPSHOT_COLS}, seller_id, tipo`).eq('id', scheda.product_id).maybeSingle(),
      admin.from('categories').select('id, name, slug, parent_id, richiede_dichiarazioni_alimentari').order('name'),
      // Gli stessi che ha confrontato la card: stesso negozio, stesso ordine, stesso tetto.
      altriProdottiDelNegozio(admin, scheda.seller_id),
    ]);
    if (erroreProdotto || erroreCategorie || erroreAltri) {
      await rimettiInAttesa('lettura');
      logger.error('[admin-schede-dalle-foto] prodotto o categorie non letti', {
        id,
        message: erroreProdotto?.message ?? erroreCategorie?.message ?? erroreAltri?.message,
      });
      return ApiErrors.unavailable('Non riesco a leggere il prodotto adesso. Riprova fra poco.');
    }
    if (!riga || (riga as { seller_id?: string }).seller_id !== scheda.seller_id) {
      await rimettiInAttesa('prodotto-assente');
      return ApiErrors.notFound('Il prodotto del negozio non c\'è più: scarta la scheda.');
    }
    const attuale = riga as unknown as ProductRow & { tipo?: string | null };
    if (attuale.status !== 'draft') {
      await rimettiInAttesa('non-piu-bozza');
      return ApiErrors.conflict('Il negozio ha già pubblicato o nascosto questo prodotto: la scheda non si applica sopra il suo lavoro. Scartala.');
    }

    const categorie = (categorieLette ?? []) as CategoryRow[];
    // Lo stesso calcolo che la pagina ha mostrato a Nicola: quello che il negozio ha cambiato lui dopo aver mandato
    // le foto resta suo, la scheda riempie il resto; prezzo, unità, stato e dichiarazioni non entrano.
    const { update, changed, protetti, rifiutati, tenuti } = cosaEntraDallaScheda({
      proposta: proposta.data,
      bozzaIniziale: scheda.bozza_iniziale,
      attuale,
      categorie,
    });

    if (Object.keys(update).length === 0) {
      await rimettiInAttesa('niente-da-applicare');
      const motivi = [
        ...(tenuti.length > 0 ? [`il negozio ha già scritto lui ${tenuti.join(', ')}`] : []),
        ...(protetti.length > 0 ? [messaggioDichiarazioniProtette(protetti)] : []),
        ...rifiutati.map((r) => r.motivo),
      ];
      return ApiErrors.invalidRequest(
        motivi.length > 0 ? `La scheda non cambia niente nella bozza (${motivi.join('; ')}): scartala.` : 'La scheda non cambia niente nella bozza: scartala.',
      );
    }

    // Il controllo della scheda (9/12 sera). Un problema nel testo dell'AD non entra: la porta dell'AD l'avrebbe già
    // fermato, quindi qui arriva solo se le regole sono cambiate dopo. Un problema in quello che ha scritto il negozio
    // non ferma la scheda, ma il prodotto non va in vendita da solo: lo guarda prima il negozio.
    const problemi = controlloDelProdotto({
      attuale,
      update,
      bozzaIniziale: scheda.bozza_iniziale,
      categorie,
      altri: altriLetti ?? [],
    });
    const dellAd = problemi.filter((p) => p.colpa === 'ad');
    if (dellAd.length > 0) {
      await rimettiInAttesa('controllo');
      return ApiErrors.conflict(
        `Il controllo della scheda ha trovato un problema nel testo dell'AD (${dellAd.map(fraseDelProblema).join('; ')}): scartala, e il negozio completa la bozza lui.`,
      );
    }

    const { mancanti, categoriaNuova } = daCompletareDopoLaModifica({ prima: attuale, update, categories: categorie });
    if (mancanti.length > 0) {
      await rimettiInAttesa('da-completare');
      return ApiErrors.invalidRequest(messaggioDaCompletare(mancanti, categoriaNuova));
    }

    // Si scrive solo se la bozza è ancora come l'abbiamo letta: ancora bozza, e nome, descrizione e categoria che
    // stiamo per scrivere ancora quelli di un attimo fa. Se il negozio li salva proprio adesso, non si scrive sopra.
    let scrittura = admin
      .from('products')
      .update(update)
      .eq('id', scheda.product_id)
      .eq('seller_id', scheda.seller_id)
      .eq('status', 'draft');
    for (const campo of ['name', 'description', 'category_id'] as const) {
      if (!(campo in update)) continue;
      const letto = attuale[campo];
      scrittura = letto === null || letto === undefined ? scrittura.is(campo, null) : scrittura.eq(campo, letto);
    }
    const { data: aggiornato, error: erroreAggiornamento } = await scrittura.select('id').maybeSingle();
    if (!erroreAggiornamento && !aggiornato) {
      // Fra la lettura e la scrittura il negozio ha pubblicato, nascosto o modificato il prodotto.
      await rimettiInAttesa('cambiato-nel-frattempo');
      return ApiErrors.conflict('Il negozio ha appena modificato, pubblicato o nascosto questo prodotto: la scheda non si applica sopra il suo lavoro. Ricarica la pagina e guarda di nuovo.');
    }
    if (erroreAggiornamento) {
      await rimettiInAttesa('aggiornamento');
      logger.error('[admin-schede-dalle-foto] bozza non aggiornata', { id, code: erroreAggiornamento.code ?? null, message: erroreAggiornamento.message });
      const esito = erroreDiSalvataggio(erroreAggiornamento);
      return esito.tipo === 'regola' ? ApiErrors.invalidRequest(esito.messaggio) : ApiErrors.unavailable(esito.messaggio);
    }

    // In vetrina da sola, se la scheda è completa per la vendita. È una seconda scrittura apposta: se il database la
    // rifiuta (un alimento senza allergeni, un prodotto tolto dallo staff) il testo approvato resta nella bozza, e il
    // negozio sa cosa manca. Stessa guardia di prima: ancora bozza, e i campi appena scritti ancora quelli.
    let perVendere = [
      ...daCompletareDopoLaModifica({ prima: attuale, update: { ...update, status: 'available' }, categories: categorie }).mancanti,
      // I pezzi: con disponibilità 0 andrebbe in vetrina «Esaurito» (collaudo del 9/12 sera).
      ...mancaPerLaVetrina(attuale),
      ...sottocategoriaDegliAlimenti(categorie, 'category_id' in update ? update.category_id : attuale.category_id),
    ];
    let pubblicato = false;
    /** Perché resta bozza, detto al negozio: la frase dopo «Dalle tue foto abbiamo preparato la scheda di «…».». */
    let perchéBozza = perVendere.length > 0 || problemi.length > 0 ? perchéResta(perVendere, problemi) : '';
    if (problemi.length > 0) perVendere = [...perVendere, ...problemi.map(fraseDelProblema)];
    if (perVendere.length === 0) {
      let pubblica = admin
        .from('products')
        .update({ status: 'available' })
        .eq('id', scheda.product_id)
        .eq('seller_id', scheda.seller_id)
        .eq('status', 'draft');
      for (const campo of ['name', 'description', 'category_id'] as const) {
        if (!(campo in update)) continue;
        const scritto = update[campo];
        pubblica = scritto === null || scritto === undefined ? pubblica.is(campo, null) : pubblica.eq(campo, scritto as string);
      }
      const { data: inVetrina, error: errorePubblica } = await pubblica.select('id').maybeSingle();
      if (errorePubblica) {
        const rifiuto = erroreDiSalvataggio(errorePubblica);
        logger.warn('[admin-schede-dalle-foto] scheda scritta, ma non messa in vetrina', {
          id, code: errorePubblica.code ?? null, message: errorePubblica.message,
        });
        perVendere = [rifiuto.tipo === 'regola' ? rifiuto.messaggio : 'non è entrata in vetrina per un guasto passeggero'];
        perchéBozza = rifiuto.tipo === 'regola'
          ? `Per metterla in vetrina c'è ancora una cosa da sistemare: ${rifiuto.messaggio}`
          : 'Non siamo riusciti a metterla in vetrina adesso: controllala e pubblicala tu dal tuo pannello.';
      } else if (inVetrina) {
        pubblicato = true;
      } else {
        // Il negozio l'ha toccata proprio adesso: resta com'è lui l'ha lasciata.
        perVendere = ['il negozio l\'ha appena modificata'];
        perchéBozza = 'L\'hai appena modificata tu, quindi resta in bozza: pubblicala quando è pronta.';
      }
    }

    const voce = tracciaDellaModifica({
      prodottoId: scheda.product_id,
      attoreId: user.id,
      origine: 'ad-schede-dalle-foto',
      prima: attuale as unknown as Record<string, unknown>,
      dopo: { ...(update as Record<string, unknown>), ...(pubblicato ? { status: 'available' } : {}) },
      campiDallAi: Object.keys(update),
    });
    if (voce) await writeAudit(voce);

    const nomeFinale = typeof update.name === 'string' ? update.name : attuale.name;
    // «I clienti la vedono già» solo se il database mette il negozio in vetrina: un negozio in prova o in verifica
    // vende, ma il pubblico non lo vede (collaudo del 9/12 sera). Se non lo so, non lo prometto.
    const visibileAiClienti = pubblicato ? await negozioVisibile(admin, scheda.seller_id) : false;
    const avvisato = await avvisaIlNegozio(
      admin,
      scheda,
      pubblicato
        ? visibileAiClienti === true
          ? {
              title: 'Il tuo prodotto è in vetrina',
              body: `Dalle tue foto abbiamo preparato la scheda di «${nomeCorto(nomeFinale)}» e l'abbiamo messa in vetrina: i clienti la vedono già. Se vuoi cambiare qualcosa, aprila dal tuo pannello.`,
            }
          : {
              title: 'Il tuo prodotto è in vendita',
              body: `Dalle tue foto abbiamo preparato la scheda di «${nomeCorto(nomeFinale)}» e l'abbiamo messa in vendita nel tuo negozio.${
                visibileAiClienti === false ? ' I clienti la vedranno quando il tuo negozio sarà online.' : ''
              } Se vuoi cambiare qualcosa, aprila dal tuo pannello.`,
            }
        : {
            title: 'La scheda del tuo prodotto è pronta',
            body: `Dalle tue foto abbiamo preparato la scheda di «${nomeCorto(nomeFinale)}». ${perchéBozza}`,
          },
    );

    return apiSuccess({
      id,
      stato: 'approvata' as const,
      changed,
      rifiutati,
      tenuti,
      pubblicato,
      visibileAiClienti,
      perVendere,
      negozioAvvisato: avvisato,
    });
  },
);
