import { formatPrice } from '@/lib/format';
import { categoriaDellaProposta, messaggioDichiarazioniProtette, resolveAiPatch, type CategoryRow } from '@/lib/products/aiPatch';
import { SCEGLI_LA_SOTTOCATEGORIA, soloSullaRadiceDegliAlimentari } from '@/lib/ordini/recesso-per-categoria';
import type { ProductRow } from '@/lib/products/aiSnapshot';
import { categoriaAlimentare, daCompletareDopoLaModifica, messaggioDaCompletare } from '@/lib/products/prontoPerLaVendita';
import {
  controllaLaScheda,
  controllaNelNegozio,
  fraseDelProblema,
  testiDelProdotto,
  type ProblemaDellaScheda,
  type TestoDaControllare,
} from '@/lib/products/controllo-della-scheda';
import { findLabelForKey } from '@/lib/category-attributes';
import { corto, type CambioDelProdotto, type PropostaSalvata } from '@/lib/ad/richieste-dei-negozi';

/**
 * IL LAVORO DELL'AD, CALCOLATO UNA VOLTA SOLA — 9/12/2026 (lib/ad/richieste-dei-negozi.ts).
 *
 * Tre posti leggono la proposta dell'AD: la porta dell'AD quando la riceve, la pagina di Admin che la mostra a Nicola
 * e l'approvazione che la scrive. Se ognuno facesse il suo conto, Nicola approverebbe una cosa e in vetrina ne
 * entrerebbe un'altra. Qui c'è il conto unico, sopra `resolveAiPatch`: le stesse regole delle proposte
 * dell'assistente (dichiarazioni fuori, banda del prezzo, categoria vera, disponibilità ignorata sui prodotti con
 * varianti) e lo stesso controllo «la scheda resta vendibile» del modulo del prodotto.
 */

export type ProdottoDelNegozio = ProductRow & {
  seller_id: string;
  /** 'prodotto' o 'servizio': un servizio non ha disponibilità (lib/products/schema.ts). */
  tipo?: string | null;
  /** Tolto dalla vetrina dallo staff dopo una segnalazione accolta (migrazione 999k): lo rimette solo lo staff. */
  tolto_dallo_staff_at?: string | null;
};

export type CambioLeggibile = { campo: string; prima: string; dopo: string };

export type VoceDelPiano = {
  productId: string;
  nome: string;
  /** Le colonne da scrivere su `products`, solo quelle che cambiano davvero. */
  update: Record<string, unknown>;
  cambi: CambioLeggibile[];
  problemi: string[];
};

export type PianoDelLavoro = {
  prodotti: VoceDelPiano[];
  negozio: { update: { store_description: string } | null; cambi: CambioLeggibile[] };
  /** Tutti i problemi, col nome del prodotto davanti: una proposta con problemi non si salva e non si approva. */
  problemi: string[];
  /** Vero se il lavoro non cambia niente nella vetrina (una risposta e basta). */
  soloRisposta: boolean;
};

/** Le colonne di `products` di cui serve il valore di adesso, oltre a quelle di `PRODUCT_SNAPSHOT_COLS`. */
export const COLONNE_CONFRONTO = ['name', 'description', 'price', 'unit', 'stock', 'category_id', 'tags', 'status'] as const;

const STATO_LEGGIBILE: Record<string, string> = {
  available: 'in vetrina',
  draft: 'nascosto',
  sold: 'esaurito',
  pending_approval: 'in attesa di approvazione',
};

function categoriaLeggibile(categorie: CategoryRow[], id: unknown): string {
  const c = categorie.find((x) => x.id === id);
  if (!c) return 'nessuna';
  const padre = c.parent_id ? categorie.find((x) => x.id === c.parent_id) : undefined;
  return padre ? `${padre.name} › ${c.name}` : c.name;
}

/** Un valore di una colonna, come lo legge una persona. */
export function valoreLeggibile(colonna: string, valore: unknown, categorie: CategoryRow[]): string {
  if (colonna === 'price') return typeof valore === 'number' || typeof valore === 'string' ? formatPrice(Number(valore)) : 'nessuno';
  if (colonna === 'stock') return valore === null || valore === undefined ? 'illimitata' : String(valore);
  if (colonna === 'status') return STATO_LEGGIBILE[String(valore)] ?? String(valore ?? '');
  if (colonna === 'category_id') return categoriaLeggibile(categorie, valore);
  if (colonna === 'tags') return Array.isArray(valore) && valore.length > 0 ? valore.map(String).join(', ') : 'nessuna';
  if (typeof valore === 'string') return valore.trim() ? corto(valore, colonna === 'description' ? 400 : 120) : 'vuota';
  return valore === null || valore === undefined ? 'vuoto' : String(valore);
}

const ETICHETTA: Record<string, string> = {
  name: 'Nome',
  description: 'Descrizione',
  price: 'Prezzo',
  unit: 'Unità del prezzo',
  stock: 'Disponibilità',
  category_id: 'Categoria',
  tags: 'Parole chiave',
  status: 'Stato',
  store_description: 'Descrizione del negozio',
};

export function etichetta(colonna: string): string {
  return ETICHETTA[colonna] ?? colonna;
}

/** Due valori uguali per la vetrina: «4» e 4, due liste con le stesse voci nello stesso ordine. */
export function stessoValore(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  // Nessuna parola chiave e una lista vuota sono la stessa vetrina.
  const vuoto = (v: unknown) => v === null || v === undefined || (Array.isArray(v) && v.length === 0);
  if (vuoto(a) && vuoto(b)) return true;
  if (typeof a === 'number' || typeof b === 'number') return Number(a) === Number(b) && a !== null && b !== null;
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** Il campo che l'AD può chiedere → la colonna di products che lo porta (come lo legge resolveAiPatch). */
const COLONNA_DEL_CAMPO: Record<keyof CambioDelProdotto, string> = {
  name: 'name',
  description: 'description',
  price: 'price',
  unit: 'unit',
  stock: 'stock',
  unlimited_stock: 'stock',
  category_slug: 'category_id',
  subcategory_name: 'category_id',
  tags: 'tags',
  status: 'status',
};

export function pianoDelLavoro(opts: {
  proposta: PropostaSalvata;
  sellerId: string;
  prodotti: ProdottoDelNegozio[];
  categorie: CategoryRow[];
  descrizioneNegozio: string | null;
  /** Quello che ha scritto il negozio nella richiesta: una promessa che chiede lui («scrivi che è senza glutine») è sua. */
  testoDelNegozio?: string | null;
}): PianoDelLavoro {
  const { proposta, sellerId, categorie } = opts;
  const voci: VoceDelPiano[] = proposta.prodotti.map(({ product_id, cambia }) => {
    const attuale = opts.prodotti.find((p) => p.id === product_id);
    if (!attuale || attuale.seller_id !== sellerId) {
      return { productId: product_id, nome: 'prodotto sconosciuto', update: {}, cambi: [], problemi: ['il prodotto non è di questo negozio, o non c\'è più'] };
    }
    const nome = (attuale.name ?? '').trim() || 'senza nome';
    const { update: tutto, protetti, rifiutati } = resolveAiPatch({
      patch: cambia,
      current: { attributes: attuale.attributes ?? null, category_id: attuale.category_id, has_variants: attuale.has_variants, price: attuale.price },
      categories: categorie,
    });
    const problemi: string[] = [
      ...(protetti.length > 0 ? [messaggioDichiarazioniProtette(protetti)] : []),
      ...rifiutati.map((r) => r.motivo),
    ];
    // Ogni campo chiesto deve arrivare in una colonna, o diventare un problema: resolveAiPatch certi campi li scarta
    // da sé senza dirlo (la disponibilità di un prodotto a varianti, una sottocategoria che non c'è). Se passassero
    // zitti, Nicola vedrebbe solo il resto e il negozio leggerebbe «fatto» anche per quello che non entra.
    for (const campo of Object.keys(cambia) as Array<keyof typeof cambia>) {
      if (cambia[campo] === undefined) continue;
      // La categoria si guarda da sola, qui sotto: due campi finiscono nella stessa colonna.
      if (campo === 'category_slug' || campo === 'subcategory_name') continue;
      const colonna = COLONNA_DEL_CAMPO[campo];
      if (colonna in tutto || rifiutati.some((r) => r.campo === colonna)) continue;
      const motivo =
        colonna === 'stock' && attuale.has_variants
          ? 'ha le varianti: la disponibilità si cambia variante per variante, dal modulo del prodotto'
          : `«${etichetta(colonna)}» non entrerebbe così`;
      if (!problemi.includes(motivo)) problemi.push(motivo);
    }
    // Un servizio non ha disponibilità: il modulo del negozio la lascia vuota, e qui non si inventa.
    if (attuale.tipo === 'servizio' && (cambia.stock !== undefined || cambia.unlimited_stock)) {
      problemi.push('è un servizio: la disponibilità non si usa');
    }
    // Parole chiave che dopo la pulizia restano vuote: cancellerebbero quelle del negozio senza che l'AD lo volesse.
    if (Array.isArray(cambia.tags) && cambia.tags.length > 0 && Array.isArray(tutto.tags) && tutto.tags.length === 0) {
      problemi.push('le parole chiave proposte, dopo la pulizia, sono vuote: scrivine di vere o togli il campo');
    }
    // La categoria si legge come all'approvazione (categoriaDellaProposta): slug della principale + nome della
    // sottocategoria. Ogni esito che non porta in vetrina quello che l'AD ha chiesto diventa un problema col motivo.
    if (cambia.subcategory_name !== undefined && !cambia.category_slug) {
      problemi.push('la sottocategoria va mandata insieme alla sua categoria principale (category_slug)');
    } else if (cambia.category_slug) {
      const esito = categoriaDellaProposta(categorie, cambia.category_slug, cambia.subcategory_name, attuale.category_id);
      if (esito === null) {
        problemi.push(`la categoria «${cambia.category_slug}» non c'è: usa lo slug di una categoria principale`);
      } else if ('nota' in esito && esito.nota) {
        problemi.push(`la sottocategoria «${String(cambia.subcategory_name ?? '').trim()}» non c'è in quella categoria: scegline una dell'elenco`);
      }
      // «motivo» è già fra i rifiutati; «tenuta» vuol dire che il prodotto è già in quella categoria: niente da fare.
    }
    // Solo quello che cambia davvero: «metti 3,50» su un prodotto già a 3,50 non è un lavoro da approvare.
    const update: Record<string, unknown> = {};
    const cambi: CambioLeggibile[] = [];
    for (const [colonna, dopo] of Object.entries(tutto)) {
      const prima = (attuale as unknown as Record<string, unknown>)[colonna];
      if (stessoValore(prima, dopo)) continue;
      update[colonna] = dopo;
      cambi.push({ campo: etichetta(colonna), prima: valoreLeggibile(colonna, prima, categorie), dopo: valoreLeggibile(colonna, dopo, categorie) });
    }
    // Il prezzo pieno barrato è del negozio, e il database vuole che resti sopra il prezzo: un prezzo nuovo più alto
    // cadrebbe all'«Approva» con un errore che Nicola non capisce. Si ferma qui, col motivo.
    if ('price' in update && attuale.compare_at_price != null && Number(update.price) > Number(attuale.compare_at_price)) {
      problemi.push(
        `il prezzo nuovo supera il prezzo pieno barrato (${formatPrice(Number(attuale.compare_at_price))}): lo sconto lo cambia il negozio dai suoi prodotti`,
      );
    }
    // Tolto dallo staff dopo una segnalazione accolta: il database rifiuta «in vetrina» per chiunque (999k), e lo rimette
    // solo la scheda dello staff in Admin, che toglie il segno nella stessa scrittura. Qui si ferma, col motivo.
    if (attuale.tolto_dallo_staff_at && update.status === 'available') {
      problemi.push("è stato tolto dalla vetrina dallo staff dopo una segnalazione accolta: si rimette in vendita solo dalla scheda del prodotto in Admin, non da qui");
    }
    // CUC-R04-001, come nel salvataggio del negozio e nell'Admin: la sola radice «Alimentari» non dice se il prodotto è
    // fresco ed escluso dal recesso. Non ci si sposta un prodotto, e non ci si mette in vetrina.
    const categoriaDopo = 'category_id' in update ? update.category_id : attuale.category_id;
    if (soloSullaRadiceDegliAlimentari(categorie, categoriaDopo) && ('category_id' in update || update.status === 'available')) {
      problemi.push(`${SCEGLI_LA_SOTTOCATEGORIA} Manda anche subcategory_name.`);
    }
    // Senza pezzi un prodotto messo in vendita andrebbe in vetrina «Esaurito» (collaudo del 9/12 sera): la vetrina
    // automatica delle foto lo tiene in bozza, e qui si ferma col motivo.
    const finaleDelProdotto = { ...attuale, ...update } as ProdottoDelNegozio & Record<string, unknown>;
    if (update.status === 'available' && !finaleDelProdotto.has_variants && typeof finaleDelProdotto.stock === 'number' && finaleDelProdotto.stock <= 0) {
      problemi.push('senza pezzi andrebbe in vetrina «Esaurito»: manda anche quanti pezzi ha il negozio (stock)');
    }
    // Il controllo della scheda (9/12 sera, lib/products/controllo-della-scheda.ts). Si guardano i campi che il lavoro
    // cambia; se il lavoro mette il prodotto in vendita, il prodotto intero, perché va davanti ai clienti per noi.
    // Cosa ferma (collaudo del 9/12 sera): un problema dell'AD sempre; uno nato da quello che ha scritto il negozio solo
    // se alla fine il prodotto è in vendita. Su una bozza resta del negozio, e lo vede quando la pubblica.
    if (cambi.length > 0) {
      const mettiInVendita = update.status === 'available';
      const finale = finaleDelProdotto;
      const fermaQui = (p: ProblemaDellaScheda) => p.colpa === 'ad' || finale.status === 'available';
      const testi: TestoDaControllare[] = testiDelProdotto({
        prodotto: finale,
        campiDellAd: new Set(Object.keys(update)),
        attributiPrima: attuale.attributes,
        etichetta: findLabelForKey,
      }).filter((x) => mettiInVendita || x.dellAd);
      const prezzo = 'price' in update ? Number(update.price) : mettiInVendita ? Number(attuale.price) : null;
      const pezzi = 'stock' in update ? (update.stock as number | null) : mettiInVendita ? attuale.stock : null;
      const trovati = controllaLaScheda({
        testi,
        scrittoDalNegozio: [
          opts.testoDelNegozio ?? '',
          attuale.name ?? '',
          attuale.description ?? '',
          ...(Array.isArray(attuale.tags) ? attuale.tags.map(String) : []),
          ...Object.values((attuale.attributes ?? {}) as Record<string, unknown>).map(String),
        ],
        alimento: categoriaAlimentare(categorie, (finale.category_id as string | null | undefined) ?? null),
        prezzo: { valore: prezzo, dellAd: 'price' in update, unita: (finale.unit as string | null | undefined) ?? null },
        pezzi: { valore: pezzi, dellAd: 'stock' in update },
      });
      // I controlli del prodotto nel suo negozio (10/12): la categoria di cibo e gli allergeni evidenti. Fermano una
      // categoria scelta dall'AD, o un lavoro che mette il prodotto in vendita: lì va davanti ai clienti per noi. Su un
      // prodotto già in vendita il resto era già così, e un cambio di prezzo non si blocca per quello. Prezzo e doppioni
      // no: qui il negozio ha chiesto lui il cambio, e li ha davanti.
      const nelNegozio = controllaNelNegozio({
        prodotto: { ...finale, id: product_id },
        alimento: categoriaAlimentare(categorie, (finale.category_id as string | null | undefined) ?? null),
        categoriaDellAd: 'category_id' in update,
      }).filter((p) => p.colpa === 'ad' || mettiInVendita);
      for (const p of [...trovati.filter(fermaQui), ...nelNegozio]) problemi.push(`il controllo della scheda ha trovato ${fraseDelProblema(p)}`);
    }
    if (cambi.length === 0 && problemi.length === 0) problemi.push('la modifica non cambia niente: il prodotto è già così');
    if (cambi.length > 0) {
      const { mancanti, categoriaNuova } = daCompletareDopoLaModifica({ prima: attuale, update, categories: categorie });
      if (mancanti.length > 0) problemi.push(messaggioDaCompletare(mancanti, categoriaNuova));
    }
    return { productId: product_id, nome, update, cambi, problemi };
  });

  const nuova = proposta.negozio?.store_description?.trim();
  const negozio: PianoDelLavoro['negozio'] =
    nuova && !stessoValore((opts.descrizioneNegozio ?? '').trim(), nuova)
      ? {
          update: { store_description: nuova },
          cambi: [{ campo: etichetta('store_description'), prima: valoreLeggibile('description', opts.descrizioneNegozio ?? '', categorie), dopo: valoreLeggibile('description', nuova, categorie) }],
        }
      : { update: null, cambi: [] };

  // Anche la descrizione del negozio va davanti ai clienti: stesso controllo, senza le parole degli alimenti.
  const controlloNegozio = negozio.update
    ? controllaLaScheda({
        testi: [{ campo: 'descrizione del negozio', testo: negozio.update.store_description, dellAd: true }],
        scrittoDalNegozio: [opts.testoDelNegozio ?? '', opts.descrizioneNegozio ?? ''],
        alimento: false,
      })
    : [];
  const problemi = [
    ...voci.flatMap((v) => v.problemi.map((p) => `«${v.nome}»: ${p}`)),
    ...(nuova && !negozio.update ? ['la descrizione del negozio è già questa'] : []),
    // Solo i problemi dell'AD: «Bar Tabacchi» l'ha scritto il negozio, e una descrizione col suo nome si può riscrivere.
    ...controlloNegozio.filter((p) => p.colpa === 'ad').map((p) => `il controllo della scheda ha trovato ${fraseDelProblema(p)}`),
  ];
  return {
    prodotti: voci,
    negozio,
    problemi,
    soloRisposta: voci.every((v) => v.cambi.length === 0) && !negozio.update,
  };
}

/** Com'erano i campi che il lavoro cambia, quando l'AD l'ha proposto: all'approvazione si scrive solo se sono ancora così. */
export type Fotografia = {
  prodotti: Record<string, Record<string, unknown>>;
  negozio?: { store_description: string | null };
};

export function fotografiaDelPiano(piano: PianoDelLavoro, prodotti: ProdottoDelNegozio[], descrizioneNegozio: string | null): Fotografia {
  const foto: Fotografia = { prodotti: {} };
  for (const v of piano.prodotti) {
    const attuale = prodotti.find((p) => p.id === v.productId) as unknown as Record<string, unknown> | undefined;
    if (!attuale) continue;
    foto.prodotti[v.productId] = Object.fromEntries(Object.keys(v.update).map((c) => [c, attuale[c] ?? null]));
  }
  if (piano.negozio.update) foto.negozio = { store_description: descrizioneNegozio };
  return foto;
}

/** I campi che il negozio (o qualcun altro) ha cambiato dopo la proposta dell'AD: lì il lavoro non si scrive sopra. */
export function cambiatoNelFrattempo(
  piano: PianoDelLavoro,
  fotografia: Fotografia | null,
  prodotti: ProdottoDelNegozio[],
  descrizioneNegozio: string | null,
): string[] {
  if (!fotografia) return ['la proposta non ha la fotografia di partenza: rimandala all\'AD'];
  const cambiati: string[] = [];
  for (const v of piano.prodotti) {
    const attuale = prodotti.find((p) => p.id === v.productId) as unknown as Record<string, unknown> | undefined;
    const foto = fotografia.prodotti[v.productId];
    if (!attuale || !foto) continue;
    for (const colonna of Object.keys(v.update)) {
      if (!(colonna in foto) || !stessoValore(foto[colonna], attuale[colonna])) cambiati.push(`«${v.nome}»: ${etichetta(colonna).toLowerCase()}`);
    }
  }
  if (piano.negozio.update && (!fotografia.negozio || !stessoValore(fotografia.negozio.store_description ?? '', descrizioneNegozio ?? ''))) {
    cambiati.push('la descrizione del negozio');
  }
  return cambiati;
}

/** Una riga per ogni cambio, come la legge il negozio nella sua pagina: «Focaccia: prezzo 3,50 € → 4,00 €». */
export function righeDellEsito(piano: PianoDelLavoro, soloProdotti?: Set<string>, conNegozio = true): string[] {
  const righe: string[] = [];
  for (const v of piano.prodotti) {
    if (soloProdotti && !soloProdotti.has(v.productId)) continue;
    for (const c of v.cambi) {
      const breve = c.campo === 'Descrizione' ? 'descrizione riscritta' : `${c.campo.toLowerCase()} ${c.prima} → ${c.dopo}`;
      righe.push(`${v.nome}: ${breve}`);
    }
  }
  if (conNegozio && piano.negozio.update) righe.push('Descrizione del negozio riscritta');
  return righe;
}
