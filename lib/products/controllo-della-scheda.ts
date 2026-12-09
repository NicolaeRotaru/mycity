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
 *  · numeri    — prezzo sotto 10 centesimi o sopra 10.000 €, più di 10.000 pezzi: quasi sempre un errore di battitura.
 *
 * Ogni problema dice di chi è la colpa: `ad` se nasce da un testo dell'AD, `negozio` se nasce da quello che ha
 * scritto il negozio. Chi lo usa decide cosa fare: la porta dell'AD rifiuta i problemi dell'AD (l'AD riscrive
 * prima che arrivi a Nicola), l'«Approva» non mette in vendita da solo un prodotto con un problema qualsiasi.
 *
 * Il controllo è stretto apposta: nel dubbio segnala. Un falso allarme costa all'AD una riscrittura; un testo
 * sbagliato in vetrina costa un cliente ingannato a nome del negozio.
 */

export type RegolaDelControllo = 'vietato' | 'contatti' | 'promessa' | 'allergeni' | 'numeri';

export type ProblemaDellaScheda = {
  campo: string;
  regola: RegolaDelControllo;
  /** La parola o il pezzo di testo trovato, come compare nella scheda. */
  trovato: string;
  colpa: 'ad' | 'negozio';
};

export type TestoDaControllare = {
  /** Come si chiama il campo per Nicola: «nome», «descrizione», «parole chiave», «Peso»… */
  campo: string;
  testo: string;
  /** Vero se questo testo l'ha scritto l'AD. */
  dellAd: boolean;
};

export const PERCHE: Record<RegolaDelControllo, string> = {
  vietato: 'è un prodotto che su MyCity non si vende, o che deve guardare una persona',
  contatti: 'i contatti fuori da MyCity non vanno nella scheda: il cliente compra e scrive dal sito',
  promessa: "è una promessa che l'AD non può controllare: la può scrivere solo il negozio",
  allergeni: 'allergeni e ingredienti li scrive solo il negozio, perché sono una sua dichiarazione',
  numeri: 'sembra un errore di battitura',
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
 * Una parola o una frase intera: non dentro un'altra parola («bio» non trova «biondo», «doc» non trova «doccia»).
 * Una voce che finisce con `*` è una radice: «dimagrant*» trova «dimagrante» e «dimagranti».
 * Il confine a sinistra è un gruppo che si mangia il carattere prima, non un lookbehind: i Safari vecchi non lo
 * capiscono, e il sito non lo usa (tests/unit/s02-controllo-07.test.ts). La parola trovata è il gruppo 1.
 */
function trovaVoce(testo: string, voce: string): string | null {
  const radice = voce.endsWith('*');
  const corpo = escape(radice ? voce.slice(0, -1) : voce).replace(/ /g, '\\s+');
  const re = new RegExp(`(?:^|[^a-z0-9])(${corpo}${radice ? '[a-z]*' : ''})(?![a-z0-9])`);
  const m = re.exec(testo);
  return m ? m[1] : null;
}

/** Prodotti che non si vendono su MyCity, o che deve guardare una persona prima della vetrina. */
export const VIETATI: readonly string[] = Object.freeze([
  // armi
  'arma da fuoco', 'armi da fuoco', 'munizion*', 'proiettil*', 'polvere da sparo', 'pistol*', 'fucil*', 'revolver',
  'tirapugni',
  // droghe
  'cocaina', 'eroina', 'marijuana', 'hashish', 'cannabis', 'canapa light', 'thc', 'stupefacent*',
  // farmaci (la vendita a distanza è delle farmacie autorizzate)
  'farmac*', 'medicinal*', 'antibiotic*', 'ricetta medica', 'con ricetta',
  // tabacco e sigarette elettroniche (vendita a distanza vietata)
  'sigarett*', 'sigar*', 'tabacc*', 'svapo', 'e-cig', 'nicotina',
  // falsi
  'replica', 'repliche', 'imitazion*', "falso d'autore", 'taroccat*', 'tarocco', 'contraffatt*',
  // adulti
  'sex toy', 'vibrator*', 'erotic*', 'porno*', 'per adulti',
]);

/** Promesse che solo chi vende può fare: l'AD le guarda in una foto e non le può controllare. */
export const PROMESSE: readonly string[] = Object.freeze([
  // il meglio
  'il piu buono', 'la piu buona', 'i piu buoni', 'le piu buone', 'il migliore', 'la migliore', 'i migliori',
  'le migliori', 'numero 1', 'numero uno', 'n. 1', 'n.1', 'unico al mondo', 'unica al mondo', 'imbattibil*',
  'garantit*', 'garanzia',
  // la salute
  'guarisc*', 'guarire', 'curativ*', 'terapeutic*', 'dimagrant*', 'brucia grassi', 'disintossic*', 'detox',
  'antibatteric*', 'antinfiammator*', 'rafforza le difese', 'fa bene alla salute', 'previen*', 'cura il', 'cura la',
  'cura i', 'cura le', "cura l'", 'ipoallergenic*', 'dermatologicamente',
  // diciture con regole e certificati
  'senza glutine', 'gluten free', 'senza lattosio', 'lactose free', 'biologic*', 'bio', 'dop', 'igp', 'doc', 'docg',
  'stg', 'km 0', 'km zero', 'chilometro zero', 'chilometri zero', 'senza conservanti', 'senza additivi',
  'senza coloranti', '100% naturale', 'tutto naturale', 'vegan*', 'senza zucchero', 'senza zuccheri', 'light',
  'made in italy', 'prodotto in italia', '100% italiano', 'ecologic*', 'eco-friendly', 'sostenibil*',
  'biodegradabil*', 'compostabil*', 'certificat*',
]);

/** Allergeni (i 14 del regolamento 1169/2011, con le parole di tutti i giorni) e ingredienti, per un alimento. */
export const ALLERGENI: readonly string[] = Object.freeze([
  'glutine', 'frumento', 'grano', 'orzo', 'segale', 'avena', 'farro', 'kamut', 'crostacei', 'gamber*', 'scampi',
  'granchi*', 'aragost*', 'uova', 'uovo', 'pesce', 'arachid*', 'soia', 'latte', 'lattosio', 'burro', 'panna',
  'formaggi*', 'frutta a guscio', 'mandorl*', 'nocciol*', 'noci', 'noce', 'pistacchi*', 'anacardi', 'sedano',
  'senape', 'sesamo', 'solfiti', 'anidride solforosa', 'lupini', 'mollusch*', 'cozze', 'vongole', 'tracce di',
  'ingredient*', 'allergen*',
]);

// Il contatto trovato è sempre il gruppo 1. Dove serve un confine a sinistra, un gruppo si mangia il carattere prima:
// niente lookbehind, come in trovaVoce.
const CONTATTI: ReadonlyArray<{ re: RegExp; cosa: string; senzaSpazi?: boolean }> = [
  { re: /([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/, cosa: 'email' },
  { re: /((?:https?:\/\/|www\.)\S+)/, cosa: 'sito' },
  { re: /(?:^|[^a-z0-9@.-])([a-z][a-z0-9-]+\.(?:it|com|net|org|eu|shop|store))(?![a-z0-9])/, cosa: 'sito' },
  { re: /(?:^|[^a-z0-9.@])(@[a-z0-9_.]{3,})/, cosa: 'profilo social' },
  { re: /(?:^|\D)((?:\+39[\s.-]?)?(?:3\d{2}|0\d{1,3})[\s.-]?\d{3}[\s.-]?\d{3,5})(?!\d)/, cosa: 'telefono' },
  // L'IBAN si scrive a gruppi di quattro: si cerca senza spazi.
  { re: /(it\d{2}[a-z]\d{10}[0-9a-z]{12})/, cosa: 'IBAN', senzaSpazi: true },
];

/** Il pezzo di testo originale che corrisponde (più o meno) a quello trovato nel testo normalizzato. */
const mostra = (trovato: string) => trovato.trim();

export function controllaLaScheda(opts: {
  testi: TestoDaControllare[];
  /** Quello che ha scritto il negozio (il suo nome breve, i suoi campi, la sua richiesta): le sue promesse sono sue. */
  scrittoDalNegozio: string[];
  /** Vero se il prodotto è un alimento: lì valgono le parole degli allergeni. */
  alimento: boolean;
  prezzo?: { valore: number | null | undefined; dellAd: boolean };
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
      // Un vietato non passa mai. La colpa è del negozio se l'ha scritto lui (il nome della sua «Pistola per
      // silicone»): l'AD non va rimandato a riscrivere, ma il prodotto non va in vendita da solo.
      if (trovato) aggiungi({ campo, regola: 'vietato', trovato: mostra(trovato), colpa: dellAd && !trovaVoce(delNegozio, voce) ? 'ad' : 'negozio' });
    }
    for (const { re, senzaSpazi } of CONTATTI) {
      const m = re.exec(senzaSpazi ? t.replace(/\s+/g, '') : t);
      if (m) aggiungi({ campo, regola: 'contatti', trovato: mostra(m[1]), colpa: dellAd && !delNegozio.includes(m[1]) ? 'ad' : 'negozio' });
    }
    if (!dellAd) continue;
    for (const voce of PROMESSE) {
      const trovato = trovaVoce(t, voce);
      if (trovato && !trovaVoce(delNegozio, voce)) aggiungi({ campo, regola: 'promessa', trovato: mostra(trovato), colpa: 'ad' });
    }
    if (opts.alimento) {
      for (const voce of ALLERGENI) {
        const trovato = trovaVoce(t, voce);
        if (trovato && !trovaVoce(delNegozio, voce)) aggiungi({ campo, regola: 'allergeni', trovato: mostra(trovato), colpa: 'ad' });
      }
    }
  }

  const prezzo = opts.prezzo?.valore;
  if (typeof prezzo === 'number' && Number.isFinite(prezzo) && prezzo > 0 && (prezzo < 0.1 || prezzo > 10_000)) {
    aggiungi({
      campo: 'prezzo',
      regola: 'numeri',
      trovato: prezzo < 0.1 ? 'sotto 10 centesimi' : 'sopra 10.000 €',
      colpa: opts.prezzo?.dellAd ? 'ad' : 'negozio',
    });
  }
  const pezzi = opts.pezzi?.valore;
  if (typeof pezzi === 'number' && pezzi > 10_000) {
    aggiungi({ campo: 'pezzi', regola: 'numeri', trovato: 'più di 10.000', colpa: opts.pezzi?.dellAd ? 'ad' : 'negozio' });
  }
  return problemi;
}

/** «descrizione: «senza glutine» — è una promessa che l'AD non può controllare…»: una riga per Nicola o per l'AD. */
export function fraseDelProblema(p: ProblemaDellaScheda): string {
  return `${p.campo}: «${p.trovato}» — ${PERCHE[p.regola]}`;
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
