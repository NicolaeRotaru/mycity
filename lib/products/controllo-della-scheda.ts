import { attributoSpuntato } from '@/lib/category-attributes';
import { PEZZI_MASSIMI } from '@/lib/products/pezzi-massimi';

export { PEZZI_MASSIMI };

/**
 * IL CONTROLLO DELLA SCHEDA — 9/12/2026 sera. Nicola: «il controllo deve essere su tutto del singolo prodotto».
 *
 * Perché esiste. Al «sì» di Nicola il prodotto preparato dall'AD va in vendita da solo, e il filtro AI del sito
 * (lib/ai/moderation.ts) è spento: chiama un modello a pagamento, e Nicola non vuole pagare chiavi (usa il suo
 * abbonamento). Senza questo file Nicola sarebbe l'unico filtro fra un testo scritto da un'AI e i clienti.
 *
 * Cos'è. Un controllo fisso, senza AI e senza costi, sul prodotto INTERO come andrà davanti ai clienti: nome,
 * descrizione, parole chiave, caratteristiche, prezzo e pezzi. Cinque regole:
 *  · vietato   — prodotti che su MyCity non si vendono o che deve guardare una persona (armi, droghe, farmaci,
 *                tabacco, falsi, adulti). Vale per tutti i campi, chiunque li abbia scritti.
 *  · contatti  — telefoni, email, siti, profili social, IBAN dentro la scheda. Vale per tutti i campi.
 *  · promessa  — quello che l'AD non può controllare: «il più buono», «senza glutine», «bio», «senza conservanti»,
 *                «cura il…». Vale solo per i campi scritti dall'AD. Se la stessa frase l'ha scritta il negozio, è
 *                una sua dichiarazione e passa.
 *  · allergeni — allergeni e ingredienti in un alimento: li scrive solo il negozio (regola dell'AD). Solo nei
 *                campi dell'AD, e passa se il negozio ha scritto la stessa parola.
 *  · numeri    — prezzo sotto 10 centesimi (al pezzo, non al grammo) o sopra 10.000 €, più di 10.000 pezzi: quasi
 *                sempre un errore di battitura.
 *
 * Il 10/12 (Nicola: «fai le prime 5») si aggiunge `controllaNelNegozio`: guarda il prodotto dentro il suo negozio, e
 * ogni problema è una domanda per il negozio, mai una colpa dell'AD:
 *  · categoria — il nome dice un alimento («Gutturnio», «biscotti») ma la categoria non è di cibo: così allergeni e
 *                ingredienti non vengono chiesti.
 *  · allergene — un allergene evidente che manca fra quelli scritti dal negozio (il kefir senza il latte).
 *  · prezzo    — cinque volte più alto o più basso dei prodotti simili dello stesso negozio.
 *  · doppione  — lo stesso negozio ha già un prodotto con lo stesso nome.
 * Le foto doppie non stanno qui: si fermano quando il negozio le carica (components/seller/ProductImagesField.tsx).
 *
 * Ogni problema dice di chi è la colpa: `ad` se nasce da un testo dell'AD, `negozio` se nasce da quello che ha
 * scritto il negozio. Chi lo usa decide cosa fare: la porta dell'AD rifiuta i problemi dell'AD (l'AD riscrive
 * prima che arrivi a Nicola), l'«Approva» non mette in vendita da solo un prodotto con un problema qualsiasi.
 *
 * Il controllo è stretto apposta: nel dubbio segnala. Un falso allarme costa all'AD una riscrittura; un testo
 * sbagliato in vetrina costa un cliente ingannato a nome del negozio.
 */

export type RegolaDelControllo =
  | 'vietato'
  | 'contatti'
  | 'promessa'
  | 'allergeni'
  | 'numeri'
  // I controlli sul prodotto nel suo negozio (10/12, Nicola: «fai le prime 5»): fanno domande, non fermano l'AD.
  | 'categoria'
  | 'allergene'
  | 'prezzo'
  | 'doppione';

export type ProblemaDellaScheda = {
  campo: string;
  regola: RegolaDelControllo;
  /** La parola o il pezzo di testo trovato, come compare nella scheda. */
  trovato: string;
  colpa: 'ad' | 'negozio';
  /** Il perché detto per questo caso, quando quello generale della regola non basta («di solito contiene latte…»). */
  dettaglio?: string;
};

export type TestoDaControllare = {
  /** Come si chiama il campo per Nicola: «nome», «descrizione», «parole chiave», «Peso»… */
  campo: string;
  testo: string;
  /** Vero se questo testo l'ha scritto l'AD. */
  dellAd: boolean;
};

export const PERCHE: Record<RegolaDelControllo, string> = {
  vietato:
    'su MyCity non si vendono armi, farmaci, tabacco, droghe, falsi e articoli per adulti, quindi il prodotto non va in vendita da solo',
  contatti: 'i contatti fuori da MyCity non vanno nella scheda: il cliente compra e scrive dal sito',
  promessa: "è una promessa che l'AD non può controllare: la può scrivere solo il negozio",
  allergeni: 'allergeni e ingredienti li scrive solo il negozio, perché sono una sua dichiarazione',
  numeri: 'sembra un errore di battitura',
  categoria: 'sembra un alimento, ma la categoria non è di cibo: così allergeni e ingredienti non vengono chiesti',
  allergene: "di solito porta un allergene che fra quelli scritti non c'è: va controllato",
  prezzo: "è molto lontano dal prezzo degli altri prodotti simili del negozio: forse manca una virgola, o ce n'è una di troppo",
  doppione: "nel negozio c'è già un prodotto con questo nome: forse è lo stesso",
};

/** Minuscolo, senza accenti, apostrofi dritti, spazi singoli: il testo su cui cercano le regole. */
export function normalizza(testo: string): string {
  return testo
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’‘`´]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Le parole che vogliono dire un'altra cosa vicino a certe parole. `prima` guarda il testo subito prima della voce,
 * `dopo` quello subito dopo. Le hanno trovate i due collaudi del 9/12 sera su testi veri di dieci tipi di negozio:
 * «pistola per silicone», «pantalone a sigaretta», «color tabacco», «pelle ecologica», «noce moscata»…
 */
type Eccezione = { prima?: RegExp; dopo?: RegExp };
const ECCEZIONI: Readonly<Record<string, Eccezione>> = Object.freeze({
  // Anche con qualche parola in mezzo: «Pistola professionale per silicone», «Pistola in metallo per cartucce di
  // silicone» (collaudo del 10/12).
  'pistol*': {
    dopo: /^\s+(per|da|a|ad|termica|termiche|sparapunti|sparachiodi|incollatrice|graffatrice|silicone|colla|lavaggio|spruzzo|aria|soffiante|giocattolo|verniciatura)\b|^(\s+[a-z]+){1,4}\s+(per|da|di)\s+(cartucc[a-z]*\s+(di\s+)?)?(silicone|silicon[a-z]*|sigillant[a-z]*|colla|vernic[a-z]*|pittura|schiuma|aria|acqua|lavaggio|grasso|rivetti|chiodi|punti)\b/,
  },
  'fucil*': { dopo: /^\s+(affila[a-z]*|per affilare|da cucina|da macellaio)\b/ },
  'farmac*': { prima: /(porta|portapillole|borsa|borsello|astuccio|scatola|scatolina|contenitore|organizer|armadietto)\s*(per\s+(i\s+)?|dei\s+|da\s+)?$/ },
  'medicinal*': {
    prima: /(porta|astuccio|scatola|contenitore|organizer|armadietto|erbe|erba|piante|pianta|piantine)\s*(per\s+(i\s+)?|dei\s+|da\s+)?$/,
    dopo: /^\s+(da giardino|aromatic|in vaso)/,
  },
  'sigarett*': { prima: /((^|\s)a|pantalon[ei]|jeans|gonna|taglio|modello|linea)\s*$/ },
  // «sigar*» trova anche «sigaretta»: le stesse scuse del pantalone a sigaretta.
  'sigar*': { prima: /((^|\s)a|pantalon[ei]|jeans|gonna|taglio|modello|linea)\s*$/ },
  // Il colore anche senza «color»: «Borsa in pelle tabacco», «Giacca tabacco» (collaudo del 10/12).
  'tabacc*': {
    prima: /(color|colore|colori|tinta|tonalita|marrone|pelle|camoscio|cuoio|scamosciat[a-z]*|velluto|suede|giacca|giubbotto|cappotto|borsa|borsetta|zaino|cintura|scarpe|scarpa|stivali|stivaletti|mocassini|sneakers|portafoglio|pantalon[ei]|maglion[ei]|divano|poltrona)\s*$/,
    dopo: /^\s+(scuro|chiaro)\b/,
  },
  'replica': { prima: /(modellino|modello)\s*$/, dopo: /^\s+in scala\b/ },
  'imitazion*': { dopo: /^\s+(pelle|legno|marmo|pietra|cuoio|corno|osso|madreperla|tartaruga|pelliccia|coccodrillo|rettile|pitone|perla|perle)\b/ },
  'ecologic*': { prima: /(pelle|ecopelle|similpelle|pelliccia|cuoio)\s*$/ },
  'previen*': {
    dopo: /^\s+(la |il |lo |l'|i |le |gli )?(corrosione|ruggine|graffi|macchie|pieghe|cattivi odori|odori|muffa|calcare|umidita|scivolamenti|furti|ammaccature|urti)\b/,
  },
  'n. 1': { dopo: /^[,.]\d/ },
  'n.1': { dopo: /^[,.]\d/ },
  'numero 1': { dopo: /^[,.]\d/ },
  noce: { dopo: /^\s+(moscata|di cocco)\b/ },
  noci: { dopo: /^\s+(moscate|di cocco)\b/ },
  'garantit*': { dopo: /^\s+(dal|dalla|dai|per legge|di legge)\b/ },
});

/**
 * Una parola o una frase intera: non dentro un'altra parola («bio» non trova «biondo», «doc» non trova «doccia»).
 * Una voce che finisce con `*` è una radice: «dimagrant*» trova «dimagrante» e «dimagranti». Uno spazio nella voce
 * vale anche un trattino («gluten free» trova «gluten-free»). Una voce che finisce con l'apostrofo («cura l'») trova
 * la parola attaccata dopo.
 * Il confine a sinistra è un gruppo che si mangia il carattere prima, non un lookbehind: i Safari vecchi non lo
 * capiscono, e il sito non lo usa (tests/unit/s02-controllo-07.test.ts). La parola trovata è il gruppo 1.
 */
function trovaVoce(testo: string, voce: string, eccezione: Eccezione | undefined = ECCEZIONI[voce]): string | null {
  const radice = voce.endsWith('*');
  const pulita = radice ? voce.slice(0, -1) : voce;
  const corpo = escape(pulita).replace(/ /g, '[\\s-]+');
  const confineDopo = pulita.endsWith("'") ? '' : '(?![a-z0-9])';
  const re = new RegExp(`(?:^|[^a-z0-9])(${corpo}${radice ? '[a-z]*' : ''})${confineDopo}`, 'g');
  for (let m = re.exec(testo); m; m = re.exec(testo)) {
    const inizio = m.index + m[0].length - m[1].length;
    const fine = inizio + m[1].length;
    if (eccezione?.prima?.test(testo.slice(Math.max(0, inizio - 40), inizio))) continue;
    if (eccezione?.dopo?.test(testo.slice(fine, fine + 40))) continue;
    return m[1];
  }
  return null;
}

/** Prodotti che non si vendono su MyCity, o che deve guardare una persona prima della vetrina. */
export const VIETATI: readonly string[] = Object.freeze([
  // armi
  'arma da fuoco', 'armi da fuoco', 'munizion*', 'proiettil*', 'polvere da sparo', 'pistol*', 'fucil*', 'revolver',
  'tirapugni',
  // droghe («eroina» è anche la protagonista di un libro: tolta dopo il collaudo del 9/12)
  'cocaina', 'marijuana', 'hashish', 'cannabis', 'canapa light', 'cbd', 'thc', 'stupefacent*',
  // farmaci (la vendita a distanza è delle farmacie autorizzate). «Con ricetta» da sola era la ricetta della nonna.
  'farmac*', 'medicinal*', 'antibiotic*', 'ricetta medica', 'su ricetta', 'con obbligo di ricetta',
  // tabacco e sigarette elettroniche (vendita a distanza vietata)
  'sigarett*', 'sigar*', 'tabacc*', 'svapo', 'e-cig', 'nicotina',
  // falsi («tarocco» è anche un'arancia: resta «taroccato»)
  'replica', 'repliche', 'imitazion*', "falso d'autore", 'taroccat*', 'contraffatt*',
  // adulti («per adulti» da sola era la taglia di una bici o un puzzle)
  'sex toy', 'vibrator*', 'erotic*', 'porno*', 'solo per adulti', 'vietato ai minori', 'vietata ai minori',
]);

/** Promesse che solo chi vende può fare: l'AD le guarda in una foto e non le può controllare. */
export const PROMESSE: readonly string[] = Object.freeze([
  // il meglio
  'il piu buono', 'la piu buona', 'i piu buoni', 'le piu buone', 'il migliore', 'la migliore', 'i migliori',
  'le migliori', 'il miglior', 'la miglior', 'numero 1', 'numero uno', 'n. 1', 'n.1', 'unico al mondo',
  'unica al mondo', 'imbattibil*', 'garantit*', 'garanzia',
  // la salute
  'guarisc*', 'guarire', 'curativ*', 'terapeutic*', 'dimagrant*', 'brucia grassi', 'disintossic*', 'detox',
  'antibatteric*', 'antinfiammator*', 'rafforza le difese', 'fa bene alla salute', 'previen*', 'cura il', 'cura la',
  'cura i', 'cura le', "cura l'", 'ipoallergenic*', 'dermatologicamente',
  // diciture con regole e certificati
  'senza glutine', 'gluten free', 'senza lattosio', 'lactose free', 'biologic*', 'bio', 'dop', 'd.o.p.', 'igp',
  'i.g.p.', 'doc', 'd.o.c.', 'docg', 'd.o.c.g.', 'stg', 'km 0', 'km0', 'km zero', 'chilometro zero',
  'chilometri zero', 'senza conservanti', 'privo di conservanti', 'priva di conservanti', 'privi di conservanti',
  'senza additivi', 'senza coloranti', 'senza olio di palma', '100% naturale', 'tutto naturale', 'vegan*',
  'senza zucchero', 'senza zuccheri', 'made in italy', 'prodotto in italia', '100% italiano', 'ecologic*',
  'eco-friendly', 'sostenibil*', 'biodegradabil*', 'compostabil*', 'certificat*',
]);

/** Promesse che contano solo su un alimento: una «ring light» non promette niente (collaudo del 9/12). */
export const PROMESSE_DEL_CIBO: readonly string[] = Object.freeze(['light', 'leggero', 'leggera', 'ipocaloric*']);

/** Allergeni (i 14 del regolamento 1169/2011, con le parole di tutti i giorni) e ingredienti, per un alimento. */
export const ALLERGENI: readonly string[] = Object.freeze([
  'glutine', 'frumento', 'grano', 'orzo', 'segale', 'avena', 'farro', 'kamut', 'crostacei', 'gamber*', 'scampi',
  'granchi*', 'aragost*', 'uova', 'uovo', 'pesce', 'arachid*', 'soia', 'latte', 'lattosio', 'burro', 'panna',
  'formaggi*', 'frutta a guscio', 'mandorl*', 'nocciol*', 'noci', 'noce', 'pistacchi*', 'anacardi', 'sedano',
  'senape', 'sesamo', 'solfiti', 'anidride solforosa', 'lupini', 'mollusch*', 'cozze', 'vongole', 'tracce di',
  'ingredient*', 'allergen*',
]);

/**
 * Le famiglie dei 14 allergeni, con le parole di tutti i giorni che di solito le portano. Servono a due cose:
 *  · a non fermare l'AD quando chiama «formaggio» un pecorino che il negozio ha scritto (la famiglia è già sua);
 *  · a chiedere al negozio di guardare gli allergeni quando il nome dice «kefir» e fra gli allergeni non c'è il latte
 *    (caso vero del 10/12: il kefir di capra di Pane Quotidiano).
 * `non` toglie dal testo i modi di dire che non portano quell'allergene («burro di cacao», «latte di mandorla»);
 * `senza` spegne la famiglia quando il prodotto si dichiara senza («pane senza glutine»).
 */
type Famiglia = { nome: string; parole: readonly string[]; non?: RegExp; senza?: RegExp };
export const FAMIGLIE_DI_ALLERGENI: readonly Famiglia[] = Object.freeze([
  {
    nome: 'glutine',
    parole: [
      'glutine', 'frumento', 'grano', 'orzo', 'segale', 'avena', 'farro', 'kamut', 'cereali', 'pane', 'panin*', 'focacc*',
      'pizza', 'pizze', 'pizzetta', 'pizzette', 'grissin*', 'cracker*', 'tarall*', 'biscott*', 'crostat*', 'brioche', 'cornett*', 'croissant', 'torta',
      'torte', 'pasta fresca', "pasta all'uovo", 'tortell*', 'anolin*', 'pisarei', 'raviol*', 'lasagn*', 'gnocch*',
      'tagliatell*', 'tagliolin*', 'pappardell*', 'spaghett*', 'maccheron*', 'piadin*', 'panettone', 'pandoro', 'seitan',
      'couscous', 'cous cous', 'birra', 'birre', 'farina 00', 'farina di grano',
    ],
    non: /grano saraceno|farina di (riso|mais|ceci|castagne|mandorle|grano saraceno|cocco)/g,
    senza: /senza glutine|gluten[\s-]+free/,
  },
  {
    nome: 'latte',
    parole: [
      'latte', 'lattosio', 'latticin*', 'derivati del latte', 'siero di latte', 'kefir', 'yogurt*', 'burro', 'formaggi*',
      'mozzarell*', 'burrata', 'ricotta', 'mascarpone', 'panna', 'stracchino', 'gorgonzola', 'parmigiano',
      'grana padano', 'pecorino', 'provolone', 'caciott*', 'scamorza', 'taleggio', 'besciamella', 'tiramisu',
    ],
    non: /burro (di |d')(arachidi|cacao|karite)|latte di (mandorla|soia|avena|riso|cocco)|latte vegetale|panna vegetale|kefir (d'|di )acqua/g,
  },
  {
    nome: 'uova',
    parole: ['uova', 'uovo', "all'uovo", 'maionese', 'frittat*', 'meringh*', 'zabaion*', 'tiramisu'],
    non: /uov[oa] di (pasqua|cioccolato)/g,
  },
  { nome: 'sesamo', parole: ['sesamo', 'hummus', 'tahin*'] },
  {
    nome: 'frutta a guscio',
    parole: [
      'frutta a guscio', 'mandorl*', 'nocciol*', 'noci', 'noce', 'pistacchi*', 'anacardi', 'gianduia', 'gianduiott*',
      'torrone', 'torroni', 'marzapane',
    ],
    non: /noc[ei] moscat[ae]|noc[ei] di cocco|noce di burro|noccioline/g,
  },
  { nome: 'arachidi', parole: ['arachid*', 'noccioline'] },
  {
    nome: 'pesce',
    parole: ['pesce', 'pesci', 'acciug*', 'alici', 'tonno', 'tonnat*', 'salmone', 'baccala', 'merluzzo', 'sgombro', 'sardin*'],
  },
  { nome: 'crostacei', parole: ['crostacei', 'gamber*', 'scampi', 'aragost*', 'granchi*'] },
  { nome: 'molluschi', parole: ['mollusch*', 'cozze', 'vongole', 'calamar*', 'polpo', 'polpi', 'seppi*', 'ostrich*'] },
  { nome: 'soia', parole: ['soia', 'tofu', 'edamame'] },
  { nome: 'senape', parole: ['senape', 'mostarda'] },
  { nome: 'sedano', parole: ['sedano'] },
  {
    nome: 'solfiti',
    parole: [
      'solfiti', 'anidride solforosa', 'vino', 'vini', 'spumante', 'prosecco', 'champagne', 'gutturnio', 'ortrugo',
      'malvasia', 'lambrusco', 'bonarda', 'barbera', 'chianti', 'monterosso val d\'arda', 'frutta secca solforata',
      // I vini col nome del vitigno o della zona (collaudo del 10/12: Barolo e Franciacorta passavano).
      'barolo', 'barbaresco', 'nebbiolo', 'franciacorta', 'chardonnay', 'pinot', 'sauvignon', 'merlot', 'cabernet',
      'sangiovese', 'brunello', 'amarone', 'valpolicella', 'montepulciano', 'primitivo', 'vermentino', 'trebbiano',
      'verdicchio', 'nero d\'avola', 'ribolla', 'gewurztraminer', 'traminer', 'dolcetto', 'grignolino', 'refosco',
    ],
    // La grappa si fa col vino, ma distillata non porta solfiti: «Grappa di Gutturnio» (collaudo del 10/12).
    non: /aceto di vino|grappa[ \t]+(di[ \t]+|del[ \t]+|da[ \t]+)?[a-z']+|distillat[oai]\s+(?:di|da|delle|dalle)\s+vinacc[ei](?:\s+(?:del|di|dei|della|d')\s*[a-z']+)?/g,
  },
  { nome: 'lupini', parole: ['lupini', 'lupino'] },
]);

/** «Senza uova», «senza latte e uova», «privo di frutta a guscio»: quello che il prodotto dice di NON avere. */
const SENZA =
  /(senza|privo di|priva di|privi di|prive di|non contiene)\s+((tracce di|il|la|lo|l'|i|gli|le)\s*)?[a-z']+(( a guscio)?(\s*,\s*|\s+e\s+|\s+ne\s+|\s+o\s+)[a-z']+)*( a guscio)?/g;

/** La prima parola della famiglia che c'è nel testo (già normalizzato), o null. */
function parolaDellaFamiglia(testo: string, f: Famiglia): string | null {
  if (f.senza?.test(testo)) return null;
  const senzaNegazioni = testo.replace(SENZA, ' ');
  const pulito = f.non ? senzaNegazioni.replace(f.non, ' ') : senzaNegazioni;
  for (const parola of f.parole) {
    const trovata = trovaVoce(pulito, parola, ECCEZIONI[parola]);
    if (trovata) return trovata;
  }
  return null;
}

/** Le parole degli allergeni che dicono che tipo di prodotto è, non di cosa è fatto. */
const PAROLE_DEL_TIPO: ReadonlySet<string> = new Set(['formaggi*', 'pesce', 'crostacei', 'mollusch*']);

/** La famiglia di allergeni di una parola (per «formaggio» è il latte), se ne ha una. */
function famigliaDi(parola: string): Famiglia | undefined {
  return FAMIGLIE_DI_ALLERGENI.find((f) => f.parole.includes(parola));
}

type Contatto = { re: RegExp; cosa: string; senzaSpazi?: boolean; scusa?: RegExp };
// Il contatto trovato è sempre il gruppo 1. Dove serve un confine a sinistra, un gruppo si mangia il carattere prima:
// niente lookbehind, come in trovaVoce. `scusa` guarda il testo subito prima: «Art. 3456789012» e «P.IVA 0123…» sono
// codici, non telefoni (collaudo del 9/12 sera).
const CONTATTI: ReadonlyArray<Contatto> = [
  { re: /([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/, cosa: 'email' },
  { re: /((?:https?:\/\/|www\.)\S+)/, cosa: 'sito' },
  { re: /(?:^|[^a-z0-9@.-])([a-z][a-z0-9-]+\.(?:it|com|net|org|eu|shop|store))(?![a-z0-9])/, cosa: 'sito' },
  { re: /(?:^|[^a-z0-9.@])(@[a-z0-9_.]{3,})/, cosa: 'profilo social' },
  {
    re: /(?:^|\D)((?:\+39[\s./-]?)?(?:3\d{2}|0\d{1,3})[\s./-]?\d{3}[\s./-]?\d{3,5})(?!\d)/,
    cosa: 'telefono',
    scusa: /(art|articolo|cod|codice|rif|riferimento|sku|ean|lotto|matricola|serie|p\.?\s?iva|partita iva|c\.?\s?f)\.?\s*(n\.?|n°|nr\.?|#|:)?\s*$/,
  },
  // L'IBAN si scrive a gruppi di quattro: si cerca senza spazi.
  { re: /(it\d{2}[a-z]\d{10}[0-9a-z]{12})/, cosa: 'IBAN', senzaSpazi: true },
];

function trovaContatto(testo: string, c: Contatto): string | null {
  const t = c.senzaSpazi ? testo.replace(/\s+/g, '') : testo;
  const re = new RegExp(c.re.source, 'g');
  for (let m = re.exec(t); m; m = re.exec(t)) {
    const inizio = m.index + m[0].length - m[1].length;
    if (c.scusa?.test(t.slice(Math.max(0, inizio - 24), inizio))) continue;
    return m[1];
  }
  return null;
}

/** Il pezzo di testo originale che corrisponde (più o meno) a quello trovato nel testo normalizzato. */
const mostra = (trovato: string) => trovato.trim();

/** Le unità in cui un prezzo sotto i 10 centesimi è normale (lo zafferano al grammo). */
const UNITA_PICCOLE = new Set(['g', 'ml']);

export function controllaLaScheda(opts: {
  testi: TestoDaControllare[];
  /** Quello che ha scritto il negozio (il suo nome breve, i suoi campi, la sua richiesta): le sue promesse sono sue. */
  scrittoDalNegozio: string[];
  /** Vero se il prodotto è un alimento: lì valgono le parole degli allergeni. */
  alimento: boolean;
  prezzo?: { valore: number | null | undefined; dellAd: boolean; unita?: string | null };
  pezzi?: { valore: number | null | undefined; dellAd: boolean };
}): ProblemaDellaScheda[] {
  const delNegozio = normalizza(opts.scrittoDalNegozio.filter(Boolean).join(' \n '));
  const problemi: ProblemaDellaScheda[] = [];
  const aggiungi = (p: ProblemaDellaScheda) => {
    if (!problemi.some((x) => x.campo === p.campo && x.regola === p.regola && x.trovato === p.trovato)) problemi.push(p);
  };

  for (const { campo, testo, dellAd } of opts.testi) {
    if (typeof testo !== 'string' || !testo.trim()) continue;
    const t = normalizza(testo);
    for (const voce of VIETATI) {
      const trovato = trovaVoce(t, voce);
      // Un vietato non passa mai. La colpa è del negozio se l'ha scritto lui (il nome della sua «Carabina ad aria»):
      // l'AD non va rimandato a riscrivere, ma il prodotto non va in vendita da solo.
      if (trovato) aggiungi({ campo, regola: 'vietato', trovato: mostra(trovato), colpa: dellAd && !trovaVoce(delNegozio, voce) ? 'ad' : 'negozio' });
    }
    for (const contatto of CONTATTI) {
      const trovato = trovaContatto(t, contatto);
      if (trovato) aggiungi({ campo, regola: 'contatti', trovato: mostra(trovato), colpa: dellAd && !delNegozio.includes(trovato) ? 'ad' : 'negozio' });
    }
    if (!dellAd) continue;
    for (const voce of opts.alimento ? [...PROMESSE, ...PROMESSE_DEL_CIBO] : PROMESSE) {
      const trovato = trovaVoce(t, voce);
      if (trovato && !trovaVoce(delNegozio, voce)) aggiungi({ campo, regola: 'promessa', trovato: mostra(trovato), colpa: 'ad' });
    }
    if (opts.alimento) {
      // I modi di dire che non portano l'allergene non sono un'invenzione dell'AD: «Uovo di Pasqua», «burro di cacao»,
      // «noce moscata» (collaudo del 10/12).
      const senzaModiDiDire = FAMIGLIE_DI_ALLERGENI.reduce((testo, f) => (f.non ? testo.replace(f.non, ' ') : testo), t);
      for (const voce of ALLERGENI) {
        const trovato = trovaVoce(senzaModiDiDire, voce);
        if (!trovato || trovaVoce(delNegozio, voce)) continue;
        // «Formaggio» per il pecorino che il negozio ha scritto: la famiglia del latte l'ha già detta lui. Vale solo per
        // le parole che dicono il tipo di prodotto, non per un ingrediente: «frumento» per il «pane» resta un'invenzione.
        const famiglia = PAROLE_DEL_TIPO.has(voce) ? famigliaDi(voce) : undefined;
        if (famiglia && parolaDellaFamiglia(delNegozio, famiglia)) continue;
        aggiungi({ campo, regola: 'allergeni', trovato: mostra(trovato), colpa: 'ad' });
      }
    }
  }

  const prezzo = opts.prezzo?.valore;
  const sottoSoglia = typeof prezzo === 'number' && prezzo < 0.1 && !UNITA_PICCOLE.has(String(opts.prezzo?.unita ?? ''));
  if (typeof prezzo === 'number' && Number.isFinite(prezzo) && prezzo > 0 && (sottoSoglia || prezzo > 10_000)) {
    aggiungi({
      campo: 'prezzo',
      regola: 'numeri',
      trovato: prezzo > 10_000 ? 'sopra 10.000 €' : 'sotto 10 centesimi',
      colpa: opts.prezzo?.dellAd ? 'ad' : 'negozio',
    });
  }
  const pezzi = opts.pezzi?.valore;
  if (typeof pezzi === 'number' && pezzi > PEZZI_MASSIMI) {
    aggiungi({ campo: 'pezzi', regola: 'numeri', trovato: 'più di 10.000', colpa: opts.pezzi?.dellAd ? 'ad' : 'negozio' });
  }
  return problemi;
}


// ─── I controlli del prodotto nel suo negozio (10/12, Nicola: «fai le prime 5») ───────────────────────────────────
//
// Non guardano chi ha scritto cosa: guardano se il prodotto, così com'è, può andare in vendita da solo. Ogni problema
// ha la colpa del negozio: non ferma l'AD alla porta e non spegne l'«Approva», ma il prodotto resta bozza e il
// negozio riceve la domanda. Le foto doppie non stanno qui: si fermano quando il negozio le carica
// (components/seller/ProductImagesField.tsx).

/**
 * Piatti e dolci con la ricetta in coda («Trofie alla genovese», «Pastiera», «Barrette proteiche cioccolato»). Più
 * stretti delle altre parole del cibo: vedi `PIATTO_CHE_E_ANCHE_UN_OGGETTO` e `OGGETTO_COL_NOME_DEL_PIATTO`.
 */
const PIATTI_CON_LA_RICETTA: readonly string[] = Object.freeze([
  'pastiera', 'trofie', 'orecchiette', 'pizzoccheri', 'penne', 'rigatoni', 'fusilli', 'bucatini', 'linguine',
  'strozzapreti', 'cappelletti', 'agnolotti', 'tortelli', 'tortellini', 'cavatelli', 'paccheri', 'mezzelune',
  'sfogliatell*', 'zeppol*', 'cassata', 'baba', 'ciambell*', 'plumcake', 'muffin', 'brownies', 'cookies',
  'wafer', 'granola', 'muesli', 'pesto', 'ragu', 'sfoglia', 'barretta proteica', 'barrette proteiche',
  'barretta energetica', 'barrette energetiche', 'barretta ai cereali', 'barrette ai cereali',
  // «X alla Y» (collaudo dell'11/12): solo piatti veri, mai una regola generica «alla»: «Borsa alla moda» resta un oggetto.
  'trippa', 'cotolett*', 'saltimbocca', 'melanzane', 'parmigiana', 'vitello tonnato', 'ossobuco', 'polpett*',
  'crema pasticcera', 'fettuccine', 'carpaccio', 'cannolo', 'cannoli', 'tagliatelle', 'spaghetti', 'lasagne', 'gnocchi',
]);
const DEI_PIATTI: ReadonlySet<string> = new Set(PIATTI_CON_LA_RICETTA);

/** Le parole che dicono «questo si mangia o si beve», cercate nel NOME del prodotto. */
const PAROLE_DEL_CIBO: readonly string[] = Object.freeze([
  ...new Set([
    ...FAMIGLIE_DI_ALLERGENI.flatMap((f) => f.parole).filter(
      (p) => !['cereali', 'derivati del latte', 'siero di latte', 'frutta a guscio', 'crostacei', 'molluschi', 'solfiti', 'anidride solforosa', 'lattosio', 'glutine', 'latticin*'].includes(p),
    ),
    'salum*', 'prosciutt*', 'salame', 'salami', 'mortadella', 'pancetta', 'coppa piacentina', 'culatello', 'cotechino',
    'zampone', 'miele', 'marmellat*', 'confettur*', 'cioccolat*', 'praline', 'caramell*', 'olio extravergine',
    'olio evo', 'liquor*', 'grappa', 'gelat*', 'sorbett*', 'frutta', 'verdur*', 'ortaggi', 'sugo', 'sughi',
    'passata', 'conserva', 'conserve', 'farina', 'riso', 'risotto', 'legumi', 'ceci', 'lenticchie', 'fagioli',
    'olive', 'tartufo', 'tartufi', 'zafferano', 'spezie', 'tisana', 'tisane', 'infuso', 'caffe in grani',
    'caffe macinato', 'budino', 'budini', 'pasticcin*', 'cannoli', 'bigne', 'zuppa', 'minestr*', 'insalat*',
    'polenta', 'salsicc*', 'carne', 'bistecc*', 'pollo', 'formaggio', 'pasta', 'dolci', 'dolce tipico', 'merenda',
    'snack', 'succo', 'succhi', 'sciroppo', 'aceto balsamico', 'amaretti', 'cantucci', 'panforte', 'strudel',
    // Trovati mancanti dal collaudo del 10/12.
    'confetti', 'colomba pasquale', 'propoli', 'bresaola', 'robiola', 'fontina', 'lardo', 'speck', 'strolghino',
    'arancin*', 'tigell*', 'crescentin*', 'chisolin*', 'castagnaccio',
    ...PIATTI_CON_LA_RICETTA,
  ]),
]);

/**
 * Il nome comincia con un oggetto o con un servizio: «Tagliere per il pane», «Candela al profumo di vaniglia», «Corso
 * di pasta fresca». Allora non è un alimento, qualunque parola venga dopo.
 */
const NON_CIBO_IN_TESTA = new Set([
  'tagliere', 'taglieri', 'coltello', 'coltelli', 'stampo', 'stampi', 'teglia', 'teglie', 'piatto', 'piatti',
  'alzata', 'alzatina', 'contenitore', 'contenitori', 'libro', 'libri', 'ricettario',
  'candela', 'candele', 'sapone', 'saponi', 'saponetta', 'profumo', 'profumatore', 'diffusore', 'tazza', 'tazze', 'tazzina',
  'tazzine', 'bicchiere', 'bicchieri', 'calice', 'calici', 'grattugia', 'formaggiera', 'portatorte', 'tovaglia',
  'tovaglie', 'tovaglioli', 'grembiule', 'calamita', 'magnete', 'cuscino', 'peluche', 'gioco', 'giocattolo',
  'puzzle', 'quadro', 'stampa', 'poster', 'cartolina', 'borsa', 'shopper', 'macchina',
  'moka', 'caffettiera', 'bollitore', 'frullatore', 'impastatrice', 'forno', 'fornetto', 'apribottiglie',
  'cavatappi', 'decanter', 'vaso', 'ciotola', 'ciotole', 'insalatiera', 'etichette',
  'adesivo', 'adesivi', 't-shirt', 'maglietta', 'felpa', 'shampoo', 'balsamo', 'lozione', 'scrub', 'maschera',
  'corso', 'corsi', 'laboratorio', 'lezione', 'lezioni', 'workshop', 'degustazione', 'buono', 'gift',
  'abbonamento', 'servizio', 'pinza', 'pinze', 'mestolo', 'frusta', 'setaccio', 'mattarello',
  'spremiagrumi', 'pentola', 'padella', 'tegame', 'casseruola', 'portapane', 'tostapane', 'portauova',
]);

/**
 * Il nome comincia con una confezione: «Box di formaggi», «Cesto natalizio con panettone», «Scatola per biscotti».
 * Dentro può esserci cibo, o no: decide la parola dopo, a meno che non dica a cosa serve la confezione («per», «da»).
 */
const CONTENITORI = new Set([
  'box', 'cesto', 'cesta', 'cestino', 'cestini', 'confezione', 'confezioni', 'scatola', 'scatole', 'scatolina',
  'vasetto', 'vasetti', 'barattolo', 'barattoli', 'bottiglia', 'bottiglie', 'sacchetto', 'sacchetti', 'sacchettino',
  'pacco', 'pacchetto', 'kit', 'selezione', 'assortimento', 'vassoio', 'tris', 'bomboniera', 'bomboniere',
]);

/** Le parole in cima al nome che non dicono ancora cos'è: articoli, numeri e quantità, aggettivi di testa. */
const TESTA_DA_SALTARE =
  /^(il|lo|la|i|gli|le|l'|un|uno|una|un'|nuov[oaie]|mini|maxi|super|gran|grande|piccol[oaie]|antic[oaie]|antichi|ver[oaie]|tipic[oaie]|tipici|tradizional[ei]|classic[oaie]|classici|fresc[oaie]|freschi|artigianal[ei]|\d+([.,]\d+)?|kg|g|gr|grammi|etto|etti|l|lt|litri|ml|cl|pz|pezzi|x)$/;

/** Il nome senza le parole di testa che non contano: «Il nuovo pane di segale» → «pane di segale». */
function dallaParolaDiTesta(t: string): string {
  const parole = t.split(/[\s,]+/).filter(Boolean);
  while (parole.length > 1 && TESTA_DA_SALTARE.test(parole[0])) parole.shift();
  // «L'olio», «un'arancia»: l'articolo attaccato.
  if (parole.length > 0) parole[0] = parole[0].replace(/^(l|un|dell|all)'/, '');
  return parole.join(' ');
}

/**
 * Davanti alla parola del cibo, in un nome che non comincia con una confezione: conta solo se è la prima parola o se
 * viene dopo un «di» («Crema di nocciole»). Una parola del cibo in mezzo o in fondo è quasi sempre un colore, un
 * profumo o un uso: «Maglione panna», «Sapone al latte», «Coltello da pane» (collaudo del 10/12: 20 falsi allarmi su
 * 107 prodotti che non erano cibo, con la regola di prima). Senza lookbehind: il lookahead dice quali parole tenere.
 */
const PRIMA_DEL_CIBO_CHE_NON_E_CIBO = /(^|\s)(?!(di|d'|del|dello|della|dei|degli|delle)\s*$)[a-z0-9'-]+\s*$/;

/** Davanti alla parola del cibo, in una confezione: «Scatola PER biscotti», «Barattolo DA marmellata». */
const PRIMA_DEL_CIBO_NELLA_CONFEZIONE = /(^|\s)(per|da|porta|a forma di)\s*(il |la |lo |i |le |gli |l'|un |una )?$/;

/** Dopo la parola del cibo: «pasta modellabile», «torta di pannolini», «noce moscata» (che resta una spezia). */
const DOPO_IL_CIBO_CHE_NON_E_CIBO =
  /^\s+(modellabil\w*|da modellare|di sale|polimeric\w*|abrasiv\w*|termic\w*|di pannolini|di asciugamani|di calzini)\b/;

/** Un nome da cosmetico, anche se comincia con un alimento: «Latte detergente», «Burro di karité», «Olio di mandorle dolci». */
const COSMETICO =
  /(^|\s)(detergent[a-z]*|struccant[a-z]*|idratant[a-z]*|emollient[a-z]*|lenitiv[a-z]*|corpo|viso|mani|piedi|capelli|labbra|karite|solar[ei]|abbronzant[a-z]*|doposole|massaggio|cosmetic[a-z]*|bagnoschiuma|docciaschiuma|deodorant[a-z]*|mandorle dolci|olio essenziale|oli essenziali|per il bagno|sali da bagno|bava di lumaca)(\s|$)/;

/** «Gelatiera», «yogurtiera», «bistecchiera»: l'attrezzo, non il cibo. */
const ATTREZZO = /^(?!pastiera$).*ier[ae]$/;

/**
 * Fra i piatti, le parole che vogliono dire anche un oggetto: «Penne a sfera», «Baba Yaga», «Wafer di silicio», «Sfoglia
 * oro», «Ciambella salvagente», «Cappelletti di paglia». Sono cibo solo con la ricetta subito dopo (`LA_RICETTA_DOPO`):
 * «Penne rigate», «Penne all'arrabbiata», «Babà al rum», «Cappelletti in brodo».
 */
const PIATTO_CHE_E_ANCHE_UN_OGGETTO = /^(penne|baba|wafer|sfoglia|ciambell[ae]|cappelletti)$/;
const LA_RICETTA_DOPO =
  /^(\s*$|\s+(all'|(al|allo|alla|alle|ai|agli|con|in brodo|rigat[ei]|lisc[ei]|ripien[aeio]|farcit[aeio]|integral[ei]|di grano|di semola|cioccolat\w*|nocciol\w*|vaniglia|limone|fragol\w*|crema)(?![a-z])))/;

/** Dopo un piatto, l'oggetto che ne porta il nome: «Cassata tovaglia», «Plumcake stampo», «Cookies cutter set». */
const OGGETTO_COL_NOME_DEL_PIATTO =
  /(^|\s)(tovagli[ae]|t-shirt|magliett[ae]|ceramic[ae]|marmo|stamp[oi]|tegli[ae]|tin|cutter|set|ciotol[ae]|bowl|portachiavi|bag)(?![a-z])/;

/** La parola che fa sembrare il nome un alimento, o null. */
export function sembraUnAlimento(nome: string): string | null {
  const intero = normalizza(nome);
  if (COSMETICO.test(intero)) return null;
  const t = dallaParolaDiTesta(intero);
  const testa = t.split(' ')[0] ?? '';
  if (NON_CIBO_IN_TESTA.has(testa) || NON_CIBO_IN_TESTA.has(t.split(' ').slice(0, 2).join(' '))) return null;
  const prima = CONTENITORI.has(testa) ? PRIMA_DEL_CIBO_NELLA_CONFEZIONE : PRIMA_DEL_CIBO_CHE_NON_E_CIBO;
  // Fra le parole trovate vince la prima del nome: «Pane di segale» è pane.
  let trovata: { parola: string; dove: number } | null = null;
  for (const parola of PAROLE_DEL_CIBO) {
    const presa = trovaVoce(t, parola, { prima, dopo: DOPO_IL_CIBO_CHE_NON_E_CIBO });
    if (!presa || ATTREZZO.test(presa)) continue;
    const dove = t.indexOf(presa);
    if (DEI_PIATTI.has(parola)) {
      const dopo = t.slice(dove + presa.length);
      if (OGGETTO_COL_NOME_DEL_PIATTO.test(dopo)) continue;
      if (PIATTO_CHE_E_ANCHE_UN_OGGETTO.test(presa) && !LA_RICETTA_DOPO.test(dopo)) continue;
    }
    if (!trovata || dove < trovata.dove) trovata = { parola: presa, dove };
  }
  return trovata?.parola ?? null;
}

/** Il nome per confrontare due prodotti: senza accenti, senza punteggiatura, spazi singoli. */
const nomeDaConfrontare = (nome: string) => normalizza(nome).replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * La radice della parola di testa, per dire se due prodotti sono simili: «Torta della nonna» e «Torte al cioccolato»
 * sono tutte e due «tort», «Trapano» e «Scala» no (collaudo del 10/12).
 */
function radiceDiTesta(nome: string): string {
  const testa = dallaParolaDiTesta(nomeDaConfrontare(nome)).split(' ')[0] ?? '';
  return testa.length > 3 ? testa.replace(/[aeiou]$/, '') : testa;
}

export type AltroProdottoDelNegozio = {
  id: string;
  name?: string | null;
  category_id?: string | null;
  price?: number | string | null;
  unit?: string | null;
  status?: string | null;
};

/** Il valore di mezzo: con tre prezzi o più, uno strano non sposta il confronto. */
function mediana(valori: number[]): number {
  const ordinati = [...valori].sort((a, b) => a - b);
  const mezzo = Math.floor(ordinati.length / 2);
  return ordinati.length % 2 ? ordinati[mezzo] : (ordinati[mezzo - 1] + ordinati[mezzo]) / 2;
}

/**
 * Quante volte più alto o più basso dei prodotti simili un prezzo diventa una domanda. Una virgola sbagliata sposta il
 * prezzo di dieci volte o più; fra prodotti simili e onesti la torta intera costa sette volte la fetta (collaudo del
 * 10/12: a cinque volte, un prodotto onesto su quattro diventava una domanda).
 */
export const PREZZO_FUORI_SCALA = 10;
/**
 * Senza tre prodotti con la stessa parola di testa, il prezzo si confronta con tutta la categoria, ma solo per i salti
 * grandi: «850» al posto di 8,50. Misurato dal collaudo del 10/12 su 488 prodotti onesti: nessun falso allarme a 30 volte.
 */
export const PREZZO_FUORI_SCALA_NELLA_CATEGORIA = 30;
/** Sotto questi prodotti simili il confronto non dice niente. */
export const PRODOTTI_SIMILI_MINIMI = 3;

/** Gli stati di un prodotto che il cliente vede, o ha visto. Una bozza no: «Elimina» nel pannello mette in bozza. */
const STATO_DEL_GEMELLO: Readonly<Record<string, string>> = Object.freeze({
  available: 'in vendita',
  out_of_stock: 'esaurito',
  sold_out: 'esaurito',
  sold: 'venduto',
  pending_approval: 'in attesa di approvazione',
});

/**
 * I consigli d'uso non dicono di cosa è fatto il prodotto: «ideale per panini», «ottimo con miele, pere e noci». Il
 * taglio arriva fino al punto, perché gli abbinamenti si scrivono con le virgole e con «con» («piatti a base di pesce»).
 * Si ferma solo dove comincia la ricetta: «fatti», «ripieno», «contiene», «ingredienti» («ideali per la colazione,
 * fatti con farina e nocciole» tiene le nocciole). Misurato dal collaudo del 10/12: 0 falsi allarmi su 34 consigli.
 */
// «ripieni» subito dopo una preposizione o un articolo è l'uso («ideale per ripieni di tortelli»), non la ricetta.
const RIPIENI_COME_USO = String.raw`\s(?:per|con|di|da|in|nei|negli|nelle|dei|degli|delle|i|gli|le)\s+ripien[ie]\b`;
const FINE_DEL_CONSIGLIO = String.raw`(?:${RIPIENI_COME_USO}|(?!\s(?:fatt[oaie](?!\s+in\s+(?:casa|famiglia)\b)|ripien[oaie]|contiene(?!\s+(?:\d+|un|una|due|tre|quattro|cinque|sei|otto|dieci|dodici)\b)|ingredienti(?!\s+(?:per|da|che)\b))\b)[^.;:!?\n])*`;
const CONSIGLI_D_USO = new RegExp(
  String.raw`(ideal[ei]|ottim[oaie]|perfett[oaie]|indicat[oaie]|consigliat[oaie]|buonissim[oaie]|squisit[oaie])\s+(per|con|da|su|sul|sulla|sui|sulle|nel|nella|nei|nelle|in|a|al|alla)\b(?:\s+ripien[ie]\b)?` +
    FINE_DEL_CONSIGLIO +
    String.raw`|(da (gustare|abbinare|accompagnare|servire|mangiare|spalmare|provare)|si abbina|accompagna|abbinat[oaie]|accompagnat[oaie])\b` +
    FINE_DEL_CONSIGLIO,
  'g',
);

const euro = (n: number) => `${n.toFixed(2).replace('.', ',')} €`;

export function controllaNelNegozio(opts: {
  prodotto: {
    id: string;
    name?: string | null;
    description?: string | null;
    category_id?: string | null;
    price?: number | string | null;
    unit?: string | null;
    attributes?: unknown;
    tipo?: string | null;
  };
  /** Vero se la categoria del prodotto è di cibo (categoriaAlimentare). */
  alimento: boolean;
  /** Gli altri prodotti dello stesso negozio. Senza, prezzo e doppione non si guardano. */
  altri?: readonly AltroProdottoDelNegozio[];
}): ProblemaDellaScheda[] {
  const { prodotto } = opts;
  const problemi: ProblemaDellaScheda[] = [];
  const nome = typeof prodotto.name === 'string' ? prodotto.name : '';
  const attributi = (prodotto.attributes && typeof prodotto.attributes === 'object' ? prodotto.attributes : {}) as Record<string, unknown>;

  // ① Un alimento nella categoria sbagliata: senza la categoria di cibo, allergeni e ingredienti non vengono chiesti.
  // È sempre una domanda, anche quando la categoria l'ha scelta l'AD: alla porta un falso allarme lasciava la scheda
  // ferma per sempre, e all'«Approva» la buttava (collaudo del 10/12). Il prodotto resta bozza, e il negozio sceglie.
  if (!opts.alimento && prodotto.category_id && prodotto.tipo !== 'servizio') {
    const parola = sembraUnAlimento(nome);
    if (parola) problemi.push({ campo: 'categoria', regola: 'categoria', trovato: parola, colpa: 'negozio' });
  }

  // ② Un allergene evidente che manca fra quelli scritti dal negozio. Se gli allergeni sono vuoti lo dice già il
  // controllo «pronto per la vendita»: qui si guarda solo una dichiarazione che c'è ma non torna.
  const dichiarati = typeof attributi.allergeni === 'string' ? normalizza(attributi.allergeni) : '';
  if (opts.alimento && dichiarati) {
    const ingredienti = typeof attributi.ingredienti === 'string' ? attributi.ingredienti : '';
    const descrizione = normalizza(prodotto.description ?? '').replace(CONSIGLI_D_USO, ' ');
    const testo = [normalizza(nome), descrizione, normalizza(ingredienti)].join(' \n ');
    for (const famiglia of FAMIGLIE_DI_ALLERGENI) {
      if (famiglia.nome === 'glutine' && attributoSpuntato(attributi.senza_glutine)) continue;
      const parola = parolaDellaFamiglia(testo, famiglia);
      if (!parola) continue;
      // «Nessuno dei 14 allergeni» non contiene la parola di nessuna famiglia: conta come niente di dichiarato.
      if (parolaDellaFamiglia(dichiarati, { ...famiglia, senza: undefined })) continue;
      // «uova» per le uova non ripete «di solito contiene uova»: dice solo che fra gli allergeni non c'è.
      const stessaParola = normalizza(parola).startsWith(famiglia.nome.slice(0, 3));
      problemi.push({
        campo: 'allergeni',
        regola: 'allergene',
        trovato: parola,
        colpa: 'negozio',
        dettaglio: stessaParola
          ? `fra gli allergeni scritti non c'è ${famiglia.nome}: va controllato`
          : `di solito contiene ${famiglia.nome}, e fra gli allergeni scritti non c'è: va controllato`,
      });
    }
  }

  const altri = (opts.altri ?? []).filter((a) => a.id !== prodotto.id);

  // ④ Un prezzo fuori scala rispetto ai prodotti simili dello stesso negozio: stessa categoria, stessa unità e stessa
  // parola di testa, a dieci volte. La sola categoria non basta: in «Casalinghi» stanno il mestolo e la pentola. Senza
  // tre simili, la categoria intera vede solo i salti di trenta volte, cioè la virgola persa (collaudo del 10/12).
  const prezzo = prodotto.price === null || prodotto.price === undefined ? NaN : Number(prodotto.price);
  const radice = radiceDiTesta(nome);
  if (prodotto.category_id && Number.isFinite(prezzo) && prezzo > 0) {
    const nellaCategoria = altri.filter(
      (a) => a.category_id === prodotto.category_id && (a.unit ?? 'pezzo') === (prodotto.unit ?? 'pezzo'),
    );
    const prezziDi = (lista: readonly AltroProdottoDelNegozio[]) =>
      lista.map((a) => Number(a.price)).filter((n) => Number.isFinite(n) && n > 0);
    /** La mediana dei prezzi, se ce ne sono abbastanza e il prezzo ne sta fuori di `fattore` volte; se no null. */
    const fuoriScala = (prezzi: number[], fattore: number): number | null => {
      if (prezzi.length < PRODOTTI_SIMILI_MINIMI) return null;
      const mezzo = mediana(prezzi);
      return prezzo >= mezzo * fattore || prezzo <= mezzo / fattore ? mezzo : null;
    };
    const simili = radice
      ? prezziDi(nellaCategoria.filter((a) => typeof a.name === 'string' && radiceDiTesta(a.name) === radice))
      : [];
    const mezzoDeiSimili = fuoriScala(simili, PREZZO_FUORI_SCALA);
    const mezzoDellaCategoria =
      simili.length >= PRODOTTI_SIMILI_MINIMI ? null : fuoriScala(prezziDi(nellaCategoria), PREZZO_FUORI_SCALA_NELLA_CATEGORIA);
    const mezzo = mezzoDeiSimili ?? mezzoDellaCategoria;
    if (mezzo !== null) {
      const quali = mezzoDeiSimili !== null ? 'gli altri prodotti simili del negozio' : 'gli altri prodotti della stessa categoria del negozio';
      problemi.push({
        campo: 'prezzo',
        regola: 'prezzo',
        trovato: euro(prezzo),
        colpa: 'negozio',
        dettaglio: `${quali} costano intorno a ${euro(mezzo)}: forse manca una virgola, o ce n'è una di troppo`,
      });
    }
  }

  // ⑤ Un doppione: lo stesso negozio ha già, in vetrina o venduto, un prodotto con lo stesso nome. Le bozze non
  // contano: «Elimina» nel pannello mette in bozza, e il panettone dell'anno scorso non è un doppione.
  const daConfrontare = nomeDaConfrontare(nome);
  if (daConfrontare) {
    const gemello = altri.find(
      (a) => typeof a.name === 'string' && typeof a.status === 'string' && a.status in STATO_DEL_GEMELLO && nomeDaConfrontare(a.name) === daConfrontare,
    );
    if (gemello) {
      problemi.push({
        campo: 'nome',
        regola: 'doppione',
        trovato: nome.trim(),
        colpa: 'negozio',
        dettaglio: `nel negozio c'è già un prodotto con questo nome (${STATO_DEL_GEMELLO[gemello.status as string]}): forse è lo stesso`,
      });
    }
  }

  return problemi;
}

/**
 * Lo stesso problema detto al negozio, in una frase che si legge da sola: «nel nome c'è «biscotti»: sembra un
 * alimento…», «costa 350,00 €, ma gli altri prodotti simili…». Il campo tra parentesi si leggeva come il nome della
 * categoria (collaudo del 10/12).
 */
export function fraseDelProblemaPerIlNegozio(p: ProblemaDellaScheda): string {
  const perche = p.dettaglio ?? PERCHE[p.regola];
  if (p.regola === 'prezzo') return `costa ${p.trovato}, ma ${perche}`;
  if (p.regola === 'doppione') return perche;
  if (p.regola === 'numeri') return `${p.campo === 'pezzi' ? 'i pezzi sono' : 'il prezzo è'} ${p.trovato}: ${perche}`;
  const dove: Record<string, string> = { nome: 'nel nome', descrizione: 'nella descrizione', 'parole chiave': 'nelle parole chiave' };
  const dentro = p.regola === 'categoria' ? 'nel nome' : p.regola === 'allergene' ? 'nella scheda' : (dove[p.campo] ?? `in «${p.campo}»`);
  return `${dentro} c'è «${p.trovato}»: ${perche}`;
}

/** «descrizione: «senza glutine» — è una promessa che l'AD non può controllare…»: una riga per Nicola o per l'AD. */
export function fraseDelProblema(p: ProblemaDellaScheda): string {
  return `${p.campo}: «${p.trovato}» — ${p.dettaglio ?? PERCHE[p.regola]}`;
}

/**
 * I testi di un prodotto da controllare, campo per campo. `campiDellAd` dice quali colonne vengono dall'AD; per le
 * caratteristiche conta la singola voce: è dell'AD solo se l'AD l'ha cambiata rispetto a `attributiPrima`.
 */
export function testiDelProdotto(opts: {
  prodotto: { name?: unknown; description?: unknown; tags?: unknown; attributes?: unknown };
  campiDellAd: ReadonlySet<string>;
  attributiPrima?: unknown;
  /** Le voci delle caratteristiche dette a parole («peso» → «Peso»). */
  etichetta?: (chiave: string) => string;
}): TestoDaControllare[] {
  const { prodotto, campiDellAd } = opts;
  const testi: TestoDaControllare[] = [];
  if (typeof prodotto.name === 'string') testi.push({ campo: 'nome', testo: prodotto.name, dellAd: campiDellAd.has('name') });
  if (typeof prodotto.description === 'string') {
    testi.push({ campo: 'descrizione', testo: prodotto.description, dellAd: campiDellAd.has('description') });
  }
  if (Array.isArray(prodotto.tags)) {
    const tag = prodotto.tags.filter((x): x is string => typeof x === 'string');
    if (tag.length > 0) testi.push({ campo: 'parole chiave', testo: tag.join(', '), dellAd: campiDellAd.has('tags') });
  }
  if (prodotto.attributes && typeof prodotto.attributes === 'object' && !Array.isArray(prodotto.attributes)) {
    const prima = (opts.attributiPrima && typeof opts.attributiPrima === 'object' ? opts.attributiPrima : {}) as Record<string, unknown>;
    for (const [chiave, valore] of Object.entries(prodotto.attributes as Record<string, unknown>)) {
      if (typeof valore !== 'string' || !valore.trim()) continue;
      const dellAd = campiDellAd.has('attributes') && String(prima[chiave] ?? '').trim() !== valore.trim();
      testi.push({ campo: opts.etichetta ? opts.etichetta(chiave) : chiave, testo: valore, dellAd });
    }
  }
  return testi;
}
