/**
 * 31/10/2026 — CHI RESTA FUORI DAL RIPENSAMENTO.
 *
 * Il Codice del Consumo esclude dal recesso i beni che si deteriorano in fretta
 * (art. 59 lett. d) e quelli fatti su misura o su ordinazione (lett. c). Scelta
 * di Nicola del 31/10 (fatto `legale.recesso-esclusi`): il negozio segna il
 * prodotto nel modulo (`products.non_recedibile`, migrazione 180) e la richiesta
 * di reso per «Cambio idea» su quel prodotto si rifiuta con un messaggio chiaro.
 * Difetto, articolo sbagliato o non conforme restano sempre ammessi: la garanzia
 * legale non dipende da qui.
 *
 * Esempio: una cliente compra una torta da Pane Quotidiano e il giorno dopo
 * chiede il reso con motivo «Cambio idea». Prima la rotta lo accettava e il
 * forno doveva rifiutarlo a mano, contro la promessa scritta sul sito.
 */

import { CATEGORIE_DEPERIBILI } from '@/lib/ordini/recesso-per-categoria';

/** Il motivo di reso che vuol dire «ci ho ripensato» (lo stesso di `returns.reason`). */
export const MOTIVO_RIPENSAMENTO = 'CHANGED_MIND' as const;

/**
 * Perché il prodotto è escluso: `deperibile` lo dice il dato (la categoria dei freschi o la
 * conservazione in frigorifero), `dichiarato` lo dice il negozio con la spunta, su un alimento.
 */
export type MotivoDellEsclusione = 'deperibile' | 'dichiarato';

export type ProdottoPerIlRecesso = {
  name?: string | null;
  non_recedibile?: boolean | null;
  motivo_esclusione?: MotivoDellEsclusione;
};

/**
 * 28/11/2026 (R13-002, onda 3) — LA SPUNTA DEL NEGOZIO VALE SOLO SUGLI ALIMENTI.
 *
 * La spunta «Escluso dal recesso» era un interruttore libero: una merceria poteva spuntarla su un
 * maglione da 60 €, e al ripensamento il sito rifiutava il reso scrivendo a nome di MyCity che il
 * maglione «è fresco» e che la legge lo esclude. Il fatto firmato `legale.recesso-esclusi` esclude
 * solo i freschi che si deteriorano in fretta e quello che si prepara su ordinazione: «su tutto il
 * resto il recesso resta di 14 giorni». Da qui la spunta vale solo per un prodotto della categoria
 * Alimentari (o di una sua sottocategoria, o di una categoria con l'obbligo degli allergeni,
 * migrazione 363): una torta su ordinazione, una pasta fresca fuori dalle sottocategorie dei freschi.
 * Su ogni altro prodotto non si mette (modulo, porta del venditore, database: migrazione
 * onda3_R13_1) e, se c'è da prima, non toglie il recesso: il reso nasce e decide il negozio.
 */
export const ESCLUSIONE_SOLO_PER_GLI_ALIMENTI =
  'Si può escludere dal recesso solo un alimento fresco o preparato su ordinazione (categoria Alimentari): per gli altri prodotti il cliente ha 14 giorni per ripensarci.';

/** Una categoria come la legge il recesso: la colonna dell'obbligo può mancare (prima della 363). */
export type CategoriaDelRecesso = {
  id: string;
  slug: string;
  parent_id: string | null;
  richiede_dichiarazioni_alimentari?: boolean | null;
};

/** La categoria (o uno dei suoi padri) è degli alimenti? Senza categoria: no. */
export function categoriaAlimentare(categorie: readonly CategoriaDelRecesso[], categoryId: unknown): boolean {
  if (typeof categoryId !== 'string') return false;
  const perId = new Map(categorie.map((c) => [c.id, c]));
  const visti = new Set<string>();
  let cur = perId.get(categoryId);
  // Con un tetto e i già visti: un cerchio nei dati (A dentro B dentro A) non fa girare per sempre.
  while (cur && !visti.has(cur.id) && visti.size < 20) {
    visti.add(cur.id);
    if (cur.richiede_dichiarazioni_alimentari === true || cur.slug === 'alimentari' || CATEGORIE_DEPERIBILI.has(cur.slug)) {
      return true;
    }
    cur = cur.parent_id ? perId.get(cur.parent_id) : undefined;
  }
  return false;
}

/**
 * Le esclusioni che il sito applica davvero, prodotto per prodotto, col loro motivo:
 * ① il dato dice fresco (categoria dei freschi o frigorifero) → `deperibile`;
 * ② il negozio l'ha spuntato su un alimento → `dichiarato`;
 * ③ la spunta su un prodotto che non è un alimento (o senza categoria) non conta: recedibile.
 * `dalDato` è la regola unica dei freschi (`segnaIDeperibili`, lib/ordini/recesso-per-categoria.ts)
 * applicata agli stessi prodotti con la spunta tolta, nello stesso ordine: la passa chi legge i dati.
 */
export function esclusioniDaApplicare<P extends ProdottoPerIlRecesso & { category_id?: unknown }>(
  prodotti: P[],
  dalDato: ReadonlyArray<{ non_recedibile?: boolean | null }>,
  categorie: readonly CategoriaDelRecesso[],
): P[] {
  return prodotti.map((p, i) => {
    if (dalDato[i]?.non_recedibile === true) return { ...p, non_recedibile: true, motivo_esclusione: 'deperibile' as const };
    if (p.non_recedibile === true && categoriaAlimentare(categorie, p.category_id)) {
      return { ...p, motivo_esclusione: 'dichiarato' as const };
    }
    return { ...p, non_recedibile: false, motivo_esclusione: undefined };
  });
}

export function esclusoDalRecesso(prodotto: ProdottoPerIlRecesso | null | undefined): boolean {
  return prodotto?.non_recedibile === true;
}

/**
 * 28/11/2026 (R13-021, onda 3) — IL PRODOTTO COM'ERA QUANDO IL CLIENTE L'HA COMPRATO.
 *
 * La rotta leggeva l'esclusione com'è adesso: il negozio accendeva la spunta dopo qualche vendita
 * (o spostava il prodotto fra i freschi, o lo segnava «Frigorifero»), e anche chi aveva comprato
 * quando la scheda prometteva i 14 giorni si vedeva rifiutare il ripensamento. Il database segna
 * quando è cambiato l'ultima volta ciò che decide il recesso (`recesso_cambiato_il`, migrazione
 * onda3_R13_1): se è dopo la nascita dell'ordine, per quell'ordine il prodotto non ha esclusioni
 * (né spunta, né categoria, né conservazione) e il reso lo decide il negozio. Senza la data (prima
 * della migrazione) o senza la nascita dell'ordine il prodotto resta com'è.
 */
export function comeAllAcquisto<P extends ProdottoPerIlRecesso & { category_id?: unknown; attributes?: unknown; recesso_cambiato_il?: unknown }>(
  prodotti: P[],
  ordineNatoIl: string | null | undefined,
): P[] {
  const nato = typeof ordineNatoIl === 'string' ? Date.parse(ordineNatoIl) : NaN;
  if (!Number.isFinite(nato)) return prodotti;
  return prodotti.map((p) => {
    const cambiato = typeof p.recesso_cambiato_il === 'string' ? Date.parse(p.recesso_cambiato_il) : NaN;
    return Number.isFinite(cambiato) && cambiato > nato
      ? { ...p, non_recedibile: false, category_id: null, attributes: null }
      : p;
  });
}

/**
 * Il messaggio con cui si rifiuta la richiesta, oppure `null` se si puo' fare.
 * Si rifiuta solo il ripensamento, e solo se TUTTI i prodotti della richiesta
 * sono esclusi: la richiesta su una riga sola (la torta) si rifiuta; quella su
 * tutto l'ordine con dentro anche il miele no, perche' il miele il recesso ce
 * l'ha. In quel caso gli esclusi finiscono nella nota per il negozio
 * (`notaDegliEsclusi`) e il rimborso li lascia fuori: l'importo lo sceglie il
 * negozio quando decide il reso.
 */
export function rifiutoDelRecesso(motivo: string, prodotti: ProdottoPerIlRecesso[]): string | null {
  if (motivo !== MOTIVO_RIPENSAMENTO) return null;
  const esclusi = prodotti.filter(esclusoDalRecesso);
  if (esclusi.length === 0 || esclusi.length < prodotti.length) return null;
  const quali = elencoDeiNomi(esclusi);
  const uno = esclusi.length === 1;
  const chi = uno ? `Questo prodotto${quali} è escluso` : `Questi prodotti${quali} sono esclusi`;
  // R13-002 — Il perché nasce dal motivo: «si deteriora in fretta» solo se lo dice il dato; se l'ha
  // segnato il negozio, lo si dice a nome suo. Mai «è fresco» per un prodotto che il sito non sa fresco.
  const perche = esclusi.every((p) => p.motivo_esclusione === 'deperibile')
    ? (uno ? 'si deteriora in fretta' : 'si deteriorano in fretta')
    : (uno
      ? 'il negozio lo indica come alimento fresco o preparato su ordinazione'
      : 'il negozio li indica come alimenti freschi o preparati su ordinazione');
  return `${chi} dal recesso: ${perche}, e per questi prodotti la legge esclude il reso per «Cambio idea» (art. 59 del Codice del Consumo). Se è arrivato difettoso o sbagliato, scegli quel motivo: la garanzia vale sempre.`;
}

/**
 * Il ripensamento su un ordine misto passa, ma il negozio deve sapere cosa NON
 * rimborsare: la riga da aggiungere alle note del reso, oppure `null`.
 * Esempio: torta (esclusa) + miele per «Cambio idea» → il reso nasce, e la nota
 * dice che la torta resta fuori dal rimborso.
 */
export function notaDegliEsclusi(motivo: string, prodotti: ProdottoPerIlRecesso[]): string | null {
  if (motivo !== MOTIVO_RIPENSAMENTO) return null;
  const esclusi = prodotti.filter(esclusoDalRecesso);
  if (esclusi.length === 0 || esclusi.length === prodotti.length) return null;
  const nomi = [...new Set(esclusi.map((p) => (p.name ?? '').trim()).filter(Boolean))];
  return `Esclusi dal recesso (art. 59 Cod. Cons.), da non rimborsare per «Cambio idea»: ${nomi.length > 0 ? nomi.join(', ') : 'alcuni prodotti dell\'ordine'}.`;
}

/** Una riga d'ordine come la legge la rotta dei resi. */
export type RigaPerIlRecesso = { product_id?: string | null; product_name?: string | null };

/**
 * 31/10/2026 (collaudo) — UN PRODOTTO TOLTO DAL CATALOGO NON CONTA COME ESCLUSO.
 * Un prodotto per ogni riga dell'ordine, non per ogni prodotto trovato. Se il
 * prodotto della riga non c'e' piu' (tolto dal catalogo: `product_id` NULL, o
 * la riga di `products` cancellata) l'esclusione non si puo' leggere, e la riga
 * vale come recedibile: il recesso e' la regola, l'esclusione l'eccezione che
 * il negozio deve aver segnato.
 * Esempio: torta (esclusa) + miele tolto dal catalogo, «Cambio idea» su tutto
 * l'ordine. Prima il miele spariva dal conto, restava solo la torta, e il reso
 * si rifiutava intero; ora il miele conta, il reso nasce, la torta resta fuori.
 */
export function prodottiDelleRighe(
  righe: RigaPerIlRecesso[],
  prodotti: Array<ProdottoPerIlRecesso & { id?: string | null }>,
): ProdottoPerIlRecesso[] {
  const perId = new Map(prodotti.filter((p) => typeof p.id === 'string').map((p) => [p.id as string, p]));
  return righe.map((r) => {
    const trovato = typeof r.product_id === 'string' ? perId.get(r.product_id) : undefined;
    return trovato ?? { name: r.product_name ?? null, non_recedibile: false };
  });
}

/**
 * La banca dati sa gia' dire «escluso dal recesso»? Si guarda una riga di
 * `products` letta con `*`: prima della migrazione 180 la colonna non c'e'.
 * Senza riga non si sa, e si risponde no: meglio non offrire la spunta che
 * offrirla e far fallire il salvataggio (PostgREST rifiuta la colonna, PGRST204).
 */
export function colonnaDelRecessoPresente(riga: unknown): boolean {
  return !!riga && typeof riga === 'object' && 'non_recedibile' in riga;
}

function elencoDeiNomi(prodotti: ProdottoPerIlRecesso[]): string {
  const nomi = [...new Set(prodotti.map((p) => (p.name ?? '').trim()).filter(Boolean))];
  return nomi.length > 0 ? ` (${nomi.join(', ')})` : '';
}
