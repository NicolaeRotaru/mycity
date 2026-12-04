import { MARKETPLACE_FEE_BPS } from '@/lib/constants';
import { formatPriceFromCents } from '@/lib/format';
import { fraseAttesaBonifico } from '@/lib/stripe/tempi-bonifico';
import { ABBONAMENTO_NEGOZI_ACCESO, CARTA_ACCESA } from '@/lib/funzioni-al-lancio';

/**
 * 31/8/2026 (R037) — SULLA PAGINA DEI SUOI SOLDI PROMETTEVAMO AL NEGOZIO L'8%,
 * E IN CASSA NE TRATTENEVAMO IL 10.
 *
 * La stessa frase sbagliata viveva in due posti. Nel Centro venditori e' stata
 * raddrizzata il 30/8 (app/seller/help/domande.ts, che adesso prende la
 * percentuale da `MARKETPLACE_FEE_BPS`), ma qui — sulla pagina «Guadagni», cioe'
 * proprio dove il negoziante va a controllare quanto gli arriva — il numero era
 * ancora battuto a mano: «solo l'8% del venduto». Il difetto e' stato dichiarato
 * chiuso mentre era vivo per meta', perche' la prova di allora leggeva una
 * pagina sola.
 *
 * Su mille euro di venduto sono venti euro al mese di differenza fra quello che
 * il negoziante legge e quello che gli arriva sul conto: se ne accorge da solo
 * guardando il bonifico, e da li' in poi non crede piu' a nessun altro numero
 * che gli scriviamo.
 *
 * Il testo vive qui, fuori dalla pagina, per due motivi — gli stessi di
 * domande.ts: la percentuale nasce dalla costante che fa i conti veri, e una
 * prova puo' leggere davvero la frase che il negoziante ha sotto gli occhi
 * (dentro il JSX non la saprebbe aprire).
 */

/** La commissione come la legge una persona: 10 quando i punti base sono 1000. */
export const COMMISSIONE_PERCENTO = MARKETPLACE_FEE_BPS / 100;

/**
 * «l'8%» ma «il 10%»: in italiano l'articolo segue come si PRONUNCIA il numero,
 * non come si scrive. Senza questa riga il giorno che la commissione cambia la
 * frase diventerebbe «il 8%» — e una promessa scritta male proprio sui soldi si
 * legge come una promessa poco seria. Vale per le percentuali da 0 a 100, le
 * uniche che abbiano senso per una commissione.
 */
function siPronunciaConVocale(percento: number): boolean {
  const intero = Math.trunc(percento);
  return intero === 1 || intero === 8 || intero === 11 || intero === 18 || (intero >= 80 && intero <= 89);
}

function articoloDavantiA(percento: number): string {
  return siPronunciaConVocale(percento) ? "l'" : 'il ';
}

/**
 * 31/8/2026 (R037) — LA PERCENTUALE CHE IL NEGOZIO LEGGE PRIMA DI FIRMARE.
 *
 * La stessa promessa era battuta a mano in altri quattro punti, fuori da questa
 * pagina: due sul modulo di candidatura (/sell, dove il negozio legge le
 * condizioni PRIMA di decidere), una sulla porta dell'area venditori e una sul
 * banner dell'abbonamento. Oggi il numero e' giusto in tutti e quattro, quindi
 * non stiamo dicendo niente di falso — ma quattro copie a mano si aggiornano una
 * per una, e il giorno che la commissione cambia ne resta indietro qualcuna:
 * e' esattamente cosi' che e' nato questo difetto, con «l'8%» promesso e il 10%
 * trattenuto.
 *
 * Percio' la difesa non e' controllare che le quattro copie siano allineate: e'
 * togliere la possibilita' di scriverle. Da qui in avanti chi vuole cambiare la
 * commissione ha un posto solo dove mettere le mani — `MARKETPLACE_FEE_BPS`,
 * la riga che divide i soldi veri di ogni ordine — e le pagine la seguono da
 * sole.
 *
 * Va infilata dov'era il numero: «commissione ___ sulle vendite», «la
 * commissione sulle vendite e' ___». La preposizione viaggia insieme al numero
 * perche' in italiano segue come lo si PRONUNCIA: «del 10%» ma «dell'8%».
 */
export const COMMISSIONE_DEL_PERCENTO = `${siPronunciaConVocale(COMMISSIONE_PERCENTO) ? "dell'" : 'del '}${COMMISSIONE_PERCENTO}%`;

/**
 * Un paragrafo della spiegazione: `forte` e' la parte in grassetto sulla pagina.
 * Sta spezzato in tre perche' il grassetto resti dov'era senza che la frase
 * debba diventare JSX — e quindi illeggibile a una prova.
 */
/**
 * IL PREZZO PER I NEGOZI, IN UNA FRASE SOLA — 31/10/2026 (ondata 6).
 *
 * Il sito diceva ai negozi cinque prezzi diversi: «zero commissioni» in home,
 * «Apri gratis… Nessuna commissione mensile» nell'anteprima di /sell, «0€ di
 * commissioni mensili» in «Chi siamo», «Nessun costo mensile» nell'aiuto e qui
 * sotto, e «Abbonamento €50/mese» nell'area venditori. Il prezzo firmato da Nicola
 * il 26/10 (fatti pricing.abbonamento e pricing.commissione) è uno: 50 € al mese di
 * listino, sospeso finché il negozio non incassa con MyCity, più il 10% solo sul
 * venduto tramite MyCity (l'IVA: vedi IVA_SULLA_COMMISSIONE qui sotto). Adesso ogni pagina legge questa frase,
 * e se l'abbonamento si accende (`ABBONAMENTO_NEGOZI_ACCESO`) la frase cambia da sola.
 * Prova: tests/unit/ai-negozi-diciamo-un-prezzo-solo.test.tsx
 */
/**
 * 12/11/2026 (R10-005) — L'IMPORTO VERO, IN CENTESIMI: E' QUELLO CHE LA CASSA MANDA A STRIPE.
 * Il prezzo scritto nelle pagine si ricava da qui, cosi' il giorno che l'addebito cambia
 * cambia anche quello che il negozio legge (prima i posti erano sei, e uno era l'addebito).
 */
export const ABBONAMENTO_CENTESIMI_MESE = 5000;
export const PREZZO_ABBONAMENTO_MESE = formatPriceFromCents(ABBONAMENTO_CENTESIMI_MESE);

/**
 * Come si scrive l'IVA sulla commissione. I Termini dicevano «IVA esclusa» mentre le pagine
 * dicevano «IVA inclusa»: adesso tutte e due le leggono da qui.
 *
 * 28/11/2026 (R13-022) — Il fatto pricing.commissione, nella versione dell'1/11, SOSPENDE la
 * dicitura «IVA inclusa» finché il commercialista non conferma il regime (col forfettario la
 * commissione non ha IVA). Qui c'era ancora «IVA inclusa», dalla versione del 26/10: finiva nella
 * frase del prezzo ai negozi, in Guadagni e nel §9 dei Termini. Finché la risposta non c'è, la frase
 * è neutra e vera in tutti e due i regimi. Quando il commercialista risponde, si cambia qui (e si
 * alza la versione dei Termini).
 */
export const IVA_SULLA_COMMISSIONE = 'IVA secondo il regime fiscale di MyCity';

function fraseCanone(abbonamentoAcceso: boolean): string {
  return abbonamentoAcceso
    // 5/11/2026 — La regola firmata (pricing.abbonamento): sospeso finché il
    // negozio non incassa con MyCity, non «dopo l'approvazione».
    ? `Abbonamento ${PREZZO_ABBONAMENTO_MESE}/mese, che parte solo dopo il tuo primo incasso con MyCity.`
    // 4/12/2026 — Diceva «Nessun canone finché non incassi con MyCity», come se un canone arrivasse
    // dopo il primo incasso. Dal 2/12 stare su MyCity è gratis (lib/agenzia/solo-mycity.ts, Nicola
    // 1/12: «My City è gratuita, sono i servizi che offriamo a avere dei costi»): si paga solo la
    // commissione sul venduto. I servizi dell'agenzia sono un'altra cosa, e si scelgono a parte.
    : 'Stare su MyCity è gratis, senza canone.';
}

export function frasePrezzoNegozi(abbonamentoAcceso: boolean = ABBONAMENTO_NEGOZI_ACCESO): string {
  const commissione = `Paghi ${articoloDavantiA(COMMISSIONE_PERCENTO)}${COMMISSIONE_PERCENTO}% solo su quello che vendi tramite MyCity, ${IVA_SULLA_COMMISSIONE}.`;
  return `${fraseCanone(abbonamentoAcceso)} ${commissione}`;
}

/** Il canone come lo dicono le pagine e i Termini: segue l'interruttore dell'abbonamento. */
export const CANONE_NEGOZI = fraseCanone(ABBONAMENTO_NEGOZI_ACCESO);

/** La frase che leggono home, /sell, FAQ, aiuto e area venditori. */
export const FRASE_PREZZO_NEGOZI = frasePrezzoNegozi();

export type ParagrafoCommissione = {
  prima: string;
  forte: string;
  dopo: string;
  /** Di cosa parla: chi mostra solo i tempi del bonifico lo cerca per nome. */
  tema?: 'commissione' | 'bonifico';
};

/**
 * QUANDO ARRIVANO I SOLDI AL NEGOZIO — 31/10/2026 (ondata 4).
 *
 * Qui c'era «Il bonifico parte in automatico circa un'ora dopo la consegna».
 * Un'ora dopo la consegna parte solo lo spostamento interno a Stripe, dal conto
 * di MyCity a quello del negozio: in BANCA i soldi arrivano giorni dopo, col
 * calendario dei versamenti di Stripe. E al lancio la carta è spenta: i clienti
 * pagano in contanti e il bonifico lo fa MyCity ogni lunedì, per le consegne
 * della settimana prima (scelta di Nicola del 31/10/2026). Un negoziante che
 * guarda la banca un'ora dopo e non trova niente smette di fidarsi.
 */
function paragrafoBonifico(cartaAccesa: boolean): ParagrafoCommissione {
  const reso = ' In caso di reso o contestazione la quota corrispondente viene trattenuta o recuperata.';
  if (!cartaAccesa) {
    return {
      tema: 'bonifico',
      prima: 'Al lancio i clienti pagano in contanti alla consegna: ',
      forte: 'il bonifico sul tuo IBAN te lo facciamo ogni lunedì',
      dopo: `, per le consegne della settimana prima.${reso}`,
    };
  }
  const quando = fraseAttesaBonifico();
  return {
    tema: 'bonifico',
    prima: `${quando.charAt(0).toUpperCase()}${quando.slice(1)} `,
    forte: 'la tua parte passa sul tuo conto Stripe',
    dopo: `; sul conto in banca arriva dopo, secondo il calendario dei versamenti di Stripe (di solito qualche giorno lavorativo, la prima volta di più).${reso}`,
  };
}

/**
 * E' una funzione e non una costante perche' anche i tempi del bonifico non si
 * riscrivono qui: li dice `fraseAttesaBonifico()`, dove quel numero e' stato
 * deciso.
 */
export function spiegazioneCommissione(
  cartaAccesa: boolean = CARTA_ACCESA,
  abbonamentoAcceso: boolean = ABBONAMENTO_NEGOZI_ACCESO,
): ParagrafoCommissione[] {
  return [
    {
      tema: 'commissione',
      prima: 'Su MyCity paghi ',
      forte: `solo ${articoloDavantiA(COMMISSIONE_PERCENTO)}${COMMISSIONE_PERCENTO}% del venduto`,
      dopo: ` realmente concluso tramite MyCity, ${IVA_SULLA_COMMISSIONE} (non rimborsi, non ordini annullati). ${fraseCanone(abbonamentoAcceso)}`,
    },
    paragrafoBonifico(cartaAccesa),
  ];
}

/** La frase intera, come la legge il negoziante: grassetto compreso. */
export const testoIntero = (p: ParagrafoCommissione): string => `${p.prima}${p.forte}${p.dopo}`;
