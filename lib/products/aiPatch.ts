// lib/products/aiPatch.ts
import { formatPrice } from '@/lib/format';
import {
  getAttributesForCategory,
  findLabelForKey,
  AI_ATTR_TO_FIELD,
  attributoSpuntato,
  type AttributeField,
} from '@/lib/category-attributes';
import {
  PRODUCT_UNITS,
  SELLER_STATUSES,
  condizioneDalSuggerimento,
  type ProductCondition,
  type ProductUnit,
} from '@/lib/products/schema';
import { opzioniCorte, voceCorta } from '@/lib/ai/tetti-testo';

/**
 * Risoluzione server-side del patch proposto dall'assistente AI in un payload
 * di UPDATE per la tabella `products`.
 *
 * È il gemello server di `applyPatch` in ProductForm: stesse regole (categoria
 * a due livelli, attributi validati contro lo schema della categoria effettiva,
 * tag come lista completa, condizione/compare_at_price annullabili), ma invece
 * di scrivere nello stato di un form produce l'oggetto `update` da passare a
 * Supabase. Vive qui — non in una route — così è testabile in isolamento e
 * condiviso tra la chat catalogo e l'eventuale apply.
 *
 * Sicurezza: NON tocca mai `seller_id`, `images` o colonne esterne; valida ogni
 * campo prima di includerlo. I valori liberi che non passano la validazione
 * vengono semplicemente ignorati (mai scritti).
 */

export type AiProductPatch = {
  name?: string;
  description?: string;
  price?: number;
  compare_at_price?: number | null;
  unit?: string;
  condition?: string | null;
  stock?: number;
  unlimited_stock?: boolean;
  category_slug?: string;
  subcategory_name?: string;
  tags?: string[];
  attributes?: Record<string, string>;
  attributes_remove?: string[];
  status?: string;
};

export type CategoryRow = {
  id: string;
  name: string;
  slug: string;
  parent_id: string | null;
};

export type CurrentProduct = {
  attributes: Record<string, unknown> | null;
  category_id: string | null;
  has_variants?: boolean | null;
  /** 192 — serve alla banda di sicurezza sul prezzo: senza il valore attuale
   *  non si puo' dire se una proposta e' ragionevole o un errore di battitura
   *  del modello. Assente = nessuna banda, come prima. */
  price?: number | string | null;
};

export type ResolvedPatch = {
  /** Colonne da scrivere su `products` (vuoto = niente da cambiare). */
  update: Record<string, unknown>;
  /** Etichette in italiano dei campi modificati (feedback in chat). */
  changed: string[];
  /**
   * R41 — Le etichette dei campi dichiarativi che l'assistente voleva scrivere
   * o togliere e che NON sono stati toccati (es. «Allergeni»). Vuoto se il
   * patch non ne conteneva.
   */
  protetti: string[];
  /**
   * 1/11/2026 — I campi che il modello voleva scrivere e che il server NON ha
   * scritto (prezzo fuori banda, prezzo pieno barrato), con il motivo. Stanno a
   * parte da `changed`: chi risponde al negoziante li deve dire, non annegarli
   * in un «modifiche salvate».
   */
  rifiutati: CampoRifiutato[];
  /** R02-005 — «Categoria lasciata in …»: la sola radice su un prodotto già nella sua sottocategoria. Non è un rifiuto. */
  restaDove?: string;
  /**
   * R02-003 — Prodotto senza categoria e sottocategoria che non c'è: si scrive la sola radice, e questa è la frase
   * del modulo che lo dice al negoziante. Ha un campo suo, come `restaDove`, e non sta in `rifiutati`: li leggono
   * anche le richieste dei negozi dell'AD e l'anteprima delle schede dalle foto, che la mostrerebbero due volte.
   */
  sottocategoriaMancante?: string;
};

export type CampoRifiutato = { campo: string; motivo: string };

/** La condizione proposta che MyCity non vende: il perché, detto al negoziante. */
export function motivoCondizioneScartata(testo: string): string {
  return `La condizione «${testo}» non è entrata: su MyCity si vendono solo prodotti nuovi.`;
}

/**
 * 1/11/2026 — «MODIFICHE SALVATE», E IL PREZZO ERA QUELLO VECCHIO.
 *
 * La chat dell'assistenza leggeva solo `ok` e diceva «salvate»; il motivo del
 * rifiuto restava in una riga di `changed` che si mostrava solo se conteneva
 * «NON ». Qui la risposta della rotta diventa la frase giusta: verde solo se
 * tutto e' entrato, altrimenti cosa e' rimasto fuori e perche'.
 */
export function esitoModificaDallaChat(risposta: unknown): { tipo: 'successo' | 'avviso'; testo: string } {
  const r = (risposta && typeof risposta === 'object' ? risposta : {}) as Record<string, unknown>;
  const rifiutati = (Array.isArray(r.rifiutati) ? r.rifiutati : [])
    .filter((x): x is CampoRifiutato => !!x && typeof x === 'object' && typeof (x as CampoRifiutato).motivo === 'string')
    .map((x) => x.motivo.trim())
    .filter(Boolean);
  if (rifiutati.length === 0) return { tipo: 'successo', testo: 'Modifiche salvate sul prodotto' };
  return { tipo: 'avviso', testo: `Modifica applicata solo in parte. ${rifiutati.join('; ')}.` };
}

/**
 * 15/10/2026 (R41) — LE DICHIARAZIONI DI UN ALIMENTO LE FA IL NEGOZIANTE, MAI L'AI.
 *
 * Allergeni, ingredienti, valori nutrizionali e le caselle «senza glutine»,
 * «senza lattosio», «vegano», «bio», piu' origine e scadenza non sono testo da
 * migliorare: sono la dichiarazione che il regolamento europeo 1169/2011 chiede
 * a chi vende un alimento, PRIMA dell'acquisto, anche a distanza. Chi e'
 * allergico al latte legge quella riga e decide se mangiare.
 *
 * Il lavoro massivo «Migliora tutto» manda al modello solo il testo della
 * scheda — niente foto, niente etichetta — e gli chiedeva di compilare «gli
 * attributi mancanti». Questo risolutore scriveva qualunque attributo valido
 * per la categoria, anche sopra quello che il negoziante aveva dichiarato a
 * mano. Una focaccia con «Glutine, sesamo, latte» poteva tornare in vetrina con
 * «Glutine» e la casella «Senza lattosio» spuntata, indovinati dal nome.
 *
 * La lista e' UNA, e la leggono tutte le strade da cui l'AI scrive un prodotto:
 * il risolutore del server (chat Assistenza, Catalog Copilot, lavoro massivo) e
 * il filtro del modulo (migliora, diagnosi, chat del prodotto, voce, codice a
 * barre). Vale sia per SCRIVERE sia per TOGLIERE: un allergene cancellato e'
 * una dichiarazione sbagliata quanto uno inventato.
 *
 * L'unica strada che resta aperta e' la lettura dell'etichetta in foto
 * (`/api/vision/extract-product`), e anche li' il valore arriva davanti agli
 * occhi del negoziante prima di diventare una scheda: nel modulo come campo da
 * salvare, nella chat Assistenza come riquadro da confermare.
 */
export const CAMPI_DICHIARATIVI = [
  'allergeni',
  'ingredienti',
  'valori_nutrizionali',
  'senza_glutine',
  'senza_lattosio',
  'vegano',
  'bio',
  'origine',
  'scadenza',
] as const;

/**
 * La chiave del campo di categoria a cui punta una chiave proposta dall'AI:
 * «Allergeni», «Valori nutrizionali» e «valori-nutrizionali» puntano tutte al
 * campo della scheda. La usano tutte le strade che leggono una chiave del
 * modello — il riquadro della bozza e la porta che crea la bozza — perche' due
 * letture diverse facevano dire al riquadro «entrate» per allergeni che la
 * porta aveva scartato (16/10/2026).
 */
/**
 * 2165 — Il valore di una caratteristica proposta, come testo: un vero/falso
 * mandato come booleano (o un numero) non si perde più. Prima diventava '' e la
 * casella veniva saltata in silenzio.
 */
export function valoreAttributoDalPatch(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return '';
}

export function chiaveCampo(chiaveAi: string): string {
  const norm = String(chiaveAi).trim().toLowerCase().replace(/[\s-]+/g, '_');
  return AI_ATTR_TO_FIELD[norm] ?? norm;
}

/** Vero se la chiave (anche scritta come la scrive il modello) e' una dichiarazione. */
export function eCampoDichiarativo(chiaveAi: string): boolean {
  return (CAMPI_DICHIARATIVI as readonly string[]).includes(chiaveCampo(chiaveAi));
}

export type DichiarazioneScartata = {
  chiave: string;
  etichetta: string;
  azione: 'scrivi' | 'togli';
  /** Il valore che l'AI proponeva (solo per «scrivi»). */
  valore?: string;
};

/**
 * Toglie dal patch ogni campo dichiarativo, in scrittura (`attributes`) e in
 * rimozione (`attributes_remove`), e dice quali ha tolto. Un `attributes` o un
 * `attributes_remove` rimasti vuoti spariscono del tutto: un patch che
 * conteneva solo allergeni diventa un patch vuoto, non «una modifica».
 */
export function separaCampiDichiarativi<T extends object>(
  patch: T,
): { patch: T; scartati: DichiarazioneScartata[] } {
  return separaCampi(patch, eCampoDichiarativo);
}

/**
 * Toglie dal patch i campi per cui `daSeparare` dice si', in scrittura e in
 * rimozione, e dice quali ha tolto. Ogni voce si legge con `voceComeTesto`: una
 * voce che non si sa scrivere come testo (`{"toString": null}` in un JSON) non
 * nomina niente e non fa cadere chi la legge — prima `String` lanciava un
 * errore, e con lui il lavoro massivo e la rotta che applica in blocco.
 */
function separaCampi<T extends object>(
  patch: T,
  daSeparare: (chiaveAi: string) => boolean,
): { patch: T; scartati: DichiarazioneScartata[] } {
  const scartati: DichiarazioneScartata[] = [];
  const sorgente = patch as Record<string, unknown>;
  let fuori: Record<string, unknown> | null = null;

  const attrs = sorgente.attributes;
  if (attrs && typeof attrs === 'object' && !Array.isArray(attrs)) {
    const tenuti: Record<string, unknown> = {};
    let tolto = false;
    for (const [k, v] of Object.entries(attrs as Record<string, unknown>)) {
      if (!daSeparare(k)) {
        tenuti[k] = v;
        continue;
      }
      tolto = true;
      const valore = voceComeTesto(v ?? '').trim();
      if (valore) {
        const chiave = chiaveCampo(k);
        scartati.push({ chiave, etichetta: findLabelForKey(chiave), azione: 'scrivi', valore });
      }
    }
    if (tolto) {
      fuori = { ...sorgente };
      if (Object.keys(tenuti).length > 0) fuori.attributes = tenuti;
      else delete fuori.attributes;
    }
  }

  const via = sorgente.attributes_remove;
  if (Array.isArray(via)) {
    const tenute = via.filter((k) => !daSeparare(voceComeTesto(k)));
    if (tenute.length !== via.length) {
      for (const k of via) {
        const testo = voceComeTesto(k);
        if (!daSeparare(testo)) continue;
        const chiave = chiaveCampo(testo);
        scartati.push({ chiave, etichetta: findLabelForKey(chiave), azione: 'togli' });
      }
      fuori = fuori ?? { ...sorgente };
      if (tenute.length > 0) fuori.attributes_remove = tenute;
      else delete fuori.attributes_remove;
    }
  }

  return { patch: (fuori ?? sorgente) as T, scartati };
}

/**
 * 16/10/2026 — UNA DICHIARAZIONE CHE LA SCHEDA NON HA NON SI CHIEDE A NESSUNO.
 *
 * Il modello propone un'«Origine» per un vaso della categoria Casa. La scheda
 * della proposta, nella chat, diceva giusto: «la scheda di questo prodotto non
 * ha il campo Origine». Poi, premuto Applica, il server rispondeva «Origine NON
 * compilato dall'assistente: lo scrivi tu nella scheda», e il modulo metteva la
 * stessa riga nel riquadro «Da controllare»: il negoziante cercava un campo che
 * non c'e'.
 *
 * Qui escono dalla proposta, senza dire niente, le dichiarazioni per un campo
 * che la scheda non ha: non c'e' dove scriverle, come ogni altro attributo che
 * la categoria non ha. Restano quelle della scheda, che si dicono come prima.
 * `campi` sono quelli della scheda DOPO la proposta (`campiDopoLaProposta`).
 *
 * 16/10/2026 (giro di correzione) — UNA SCHEDA SENZA CATEGORIA NON E' UNA
 * SCHEDA SENZA ALLERGENI. Su un prodotto nuovo, ancora senza categoria, o con
 * una categoria proposta che non esiste («panetteria»), i campi erano zero e
 * ogni dichiarazione spariva in silenzio: la chat rimetteva in bolla «Fatto! Ho
 * aggiunto gli allergeni» con la spunta verde. Con `campi === null` (categoria
 * che non si conosce) non si toglie niente: le dichiarazioni restano righe
 * «NON compilato», senza il pulsante, come quelle di una scheda che le ha.
 */
function senzaDichiarazioniFuoriScheda<T extends object>(patch: T, campi: readonly { key: string }[] | null): T {
  if (campi === null) return patch;
  return separaCampi(patch, (k) => eCampoDichiarativo(k) && !campi.some((f) => f.key === chiaveCampo(k))).patch;
}

/**
 * Il messaggio quando la modifica dell'assistente chiedeva SOLO di cambiare
 * dichiarazioni. Resta sotto i 200 caratteri anche con tutti e nove i campi:
 * sopra, la chat lo passa da `friendlyError`, che lo sostituisce con «Qualcosa
 * non ha funzionato. Riprova» — proprio il «Riprova» inutile da togliere
 * (collaudo del 15/10: con nove campi erano 213 caratteri).
 */
export function messaggioDichiarazioniProtette(etichette: string[]): string {
  // «Valori nutrizionali (per 100g)»: `friendlyError` toglie cio' che sta fra
  // parentesi, quindi qui il nome si accorcia prima.
  const nomi = etichette.map((e) => e.replace(/\s*\(.*?\)/g, '').trim()).filter(Boolean);
  const coda = ": non li cambia l'assistente. Li scrivi tu nella scheda del prodotto, col pulsante «Apri».";
  const MAX = 190;
  for (let n = nomi.length; n >= 1; n--) {
    const resto = nomi.length - n;
    const elenco = nomi.slice(0, n).join(', ') + (resto > 0 ? ` e altri ${resto} campi` : '');
    if (elenco.length + coda.length <= MAX) return elenco + coda;
  }
  return `${nomi.length} campi${coda}`;
}

/** Il motivo, scritto come lo legge il negoziante. */
export function motivoDichiarazioneRifiutata(s: DichiarazioneScartata): string {
  return s.azione === 'togli'
    ? `${s.etichetta} NON tolto: lo decidi tu nella scheda del prodotto`
    : `${s.etichetta} NON compilato dall'assistente: lo scrivi tu nella scheda (proposta: «${s.valore ?? ''}»)`;
}

/**
 * La riga da dare al modello, la stessa per tutti i prompt che propongono
 * modifiche a un prodotto. Il freno vero sta in `separaCampiDichiarativi`:
 * questa riga serve solo a non far proporre quello che poi verrebbe scartato.
 */
export const REGOLA_CAMPI_DICHIARATIVI = `CAMPI CHE NON TOCCHI MAI: ${CAMPI_DICHIARATIVI.join(', ')}. Sono la dichiarazione del venditore su un alimento (allergeni, ingredienti e simili): non compilarli, non cambiarli e non toglierli, nemmeno se ti sembrano ovvi dal nome o dalla foto. Se mancano, dillo al venditore e lascia che li scriva lui nella scheda del prodotto.`;

/**
 * 16/10/2026 — La riga di un attributo nell'elenco «attributi validi» che va al
 * modello. Le dichiarazioni restano nell'elenco (il modello deve sapere che il
 * campo esiste, per dire al venditore che manca) ma segnate in sola lettura,
 * come fa gia' la chat Assistenza: senza il segno, l'elenco diceva al modello
 * «queste sono le chiavi da usare», allergeni compresi.
 */
export function rigaAttributoPerIlModello(f: { key: string; type?: string; options?: string[] }): string {
  const opzioni = opzioniCorte(f.options);
  const opts = opzioni.length ? ` [opzioni: ${opzioni.join(', ')}]` : '';
  const sola = eCampoDichiarativo(f.key) ? ' [SOLO LETTURA: lo dichiara il venditore]' : '';
  return `- ${voceCorta(f.key)} (${voceCorta(f.type ?? 'text')})${opts}${sola}`;
}

/** Una voce di un elenco come testo, come la legge `String`, ma senza mai cadere. */
export function voceComeTesto(v: unknown): string {
  try {
    return String(v);
  } catch {
    // Un oggetto col suo `toString` rotto (`{"toString": null}` in un JSON):
    // `String` lancia un errore. Una voce cosi' non nomina niente.
    return '';
  }
}

const eTesto = (v: unknown) => typeof v === 'string';
const eNumero = (v: unknown) => typeof v === 'number';
/** Il tipo con cui il server legge ogni campo singolo della proposta (`resolveAiPatch`). */
const TIPI_DEI_CAMPI: Record<string, (v: unknown) => boolean> = {
  name: eTesto,
  description: eTesto,
  unit: eTesto,
  status: eTesto,
  subcategory_name: eTesto,
  condition: (v) => v === null || eTesto(v),
  compare_at_price: (v) => v === null || eNumero(v),
  price: eNumero,
  stock: eNumero,
  unlimited_stock: (v) => typeof v === 'boolean',
};

/**
 * 16/10/2026 — LA PROPOSTA CHE TORNA ALLA CHAT ASSISTENZA E' QUELLA CHE IL
 * SERVER SAPREBBE APPLICARE.
 *
 * Il fornaio scrive «togli gli allergeni dalla focaccia». Lo strumento chiede
 * al modello un elenco di chiavi in `attributes_remove`, ma niente lo
 * garantisce: con `[["allergeni"]]` (un elenco dentro l'elenco) la scheda della
 * proposta passava l'elenco a `findLabelForKey`, che su un elenco cade, e la
 * chat spariva intera. La rotta passava la proposta al browser cosi' com'era.
 *
 * Qui la proposta prende la forma con cui il server la leggerebbe premendo
 * Applica:
 *  - ogni campo singolo col suo tipo (un testo resta testo, un prezzo un
 *    numero); quello che il server ignorerebbe sparisce;
 *  - le voci di `attributes_remove` e `tags` diventano testo, come le legge il
 *    server (`String`); una voce che non si sa scrivere come testo si toglie, e
 *    un elenco fatto solo di voci cosi' non diventa «togli tutti i tag»;
 *  - gli `attributes` restano solo se sono un oggetto, e solo con valori di
 *    testo: gli altri il server non li scrive;
 *  - una categoria che non e' una categoria di primo livello (una
 *    sottocategoria, uno slug che non esiste) sparisce, con la sottocategoria:
 *    il server lascerebbe il prodotto dov'e', e la scheda della proposta
 *    leggerebbe i campi di una categoria sbagliata.
 */
export function propostaPerLaChat(
  proposta: unknown,
  categorie: CategoryRow[],
  /**
   * 12/11/2026 (R04-019) — La categoria del prodotto ADESSO. Quando c'e', le
   * caratteristiche si tengono con le stesse regole del server: solo i campi
   * della categoria che il prodotto avra' dopo la proposta e, per le scelte,
   * solo i valori ammessi. Prima la scheda prometteva «colore → dorato» su un
   * alimento, il server lo buttava e la chat diceva «Modifiche salvate».
   */
  categoriaAttuale?: string | null,
  /** R04-019 (revisione) — Gli attributi del prodotto adesso: si toglie, come sul server, cio' che c'e'. */
  attributiAttuali?: Record<string, unknown> | null,
): AiProductPatch {
  if (!proposta || typeof proposta !== 'object' || Array.isArray(proposta)) return {};
  const fuori: Record<string, unknown> = { ...propostaLeggibile(proposta as AiProductPatch) };
  if ('category_slug' in fuori) {
    const slug = fuori.category_slug;
    if (!(typeof slug === 'string' && slug && resolveCategoryId(categorie, slug) !== null)) {
      delete fuori.category_slug;
      delete fuori.subcategory_name;
    }
  }
  if ('attributes' in fuori) {
    const grezzi = fuori.attributes;
    const testi: Record<string, string> = {};
    if (grezzi && typeof grezzi === 'object' && !Array.isArray(grezzi)) {
      for (const [k, v] of Object.entries(grezzi as Record<string, unknown>)) if (typeof v === 'string') testi[k] = v;
    }
    if (Object.keys(testi).length > 0) fuori.attributes = testi;
    else delete fuori.attributes;
  }
  if (categoriaAttuale !== undefined) {
    const campi = campiDopoLaProposta(categorie, fuori as AiProductPatch, categoriaAttuale) ?? [];
    // Le dichiarazioni (allergeni, ingredienti…) restano: la scheda le mostra
    // come «NON compilato dall'assistente» e il server le toglie (R41).
    if (fuori.attributes) {
      const entrano: Record<string, string> = {};
      for (const [k, v] of Object.entries(fuori.attributes as Record<string, string>)) {
        if (eCampoDichiarativo(k)) { entrano[k] = v; continue; }
        const campo = campi.find((f) => f.key === chiaveCampo(k));
        if (!campo) continue;
        // Un valore vuoto o di soli spazi il server lo scarta: non si promette.
        if (!valoreAttributoDalPatch(v)) continue;
        if (campo.type === 'select' && !(campo.options ?? []).includes(valoreAttributoDalPatch(v))) continue;
        entrano[k] = v;
      }
      if (Object.keys(entrano).length > 0) fuori.attributes = entrano;
      else delete fuori.attributes;
    }
    if (Array.isArray(fuori.attributes_remove)) {
      // R03-015 — Come il server (`attributiDaTogliere` sugli attributi del
      // prodotto dopo la proposta): si toglie solo cio' che c'e'. Prima bastava
      // che la scheda avesse il campo: la proposta mostrava «Rimuovi marca» su
      // un prodotto senza marca e il server non cambiava niente. Senza gli
      // attributi attuali (`undefined`, non si sa) resta la regola dei campi.
      const presenti: Record<string, unknown> | null =
        attributiAttuali === undefined ? null : { ...(attributiAttuali ?? {}) };
      if (presenti && fuori.attributes) {
        for (const k of Object.keys(fuori.attributes as Record<string, string>)) {
          if (!eCampoDichiarativo(k)) presenti[chiaveCampo(k)] = true;
        }
      }
      const daTogliere = (fuori.attributes_remove as unknown[]).filter(
        (k): k is string =>
          typeof k === 'string' &&
          (eCampoDichiarativo(k) ||
            (presenti
              ? // Anche un attributo rimasto da una categoria di prima, se c'e' davvero.
                chiaveCampo(k) in presenti
              : campi.some((f) => f.key === chiaveCampo(k)))),
      );
      if (daTogliere.length > 0) fuori.attributes_remove = daTogliere;
      else delete fuori.attributes_remove;
    }
  }
  return fuori as AiProductPatch;
}

/**
 * 16/10/2026 — LA PROPOSTA SI LEGGE IN UN MODO SOLO, DA TUTTE LE STRADE.
 *
 * La chat Assistenza la leggeva cosi' da un giro: ogni campo singolo col suo
 * tipo, gli elenchi come testo. Il server (`resolveAiPatch`) e il modulo
 * (`pianoPatchPerIlModulo`) no: con un tag `{"toString": null}` — JSON valido —
 * `String` lanciava un errore, e la rotta che applica in blocco rispondeva 500;
 * il lavoro massivo cadeva a meta', dopo aver scritto i prodotti prima, e a
 * ogni nuovo tentativo cadeva sullo stesso.
 *
 * Adesso la leggono tutti con questa: quello che non ha la forma giusta
 * sparisce — non si scrive e non fa cadere niente.
 */
function propostaLeggibile(proposta: AiProductPatch): AiProductPatch {
  const fuori: Record<string, unknown> = { ...proposta };
  for (const [campo, buono] of Object.entries(TIPI_DEI_CAMPI)) {
    if (campo in fuori && !buono(fuori[campo])) delete fuori[campo];
  }
  for (const elenco of ['attributes_remove', 'tags'] as const) {
    if (!(elenco in fuori)) continue;
    const lette = vociComeTesto(fuori[elenco]);
    if (lette === null) delete fuori[elenco];
    else fuori[elenco] = lette;
  }
  return fuori as AiProductPatch;
}

/**
 * Le voci di un elenco della proposta (`tags`, `attributes_remove`) come testo.
 * Una voce che non si sa scrivere come testo si toglie; `null` se non e' un
 * elenco, o se e' fatto solo di voci cosi': un elenco illeggibile non diventa
 * «togli tutti i tag».
 */
function vociComeTesto(voci: unknown): string[] | null {
  if (!Array.isArray(voci)) return null;
  const lette = voci.map(voceComeTesto).filter((v) => v !== '');
  return voci.length > 0 && lette.length === 0 ? null : lette;
}

/**
 * I campi della scheda DOPO la proposta: della categoria proposta se esiste, se
 * no di quella di adesso. `null` se la scheda non ha una categoria che si
 * conosce (nessuna, o una che non c'e' fra le categorie): non si sa che campi
 * avra'.
 */
function campiDopoLaProposta(
  categorie: CategoryRow[],
  proposta: AiProductPatch,
  categoriaAttuale: string | null | undefined,
): AttributeField[] | null {
  // 5/12/2026 — La stessa risoluzione di chi scrive: una sottocategoria che non
  // c'e' lascia la categoria di adesso, e i campi restano i suoi.
  const nuova = proposta.category_slug
    ? idDellaProposta(categoriaDellaProposta(categorie, proposta.category_slug, proposta.subcategory_name, categoriaAttuale))
    : null;
  const { fields, topSlug } = getAttributesForCategory(categorie, nuova ?? categoriaAttuale ?? null);
  return topSlug === null ? null : fields;
}

/**
 * 5/12/2026 — LA SOTTOCATEGORIA CHE NON C'E' NON DIVENTA LA SOLA RADICE.
 *
 * Il modello conosce solo le categorie di primo livello: il nome della
 * sottocategoria lo indovina. Prima, un nome appena diverso da quello vero
 * («Pane» invece di «Panificio») faceva ricadere il prodotto sulla sola radice
 * «Alimentari»: usciva da «Panificio» e tornava rimborsabile per ripensamento,
 * mentre la scheda della proposta diceva «Alimentari / Pane».
 *
 * Adesso:
 * - sottocategoria proposta e trovata → quella;
 * - sottocategoria proposta e NON trovata, prodotto che ha gia' una categoria →
 *   la categoria non si scrive, e si dice perche' (`motivo`);
 * - sottocategoria proposta e NON trovata, prodotto senza categoria (nuovo, da
 *   voce, codice a barre, «Migliora tutto») → la radice, con una `nota` che
 *   chiede la sottocategoria: senza radice si perdevano anche le caratteristiche
 *   (marca, peso), e il modulo blocca gia' il salvataggio sulla sola radice
 *   degli alimentari;
 * - nessuna sottocategoria, e il prodotto sta gia' in una sottocategoria di
 *   quella radice → resta dov'e' (`tenuta`: non si riscrive e non si dice
 *   «categoria» aggiornata);
 * - nessuna sottocategoria, prodotto in un'altra radice → la radice, come prima:
 *   lo fermano i controlli della pubblicazione (allergeni, ingredienti), e la
 *   scheda della proposta lo dice con le stesse parole del server.
 * `null`: la radice proposta non esiste, non si scrive niente (come prima).
 */
/** L'inizio della nota «il prodotto resta dov'è» (sola radice proposta su un prodotto gia' nella sua sottocategoria). */
export const INIZIO_CATEGORIA_LASCIATA = 'Categoria lasciata in «';

// `restaDove` (solo con `tenuta`) NON è `nota`: `nota` è «la sottocategoria non c'è» e lo leggono anche le richieste
// dell'AD; la frase «resta dov'è» la leggono solo la chat e catalog-apply.
export type CategoriaDellaProposta = { id: string; tenuta?: true; nota?: string; restaDove?: string } | { motivo: string } | null;

export function categoriaDellaProposta(
  categories: CategoryRow[],
  slug: string,
  subName: string | null | undefined,
  attuale: string | null | undefined,
): CategoriaDellaProposta {
  const top = categories.find((c) => !c.parent_id && c.slug === slug);
  if (!top) return null;
  const figlie = categories.filter((c) => c.parent_id === top.id);
  const nomeSotto = typeof subName === 'string' ? subName.trim() : '';
  if (nomeSotto) {
    const norm = nomeSotto.toLowerCase();
    const sub = figlie.find((c) => c.name.trim().toLowerCase() === norm);
    if (sub) return { id: sub.id };
    const haCategoria = !!attuale && categories.some((c) => c.id === attuale);
    if (!haCategoria) {
      return { id: top.id, nota: `In «${top.name}» non c'è la sottocategoria «${nomeSotto}»: scegli tu quella giusta nel campo «Categoria»` };
    }
    // R02-001 — Frase corta e nome tagliato: il motivo viaggia in una risposta che `friendlyError` lascia passare
    // solo sotto i 200 caratteri, e il nome lo indovina il modello (può essere lungo). Insieme al prezzo fuori banda
    // la frase lunga finiva in «Qualcosa non ha funzionato».
    const nomeCorto = nomeSotto.length > 30 ? `${nomeSotto.slice(0, 29)}…` : nomeSotto;
    return {
      motivo: `Categoria NON cambiata: in «${top.name}» non c'è «${nomeCorto}». Scegli tu la sottocategoria nel campo «Categoria»`,
    };
  }
  const dentro = attuale ? figlie.find((c) => c.id === attuale) : undefined;
  if (dentro) {
    return {
      id: dentro.id,
      tenuta: true,
      restaDove: `${INIZIO_CATEGORIA_LASCIATA}${dentro.name}»: il prodotto resta dov'è, la sola «${top.name}» non lo sposta`,
    };
  }
  return { id: top.id };
}

/** L'id della categoria proposta, o `null` se non si scrive (vedi `categoriaDellaProposta`). */
function idDellaProposta(esito: CategoriaDellaProposta): string | null {
  return esito && 'id' in esito ? esito.id : null;
}

/** Risolve lo slug di una categoria di primo livello → il suo id. */
function resolveCategoryId(categories: CategoryRow[], slug: string): string | null {
  return categories.find((c) => !c.parent_id && c.slug === slug)?.id ?? null;
}

/**
 * 27/8/2026 (R145) — LA BANDA SUL PREZZO, IN UN POSTO SOLO.
 *
 * Stava dentro `resolveAiPatch`, cioe' solo sulla strada del server: i
 * suggerimenti che tornano al browser (migliora tutto, diagnosi, chat sul
 * prodotto, testo per Google, traduzione, codice a barre) li applicava il
 * modulo del prodotto, che sul prezzo non guardava niente. Uno zero perso dal
 * modello — 20 € che diventano 2 € — entrava in vetrina.
 *
 * Sopra questa soglia la decisione e' del negoziante, non del modello: il
 * prezzo non si applica e non si tronca nemmeno. Troncare avrebbe scritto
 * comunque un prezzo che nessuno ha deciso.
 */
export const BANDA_PREZZO_AI = 0.30;

/** Il prezzo pieno barrato non lo scrive l'AI: lo sconto e' una scelta del negozio. */
export const MOTIVO_PREZZO_PIENO_RIFIUTATO =
  'prezzo pieno barrato NON applicato: lo sconto lo decide il negozio, va scritto a mano';

/**
 * 30/8/2026 (R158) — LA MISURA DEL NOME E DELLA DESCRIZIONE, IN UN POSTO SOLO.
 *
 * Chi CREA un prodotto dalle foto tronca da sempre (`draftFromVision`); chi lo
 * MODIFICA — questa funzione — accettava qualunque lunghezza col solo controllo
 * «stringa non vuota» e la scriveva nel database, dove le due colonne sono
 * `text` senza vincolo. Un nome di diecimila caratteri entrava in vetrina, nei
 * risultati di ricerca, nelle email di conferma e nella pagina pubblica del
 * negozio.
 *
 * I due numeri stavano scritti a mano dentro `draftFromVision`. Adesso stanno
 * qui e li leggono tutte e due le strade, piu' il vincolo sulla tabella
 * (migrazione 149) che copre anche la scrittura diretta dal browser.
 */
export const MAX_NOME_PRODOTTO = 120;
export const MAX_DESCRIZIONE_PRODOTTO = 4000;

/**
 * 1673 · 1651 — Nome e descrizione proposti, letti UNA volta per server e modulo:
 * puliti e tagliati alla misura del database. Prima il modulo li scriveva interi
 * (un nome da 179 caratteri entrava nel campo) e il server li tagliava.
 */
export function testoDelPatch(v: unknown, massimo: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, massimo) : null;
}

/** Vero se il prezzo proposto si scosta dall'attuale piu' della banda. */
export function prezzoAiFuoriBanda(
  proposto: number,
  attuale: number | string | null | undefined,
): boolean {
  const partenza = Number(attuale ?? 0);
  if (!(partenza > 0)) return false; // prodotto nuovo: non c'e' niente da confrontare
  return Math.abs(proposto - partenza) / partenza > BANDA_PREZZO_AI;
}

/** Il motivo, scritto come lo legge il negoziante. */
export function motivoPrezzoRifiutato(proposto: number, attuale: number | string | null | undefined): string {
  const partenza = Number(attuale ?? 0);
  return `prezzo NON applicato (${formatPrice(partenza)} → ${formatPrice(proposto)}: oltre il ${Math.round(
    BANDA_PREZZO_AI * 100,
  )}%, va deciso a mano)`;
}

/**
 * Il filtro che il MODULO del prodotto passa sopra ogni suggerimento prima di
 * scriverlo nei campi. Toglie quello che non deve entrare — il prezzo fuori
 * banda e (R41) i campi dichiarativi di un alimento — e restituisce i motivi da
 * mostrare, con le stesse parole del server. Il valore dichiarativo proposto
 * resta scritto nel motivo: il negoziante lo vede e, se e' giusto, lo copia lui.
 */
export function patchAiPerIlForm<T extends { price?: number }>(
  patch: T,
  opts: { prezzoAttuale?: number | string | null },
): { patch: T; rifiutati: string[]; proposte: PropostaDichiarativa[] } {
  const rifiutati: string[] = [];
  const { patch: senzaDichiarazioni, scartati } = separaCampiDichiarativi(patch);
  const proposte: PropostaDichiarativa[] = [];
  for (const s of scartati) {
    const motivo = motivoDichiarazioneRifiutata(s);
    rifiutati.push(motivo);
    if (s.azione === 'scrivi' && s.valore) proposte.push({ chiave: s.chiave, valore: s.valore, motivo });
  }
  if (
    typeof senzaDichiarazioni.price === 'number' &&
    senzaDichiarazioni.price > 0 &&
    prezzoAiFuoriBanda(senzaDichiarazioni.price, opts.prezzoAttuale)
  ) {
    rifiutati.unshift(motivoPrezzoRifiutato(senzaDichiarazioni.price, opts.prezzoAttuale));
    const { price: _scartato, ...resto } = senzaDichiarazioni;
    return { patch: resto as T, rifiutati, proposte };
  }
  return { patch: senzaDichiarazioni, rifiutati, proposte };
}

/** Una dichiarazione che l'assistente proponeva e che nel modulo NON e' entrata. */
export type PropostaDichiarativa = { chiave: string; valore: string; motivo: string };

/**
 * R41 — Nel modulo, la dichiarazione proposta dall'assistente diventa una
 * PROPOSTA da confermare a mano: un avviso col valore e un pulsante «Usa questo
 * valore». Il campo si riempie solo se il negoziante lo preme, e anche allora
 * resta davanti ai suoi occhi fino al salvataggio.
 *
 * Qui si decide se il pulsante c'e' e cosa scrive: c'e' solo se il campo esiste
 * nella categoria del prodotto (un'«Allergeni» proposta per un tagliere non ha
 * dove andare), e una casella diventa vero o falso come quando la compila la
 * lettura della foto.
 */
export function propostaPerIlModulo(
  proposta: PropostaDichiarativa,
  campi: { key: string; type: string }[],
): { motivo: string; valore?: string | boolean } {
  const campo = campi.find((f) => f.key === proposta.chiave);
  if (!campo) return { motivo: proposta.motivo };
  const valore =
    campo.type === 'checkbox' ? attributoSpuntato(proposta.valore) : proposta.valore.trim();
  return { motivo: proposta.motivo, valore };
}

/**
 * Una scrittura che il modulo del prodotto fa nel suo stato. `etichetta` e' il
 * nome del campo come lo legge il negoziante.
 */
export type ScritturaModulo =
  | { campo: 'name' | 'description'; valore: string; etichetta: string }
  | { campo: 'price'; valore: number; etichetta: string }
  /** `valore: null` svuota il prezzo pieno barrato. */
  | { campo: 'compareAtPrice'; valore: number | null; etichetta: string }
  | { campo: 'unit'; valore: ProductUnit; etichetta: string }
  | { campo: 'condition'; valore: ProductCondition | ''; etichetta: string }
  /** `valore: null` = disponibilita' illimitata. */
  | { campo: 'stock'; valore: number | null; etichetta: string }
  | { campo: 'category_id'; valore: string; etichetta: string }
  | { campo: 'tags'; valore: string[]; etichetta: string }
  /** `valore: ''` toglie l'attributo. */
  | { campo: 'attributo'; chiave: string; valore: string | boolean; etichetta: string }
  | { campo: 'status'; valore: string; etichetta: string };

export type PianoPatchModulo = {
  /** Il patch dopo i filtri: e' cio' che puo' entrare nei campi. */
  patch: AiProductPatch;
  /** Cosa il modulo scrive, nell'ordine. */
  scritture: ScritturaModulo[];
  /**
   * Le etichette dei campi che il modulo scrive DAVVERO, una per scrittura.
   * Vuoto = nel modulo non e' cambiato niente, e nessuno deve dire «aggiornato».
   */
  cambiati: string[];
  /** Cio' che non entra e si dice con un avviso semplice (es. prezzo fuori banda). */
  avvisi: string[];
  /** Le dichiarazioni proposte: avviso lungo, col valore da usare se il campo esiste. */
  proposte: { chiave: string; motivo: string; valore?: string | boolean }[];
  /**
   * Tutto quello che il modulo NON ha scritto — `avvisi` e `proposte` insieme —
   * nella forma in cui resta a video nel riquadro «Da controllare» finche' il
   * negoziante non decide. Vedi `VoceDaControllare`.
   */
  daControllare: VoceDaControllare[];
  /**
   * Il pezzo del suggerimento che il modulo non scrive MAI — le dichiarazioni
   * (allergeni, ingredienti…) da scrivere o da togliere — rimesso in forma di
   * patch. Ripassato al modulo riapre gli stessi avvisi, col pulsante «Usa
   * questo valore», e non scrive niente: serve a ritrovare la proposta quando
   * l'avviso a tempo e' sparito. Vuoto = non c'e' niente da rivedere.
   */
  daRivedere: AiProductPatch;
  /**
   * Le etichette dei campi dichiarativi (allergeni, ingredienti...) che la
   * scheda ha, nella categoria che il prodotto ha DOPO il suggerimento: quella
   * scelta dal suggerimento, se il modulo l'ha presa, altrimenti quella di
   * prima. Vuoto = la scheda non ha dichiarazioni (un vaso, un libro).
   */
  dichiarazioniDellaCategoria: string[];
  /** 1701 — Dopo il suggerimento la scheda non ha ancora una categoria. */
  senzaCategoria?: boolean;
};

/**
 * 16/10/2026 — UNA COSA CHE L'ASSISTENTE PROPONEVA E CHE NELLA SCHEDA NON E'
 * ENTRATA, finche' il negoziante non decide.
 *
 * Prima ognuna era un avviso a comparsa con il suo orologio (15 secondi il
 * prezzo, 60 le dichiarazioni). La libreria degli avvisi ne mostra tre alla
 * volta: un codice a barre che portava allergeni, ingredienti, valori
 * nutrizionali e origine apriva cinque avvisi, e quelli in coda scadevano senza
 * essere mai comparsi, col loro «Usa questo valore». E le frasi fisse dei
 * pannelli («guarda l'avviso») rimandavano a un avviso che dopo un minuto non
 * c'era piu'.
 *
 * Adesso ogni cosa non scritta e' una riga del riquadro «Da controllare» nel
 * modulo: resta finche' il negoziante non preme «Usa questo valore» o la toglie
 * lui. `id` e' stabile: la stessa proposta ripassata (per esempio con «Rivedi
 * le proposte») prende il posto della vecchia invece di raddoppiare, e un nuovo
 * prezzo scartato prende il posto del vecchio.
 */
export type VoceDaControllare = {
  id: string;
  /** Cosa non e' stato scritto e perche', come lo legge il negoziante. */
  motivo: string;
  /** Solo se il campo esiste nella categoria: c'e' il pulsante «Usa questo valore». */
  chiave?: string;
  valore?: string | boolean;
};

/** Le righe vecchie restano, quelle con lo stesso `id` lasciano il posto alle nuove. */
export function unisciVociDaControllare(
  prima: VoceDaControllare[],
  nuove: VoceDaControllare[],
): VoceDaControllare[] {
  // Anche dentro le nuove vince l'ultima: un id compare una volta sola.
  const ultime = new Map<string, VoceDaControllare>();
  for (const v of nuove) {
    ultime.delete(v.id);
    ultime.set(v.id, v);
  }
  return [...prima.filter((v) => !ultime.has(v.id)), ...ultime.values()];
}

/**
 * Le dichiarazioni del suggerimento, rimesse in forma di patch con la chiave del
 * campo. Escono dallo stesso `separaCampiDichiarativi` che le toglie dal modulo:
 * quello che c'e' qui, il modulo non lo scrive per costruzione.
 */
function dichiarazioniDaRivedere(proposta: AiProductPatch): AiProductPatch {
  const { scartati } = separaCampiDichiarativi(proposta);
  const attributi: Record<string, string> = {};
  const daTogliere: string[] = [];
  for (const s of scartati) {
    if (s.azione === 'scrivi' && s.valore) attributi[s.chiave] = s.valore;
    else if (s.azione === 'togli' && !daTogliere.includes(s.chiave)) daTogliere.push(s.chiave);
  }
  const fuori: AiProductPatch = {};
  if (Object.keys(attributi).length > 0) fuori.attributes = attributi;
  if (daTogliere.length > 0) fuori.attributes_remove = daTogliere;
  return fuori;
}

/**
 * 16/10/2026 — IL MODULO DICE «AGGIORNATO» SOLO SE HA SCRITTO QUALCOSA.
 *
 * Il negoziante scrive nella chat del prodotto «aggiungi gli allergeni:
 * glutine». Il patch e' fatto solo di allergeni, che nel modulo non entrano
 * (R41): diventano una proposta col pulsante «Usa questo valore». Ma il modulo
 * contava come «campo aggiornato» anche ogni proposta scartata, e la chat
 * mostrava insieme la spunta verde «Campi aggiornati nel form» e l'avviso
 * «Allergeni NON compilato». Chi si fidava del verde salvava un prodotto senza
 * allergeni. Lo stesso con la diagnosi, «migliora», la voce e il codice a barre,
 * e — da prima — con un patch fatto solo di un prezzo fuori banda.
 *
 * Qui si decide, senza toccare lo stato del modulo, cosa il modulo scrive e cosa
 * dice. `cambiati` nasce dalle scritture e da nient'altro; quello che non entra
 * va in `avvisi` o in `proposte`, che il modulo mostra a parte. Le regole sui
 * campi sono quelle che il modulo applicava gia'.
 */
/**
 * 12/11/2026 (R04-020) — LE DUE REGOLE CHE IL MODULO E IL SERVER SCRIVEVANO
 * IN DUE COPIE DIVERSE, ADESSO IN UNA.
 *
 * ① La disponibilita' di un prodotto con varianti e' la somma delle varianti:
 *   il server ignorava quella proposta, il modulo la scriveva e diceva
 *   «aggiornata» (al salvataggio la somma la sostituiva).
 * ② Togliere un attributo che non c'e' non cambia niente: il server non lo
 *   contava, il modulo diceva «aggiornato».
 */
export function disponibilitaDalPatch(
  patch: AiProductPatch,
  haVarianti: boolean | null | undefined,
): { valore: number | null } | null {
  if (haVarianti) return null;
  if (patch.unlimited_stock === true) return { valore: null };
  if (typeof patch.stock === 'number' && patch.stock >= 0) return { valore: Math.trunc(patch.stock) };
  return null;
}

/**
 * 17/11/2026 (R03-018) — LE ULTIME REGOLE IN DUE COPIE, ADESSO IN UNA.
 *
 * Il modulo (`pianoPatchPerIlModulo`) e il server (`resolveAiPatch`) avevano
 * ancora ognuno la sua copia di tre regole, e due erano gia' diverse: il
 * prezzo pieno barrato proposto (il server diceva «NON applicato», il modulo
 * niente) e una caratteristica scritta e tolta nella stessa proposta (il
 * server la toglieva, il modulo la lasciava). Tag e caratteristiche da
 * scrivere erano la stessa riga copiata due volte. Adesso le leggono tutti e
 * due da qui.
 */
export function tagDelPatch(tags: readonly unknown[], opzioni: { maxLunghezza?: number } = {}): string[] {
  const next: string[] = [];
  for (const raw of tags) {
    // 27/11/2026 (R02-009) — Via anche gli spazi fra le virgole finali: «Dolci ,»
    // diventava «dolci » al primo passaggio e «dolci» al secondo. La chat la
    // passa una volta, il server una seconda: la scheda mostrava un doppione
    // che il server non salvava. Adesso un passaggio o due danno lo stesso.
    const t = String(raw).trim().toLowerCase().replace(/[\s,]+$/, '');
    // R02-011 — Il tetto per voce lo mettono le rotte che propongono i tag (seo, traduzione).
    if (t && (!opzioni.maxLunghezza || t.length <= opzioni.maxLunghezza) && !next.includes(t) && next.length < 15) next.push(t);
  }
  return next;
}

/** Le caratteristiche proposte che entrano nella scheda: campo della categoria, valore pieno e, per le scelte, ammesso. */
export function caratteristicheDaScrivere(
  attributes: AiProductPatch['attributes'],
  fields: readonly AttributeField[],
): { chiave: string; valore: string | boolean; etichetta: string }[] {
  const fuori: { chiave: string; valore: string | boolean; etichetta: string }[] = [];
  if (!attributes || typeof attributes !== 'object') return fuori;
  for (const [aiKey, rawValue] of Object.entries(attributes)) {
    const value = valoreAttributoDalPatch(rawValue);
    if (!value) continue;
    // 1687 — «Colore», «tipo prodotto»: la stessa lettura della chiave di ogni altra strada.
    const chiave = chiaveCampo(aiKey);
    const field = fields.find((f) => f.key === chiave);
    if (!field) continue;
    if (field.type === 'select' && !(field.options ?? []).includes(value)) continue;
    // Una casella si salva come vero/falso: «sì» scritto dall'assistente non resta testo.
    fuori.push({ chiave, valore: field.type === 'checkbox' ? attributoSpuntato(value) : value, etichetta: field.label });
  }
  return fuori;
}

/**
 * Il prezzo pieno barrato proposto: `togli` (null: l'AI lo puo' togliere),
 * `rifiutato` (un numero: lo sconto lo decide il negozio, 1/11/2026) o niente.
 */
export function prezzoPienoDalPatch(patch: AiProductPatch): 'togli' | 'rifiutato' | null {
  if (!('compare_at_price' in patch)) return null;
  if (patch.compare_at_price == null) return 'togli';
  return typeof patch.compare_at_price === 'number' && patch.compare_at_price > 0 ? 'rifiutato' : null;
}

/** Le chiavi da togliere che ci sono davvero (`attuali` assente = non si sa: tutte). */
export function attributiDaTogliere(
  patch: AiProductPatch,
  attuali: Record<string, unknown> | null | undefined,
  /**
   * Il modulo conta solo un campo pieno (un campo vuoto del form non e'
   * «qualcosa da togliere»); il server toglie anche una chiave vuota rimasta
   * nel JSON, come faceva prima.
   */
  opzioni: { soloPieni?: boolean } = { soloPieni: true },
): string[] {
  if (!Array.isArray(patch.attributes_remove)) return [];
  const fuori: string[] = [];
  for (const key of patch.attributes_remove) {
    const targetKey = chiaveCampo(String(key));
    if (fuori.includes(targetKey)) continue;
    if (attuali === undefined) { fuori.push(targetKey); continue; }
    const v = attuali?.[targetKey];
    const presente = !!attuali && targetKey in attuali;
    if (presente && (!opzioni.soloPieni || (v !== '' && v !== null && v !== undefined))) fuori.push(targetKey);
  }
  return fuori;
}

export function pianoPatchPerIlModulo(
  suggerimento: AiProductPatch,
  ctx: {
    prezzoAttuale?: number | string | null;
    categorie: CategoryRow[];
    categoriaAttuale: string | null | undefined;
    modo: 'create' | 'edit';
    /** R04-020 — Il prodotto ha varianti: la disponibilita' non si scrive. */
    haVarianti?: boolean;
    /** R04-020 — Gli attributi nel modulo adesso: si «toglie» solo cio' che c'e'. */
    attributiAttuali?: Record<string, unknown> | null;
  },
): PianoPatchModulo {
  // Come il server: la proposta si legge con `propostaLeggibile`, e le
  // dichiarazioni che la scheda non ha escono senza dire niente. Gli attributi
  // si validano contro i campi della categoria EFFETTIVA (quella dopo il cambio).
  const letta = propostaLeggibile(suggerimento);
  const campi = campiDopoLaProposta(ctx.categorie, letta, ctx.categoriaAttuale);
  const fields = campi ?? [];
  const proposta = senzaDichiarazioniFuoriScheda(letta, campi);
  const { patch, rifiutati, proposte } = patchAiPerIlForm(proposta, { prezzoAttuale: ctx.prezzoAttuale });
  const motiviConProposta = new Set(proposte.map((p) => p.motivo));
  const avvisi = rifiutati.filter((m) => !motiviConProposta.has(m));
  const scritture: ScritturaModulo[] = [];

  const nomeProposto = testoDelPatch(patch.name, MAX_NOME_PRODOTTO);
  if (nomeProposto) scritture.push({ campo: 'name', valore: nomeProposto, etichetta: 'nome' });
  const descrizioneProposta = testoDelPatch(patch.description, MAX_DESCRIZIONE_PRODOTTO);
  if (descrizioneProposta) scritture.push({ campo: 'description', valore: descrizioneProposta, etichetta: 'descrizione' });
  if (typeof patch.price === 'number' && patch.price > 0) {
    scritture.push({ campo: 'price', valore: patch.price, etichetta: 'prezzo' });
  }
  // 1/11/2026 — Un prezzo pieno barrato proposto dall'AI non entra nel
  // modulo: veniva dal mercato, non da uno sconto vero del negozio. L'AI puo'
  // solo toglierlo (null); metterlo resta una scelta a mano. R03-018 — e lo si
  // dice, con le parole del server.
  const prezzoPieno = prezzoPienoDalPatch(patch);
  if (prezzoPieno === 'togli') {
    scritture.push({ campo: 'compareAtPrice', valore: null, etichetta: 'prezzo pieno' });
  } else if (prezzoPieno === 'rifiutato') {
    avvisi.push(MOTIVO_PREZZO_PIENO_RIFIUTATO);
  }
  if (patch.unit && (PRODUCT_UNITS as readonly string[]).includes(patch.unit)) {
    scritture.push({ campo: 'unit', valore: patch.unit as ProductUnit, etichetta: 'unità' });
  }
  if ('condition' in patch) {
    if (patch.condition == null) {
      // «Togli la condizione»: si svuota, come sul server.
      scritture.push({ campo: 'condition', valore: '', etichetta: 'condizione' });
    } else {
      const testo = String(patch.condition).trim();
      const valore = condizioneDalSuggerimento(testo);
      // «usato» e «ricondizionato» non si scrivono (il menu non li offre e MyCity non vende
      // l'usato), ma il negoziante lo sa (2266). Un testo non riconosciuto si ignora: non
      // cancella quella già scritta (2268).
      if (valore === null) avvisi.push(motivoCondizioneScartata(testo));
      else if (valore !== '') scritture.push({ campo: 'condition', valore, etichetta: 'condizione' });
    }
  }
  const disponibilita = disponibilitaDalPatch(patch, ctx.haVarianti);
  if (disponibilita) scritture.push({ campo: 'stock', valore: disponibilita.valore, etichetta: 'disponibilità' });

  // Categoria → slug/sottocategoria su category_id.
  // 5/12/2026 — Una sottocategoria che non c'e' non porta sulla sola radice: si dice.
  if (patch.category_slug) {
    const esito = categoriaDellaProposta(ctx.categorie, patch.category_slug, patch.subcategory_name, ctx.categoriaAttuale);
    if (esito && 'motivo' in esito) avvisi.push(esito.motivo);
    else if (esito) {
      if (esito.nota) avvisi.push(esito.nota);
      if (esito.restaDove) avvisi.push(esito.restaDove);
      // Come il server: anche la categoria di adesso, se nominata, si scrive (come
      // prima); non si riscrive solo quando la sola radice lascia la sottocategoria.
      if (!esito.tenuta) scritture.push({ campo: 'category_id', valore: esito.id, etichetta: 'categoria' });
    }
  }

  if (Array.isArray(patch.tags)) {
    scritture.push({ campo: 'tags', valore: tagDelPatch(patch.tags), etichetta: 'tag' });
  }

  const caratteristiche = caratteristicheDaScrivere(patch.attributes, fields);
  for (const c of caratteristiche) scritture.push({ campo: 'attributo', ...c });
  // R03-018 — Come il server: si toglie guardando gli attributi DOPO le scritture
  // di questa proposta (una caratteristica scritta e tolta insieme si toglie).
  const attualiDopo =
    ctx.attributiAttuali === undefined
      ? undefined
      : { ...(ctx.attributiAttuali ?? {}), ...Object.fromEntries(caratteristiche.map((c) => [c.chiave, c.valore])) };
  for (const targetKey of attributiDaTogliere(patch, attualiDopo)) {
    scritture.push({ campo: 'attributo', chiave: targetKey, valore: '', etichetta: `rimosso ${targetKey}` });
  }

  if (ctx.modo === 'edit' && patch.status && (SELLER_STATUSES as readonly string[]).includes(patch.status)) {
    scritture.push({ campo: 'status', valore: patch.status, etichetta: 'stato' });
  }

  const proposteDelModulo = proposte.map((p) => ({ chiave: p.chiave, ...propostaPerIlModulo(p, fields) }));
  // Nell'ordine di `CAMPI_DICHIARATIVI`: per un alimento gli allergeni prima.
  const dichiarazioniDellaCategoria = CAMPI_DICHIARATIVI.flatMap((chiave) => {
    const campo = fields.find((f) => f.key === chiave);
    return campo ? [campo.label] : [];
  });
  // Il prezzo scartato ha un posto solo nel riquadro: un altro prezzo scartato
  // dopo prende il suo posto.
  const motivoPrezzo =
    typeof proposta.price === 'number' && proposta.price > 0 && patch.price === undefined
      ? motivoPrezzoRifiutato(proposta.price, ctx.prezzoAttuale)
      : null;
  const daControllare = unisciVociDaControllare(
    [],
    [
      ...avvisi.map((motivo) => ({ id: motivo === motivoPrezzo ? 'prezzo' : `avviso:${motivo}`, motivo })),
      ...proposteDelModulo.map(({ chiave, motivo, valore }) =>
        valore === undefined
          ? { id: `proposta:${chiave}`, motivo }
          : { id: `proposta:${chiave}`, motivo, chiave, valore },
      ),
    ],
  );

  return {
    patch,
    scritture,
    cambiati: scritture.map((s) => s.etichetta),
    avvisi,
    proposte: proposteDelModulo,
    daControllare,
    daRivedere: dichiarazioniDaRivedere(proposta),
    dichiarazioniDellaCategoria,
    // 1701 — La scheda resta senza categoria anche dopo il suggerimento.
    senzaCategoria: campi === null,
  };
}

/**
 * Quello che il modulo del prodotto restituisce a chi gli ha passato un
 * suggerimento («Migliora tutto», la diagnosi, la voce, la chat, il codice a
 * barre).
 */
export type EsitoPatchModulo = {
  /** Le etichette dei campi scritti davvero. Vuoto = nella scheda non e' cambiato niente. */
  cambiati: string[];
  /**
   * Quante cose il modulo ha lasciato da decidere a mano: una dichiarazione
   * proposta, un prezzo fuori banda, una dichiarazione che l'assistente voleva
   * togliere. E' il numero delle righe di `daControllare`.
   */
  inSospeso: number;
  /** Le righe che il modulo ha appena messo nel riquadro «Da controllare». */
  daControllare: VoceDaControllare[];
  /** Vedi `PianoPatchModulo.daRivedere`. */
  daRivedere: AiProductPatch;
  /** Vedi `PianoPatchModulo.dichiarazioniDellaCategoria`. */
  dichiarazioniDellaCategoria: string[];
  /** 1701 — Dopo il suggerimento la scheda non ha ancora una categoria. */
  senzaCategoria?: boolean;
};

/** L'esito di un piano, per chi chiama il modulo. */
export function esitoDelPiano(piano: PianoPatchModulo): EsitoPatchModulo {
  return {
    cambiati: piano.cambiati,
    inSospeso: piano.daControllare.length,
    daControllare: piano.daControllare,
    daRivedere: piano.daRivedere,
    dichiarazioniDellaCategoria: piano.dichiarazioniDellaCategoria,
    senzaCategoria: piano.senzaCategoria,
  };
}

/** Vero se nel suggerimento resta qualcosa da rivedere (vedi `daRivedere`). */
export function restaDaRivedere(patch: AiProductPatch | null | undefined): boolean {
  return !!patch && Object.keys(patch).length > 0;
}

export type AvvisoDopoIlPatch = {
  /** `successo` = avviso verde · `da-controllare` = avviso giallo · `neutro` = avviso semplice. */
  tono: 'successo' | 'da-controllare' | 'neutro';
  testo: string;
};

/**
 * 16/10/2026 — «LA SCHEDA E' GIA' A POSTO» ACCANTO A «ALLERGENI NON COMPILATO».
 *
 * Il fornaio apre la focaccia (5 €) e preme «Migliora tutto». L'assistente
 * propone gli allergeni «Glutine»: nel modulo non entrano (R41), diventano una
 * proposta col pulsante «Usa questo valore». Il modulo non ha scritto niente, e
 * il pannello leggeva «niente scritto» come «niente da fare»: diceva «Niente da
 * cambiare: la scheda e' gia' a posto» proprio mentre la proposta chiedeva di
 * compilare gli allergeni. Lo stesso con un prezzo di 50 € scartato, e con la
 * diagnosi («Niente da applicare»).
 *
 * Qui si decide la frase che segue l'applicazione di un suggerimento, la stessa
 * per tutti i pulsanti dell'assistente. Ognuno porta le sue due frasi — quella
 * per «ho scritto» e quella per «non c'era niente» — e la terza, «ci sono
 * proposte da controllare», e' comune: quando restano proposte aperte, la frase
 * «niente da fare» non esce mai.
 *
 * Dove rimanda (16/10/2026, giro di correzione): la frase diceva «guarda
 * l'avviso», e l'avviso spariva dopo 15 secondi mentre la frase restava fissa
 * in fondo a «Migliora tutto». Adesso le proposte stanno nel riquadro «Da
 * controllare», che resta finche' il negoziante non decide; e chi mostra la
 * frase in un posto che resta (il pannello) scrive l'elenco subito sotto e
 * chiede `dove: 'qui-sotto'`.
 */
export function avvisoDopoIlPatch(
  esito: Pick<EsitoPatchModulo, 'cambiati' | 'inSospeso'>,
  testi: { applicato: string; niente: string },
  dove: 'riquadro' | 'qui-sotto' = 'riquadro',
): AvvisoDopoIlPatch {
  const n = esito.inSospeso;
  const rimando =
    dove === 'qui-sotto'
      ? n === 1
        ? 'è scritta qui sotto'
        : 'sono scritte qui sotto'
      : n === 1
        ? 'la trovi nel riquadro «Da controllare»'
        : 'le trovi nel riquadro «Da controllare»';
  if (esito.cambiati.length > 0) {
    if (n <= 0) return { tono: 'successo', testo: testi.applicato };
    const coda =
      n === 1
        ? `C'è anche una proposta da controllare: ${rimando}`
        : `Ci sono anche ${n} proposte da controllare: ${rimando}`;
    return { tono: 'successo', testo: `${testi.applicato}. ${coda}` };
  }
  if (n > 0) {
    return {
      tono: 'da-controllare',
      testo:
        n === 1
          ? `C'è una proposta da controllare: ${rimando}`
          : `Ci sono ${n} proposte da controllare: ${rimando}`,
    };
  }
  return { tono: 'neutro', testo: testi.niente };
}

export type MessaggioDellaChat = {
  /** Il testo della bolla dell'assistente. */
  testo: string;
  /** Le righe fisse sotto la bolla: cosa NON e' stato scritto nella scheda. */
  nonScritto: string[];
  /** Vero = la spunta «Campi aggiornati nel form»: il modulo ha scritto qualcosa. */
  aggiornato: boolean;
};

/**
 * 16/10/2026 — LA CHAT DICEVA «HO AGGIUNTO GLI ALLERGENI», E NEL MODULO NON
 * C'ERANO.
 *
 * Il fornaio apre la Focaccia, che ha gia' gli allergeni «glutine», e scrive
 * nella chat del prodotto «gli allergeni sono glutine e sesamo». L'assistente
 * propone `allergeni: "glutine, sesamo"` e risponde «Fatto! Ho aggiunto gli
 * allergeni: glutine e sesamo». Nel modulo gli allergeni non entrano (R41): il
 * campo resta «glutine». Ma la bolla mostrava la risposta del modello cosi'
 * com'era, e la frase restava li' anche dopo che l'avviso col valore era
 * sparito. Lui la leggeva e salvava; il controllo prima della pubblicazione
 * guarda solo che il campo non sia vuoto, e «glutine» basta. Un allergico al
 * sesamo si fidava della scheda.
 *
 * Il modello scrive quello che vuole; quello che e' successo lo sa il modulo.
 * Quando il modulo ha lasciato fuori qualcosa che l'assistente proponeva, le
 * parole del modello non si mostrano: la bolla dice quali campi sono cambiati
 * davvero, e sotto c'e' una riga fissa per ogni cosa NON scritta, con il modo
 * di confermarla. Quando il modulo ha scritto tutto, la risposta resta quella
 * del modello.
 */
export function messaggioDellaChatDopoIlPatch(
  risposta: string,
  esito: Pick<EsitoPatchModulo, 'cambiati' | 'daControllare'>,
  /** La proposta conteneva qualcosa da scrivere. */
  proponeva = false,
): MessaggioDellaChat {
  const aggiornato = esito.cambiati.length > 0;
  // 1676 — Proposta piena, scheda intatta, niente da controllare: il modulo ha
  // scartato tutto in silenzio (un'opzione fuori elenco, una categoria che non
  // c'è). Il «Fatto!» del modello direbbe il falso.
  if (proponeva && !aggiornato && esito.daControllare.length === 0) {
    return {
      testo: 'Nella scheda non è cambiato niente: la proposta non si poteva scrivere (per esempio un valore che non è fra quelli possibili). Scrivilo tu nel campo.',
      nonScritto: [],
      aggiornato: false,
    };
  }
  if (esito.daControllare.length === 0) return { testo: risposta, nonScritto: [], aggiornato };
  // La sola radice proposta su un prodotto che sta gia' nella sua sottocategoria: non c'e' niente
  // da scrivere ne' da confermare, il prodotto resta dov'e' e la chat lo dice.
  if (!aggiornato && esito.daControllare.every((v) => v.motivo.startsWith(INIZIO_CATEGORIA_LASCIATA))) {
    return { testo: `${esito.daControllare.map((v) => v.motivo).join('. ')}.`, nonScritto: [], aggiornato: false };
  }
  return {
    testo: aggiornato
      ? `Campi cambiati nella scheda: ${esito.cambiati.join(', ')}. Il resto della proposta NON è stato scritto.`
      : 'Nella scheda non è cambiato niente: la proposta NON è stata scritta.',
    nonScritto: esito.daControllare.map((v) =>
      v.valore === undefined
        ? v.motivo
        : `${v.motivo}. Se è giusto, lo confermi tu con «Usa questo valore», nel riquadro «Da controllare»`,
    ),
    aggiornato,
  };
}

export function resolveAiPatch(opts: {
  patch: AiProductPatch;
  current: CurrentProduct;
  categories: CategoryRow[];
}): ResolvedPatch {
  const { current, categories } = opts;
  const update: Record<string, unknown> = {};
  const changed: string[] = [];
  const rifiutati: CampoRifiutato[] = [];
  let restaDove: string | undefined;
  let sottocategoriaMancante: string | undefined;

  // La proposta si legge con `propostaLeggibile`, come la leggono la chat e il
  // modulo: una voce scritta male sparisce invece di far cadere la rotta. Le
  // dichiarazioni per un campo che la scheda non ha escono senza dire niente
  // (`senzaDichiarazioniFuoriScheda`).
  const letta = propostaLeggibile(opts.patch);
  const campi = campiDopoLaProposta(categories, letta, current.category_id);
  const fields = campi ?? [];
  // R41 — Prima di tutto si tolgono le dichiarazioni: da qui in giu' il patch
  // non le contiene piu', ne' in scrittura ne' in rimozione.
  const { patch, scartati } = separaCampiDichiarativi(senzaDichiarazioniFuoriScheda(letta, campi));
  const protetti = Array.from(new Set(scartati.map((s) => s.etichetta)));
  for (const s of scartati) changed.push(motivoDichiarazioneRifiutata(s));

  if (typeof patch.name === 'string' && patch.name.trim()) {
    // R158 — Il taglio e' lo stesso che fa chi crea il prodotto dalle foto.
    update.name = testoDelPatch(patch.name, MAX_NOME_PRODOTTO);
    changed.push('nome');
  }
  if (typeof patch.description === 'string' && patch.description.trim()) {
    update.description = testoDelPatch(patch.description, MAX_DESCRIZIONE_PRODOTTO);
    changed.push('descrizione');
  }
  if (typeof patch.price === 'number' && patch.price > 0) {
    // 192 — Banda di sicurezza sul prezzo proposto dal modello. La regola sta
    // in `prezzoAiFuoriBanda`, e da li' la legge anche il modulo del prodotto
    // nel browser (R145): finche' era scritta solo qui, meta' dei suggerimenti
    // non ci passava.
    if (prezzoAiFuoriBanda(patch.price, current.price)) {
      const motivo = motivoPrezzoRifiutato(patch.price, current.price);
      changed.push(motivo);
      rifiutati.push({ campo: 'price', motivo });
    } else {
      update.price = patch.price;
      changed.push('prezzo');
    }
  }
  const prezzoPieno = prezzoPienoDalPatch(patch);
  if (prezzoPieno === 'togli') {
    update.compare_at_price = null;
    changed.push('prezzo pieno');
  } else if (prezzoPieno === 'rifiutato') {
    // 1/11/2026 — Uno sconto barrato inventato dall'AI non si scrive mai:
    // si dice perche', cosi' la chat non lo da' per fatto.
    changed.push(MOTIVO_PREZZO_PIENO_RIFIUTATO);
    rifiutati.push({ campo: 'compare_at_price', motivo: MOTIVO_PREZZO_PIENO_RIFIUTATO });
  }
  if (patch.unit && (PRODUCT_UNITS as readonly string[]).includes(patch.unit)) {
    update.unit = patch.unit;
    changed.push('unità');
  }
  if ('condition' in patch) {
    if (patch.condition == null) {
      update.condition = null;
      changed.push('condizione');
    } else {
      // «usato» e «ricondizionato» si scartano senza scrivere: un prodotto vecchio che li ha già
      // non perde il valore, e uno nuovo non li prende dall'assistente. Lo si dice (2266);
      // un testo non riconosciuto si ignora invece di svuotare la condizione (2268).
      const testo = String(patch.condition).trim();
      const norm = condizioneDalSuggerimento(testo);
      if (norm === null) {
        rifiutati.push({ campo: 'condition', motivo: motivoCondizioneScartata(testo) });
      } else if (norm !== '') {
        update.condition = norm;
        changed.push('condizione');
      }
    }
  }

  // Stock: ignorato sui prodotti con varianti (lo stock è la somma delle
  // varianti, riallineato dal trigger DB).
  const disponibilita = disponibilitaDalPatch(patch, current.has_variants);
  if (disponibilita) {
    update.stock = disponibilita.valore;
    changed.push('disponibilità');
  }

  // Categoria → risolvi slug/sottocategoria su category_id. Gli attributi si
  // validano contro la categoria EFFETTIVA (post-cambio): sono i `fields` qui sopra.
  // 5/12/2026 — Qui si scrive sul database (chat, modifiche in massa, lotto): una
  // sottocategoria che non c'e' non si scrive, e la sola radice non toglie la
  // sottocategoria di adesso. Il prodotto resta dov'e' e il negoziante legge perche'.
  if (patch.category_slug) {
    const esito = categoriaDellaProposta(categories, patch.category_slug, patch.subcategory_name, current.category_id);
    if (esito && 'motivo' in esito) {
      changed.push(esito.motivo);
      rifiutati.push({ campo: 'category_id', motivo: esito.motivo });
    } else if (esito && esito.tenuta) {
      // Il prodotto resta dov'e': non si scrive, ma si dice (prima la rotta rispondeva
      // «nessuna modifica valida» e la chat invitava a scriverla a mano).
      // Non va in `changed` né in `rifiutati`: li leggono anche le richieste dei negozi dell'AD, che li
      // prenderebbero per un errore. La frase ha un campo suo.
      restaDove = esito.restaDove;
    } else if (esito && !esito.tenuta) {
      // Anche se e' la categoria di adesso («lasciala in Panificio»): si scrive come
      // prima, cosi' la rotta risponde «salvato» e non «nessuna modifica valida».
      update.category_id = esito.id;
      changed.push('categoria');
      // R02-003 — Prodotto senza categoria e sottocategoria che non c'è: si scrive la sola radice, ma lo si dice,
      // con le parole che il modulo mostra, nel campo `sottocategoriaMancante` (vedi `ResolvedPatch`).
      if (esito.nota) sottocategoriaMancante = esito.nota;
    }
  }

  if (Array.isArray(patch.tags)) {
    update.tags = tagDelPatch(patch.tags);
    changed.push('tag');
  }

  // Attributi: parti dallo stato attuale e applica set/rimozioni, validando i
  // set contro i campi della categoria effettiva.
  const hasAttrSet = patch.attributes && typeof patch.attributes === 'object';
  const hasAttrRemove = Array.isArray(patch.attributes_remove) && patch.attributes_remove.length > 0;
  if (hasAttrSet || hasAttrRemove) {
    const merged: Record<string, unknown> = { ...(current.attributes ?? {}) };
    const primaDegliAttributi = changed.length;
    if (hasAttrSet) {
      // R03-018 — La stessa regola del modulo (`caratteristicheDaScrivere`).
      for (const c of caratteristicheDaScrivere(patch.attributes, fields)) {
        merged[c.chiave] = c.valore;
        changed.push(c.etichetta);
      }
    }
    if (hasAttrRemove) {
      for (const targetKey of attributiDaTogliere(patch, merged, { soloPieni: false })) {
        delete merged[targetKey];
        changed.push(`rimosso ${targetKey}`);
      }
    }
    // 1687 — Senza nessuna caratteristica entrata, attributes non va in update:
    // altrimenti la chat diceva «Modifiche salvate» senza aver cambiato niente.
    if (changed.length > primaDegliAttributi) update.attributes = merged;
  }

  if (patch.status && (SELLER_STATUSES as readonly string[]).includes(patch.status)) {
    update.status = patch.status;
    changed.push('stato');
  }

  return {
    update,
    changed,
    protetti,
    rifiutati,
    ...(restaDove ? { restaDove } : {}),
    ...(sottocategoriaMancante ? { sottocategoriaMancante } : {}),
  };
}
