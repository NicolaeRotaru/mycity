/**
 * Cosa vuol dire «fatturato» per un negozio, deciso una volta.
 *
 * Perché serve questo file: le tre pagine del venditore ne davano tre
 * definizioni diverse, e mostravano tre numeri diversi per lo stesso mese.
 *
 *   · Riepilogo  → somma di prezzo × quantità di TUTTI gli articoli, senza
 *     guardare lo stato dell'ordine: dentro c'erano anche gli annullati e i non
 *     pagati. Il numero più alto dei tre, quello che si guarda con piacere.
 *   · Andamento  → somma del totale degli ordini CONSEGNATI, spedizione e quota
 *     di consegna comprese: cioè soldi che non sono del negozio.
 *   · Incassi    → somma del totale, meno la commissione: l'unico dei tre vicino
 *     a quello che arriva in banca.
 *
 * Con tre numeri il negoziante non sa a quale credere, e chi decide i prezzi
 * neanche. Qui si fissano due grandezze, distinte e dette per nome:
 *
 *   incassato     = quanto ha incassato il marketplace su quegli ordini (lordo,
 *                   credito MyCity compreso), MENO quello che è tornato
 *                   indietro al cliente
 *   tuoNetto      = quanto resta al negozio, togliendo commissione, spedizione
 *                   e quota di consegna
 *
 * Regola comune: si contano SOLO gli ordini pagati e non annullati. Un ordine
 * annullato non è fatturato di nessuno.
 *
 * 3/9/2026 — E il rimborso scende dall'incassato. Prima no: un ordine da 100 €
 * rimborsato per 40 restava 100 qui dentro, mentre la pagina Guadagni lo
 * contava 60. Il negoziante vedeva due cifre diverse per lo stesso mese, e
 * quella grossa era quella falsa.
 */

import { formatPriceFromCents } from '@/lib/format';

export type OrdinePerMetriche = {
  total_price: number | string | null;
  /**
   * 5/11/2026 — Il netto del negozio scritto sull'ordine e quanto gliene e'
   * stato ripreso. Se ci sono, il netto si legge da qui (la stessa regola della
   * pagina Guadagni, `nettoDopoStorni`): un rimborso toglie al negozio solo la
   * sua quota, e l'euro della veloce reso non gli toglie niente.
   */
  seller_payout_cents?: number | null;
  seller_payout_reversed_cents?: number | null;
  delivery_status?: string | null;
  payment_status?: string | null;
  application_fee_cents?: number | null;
  shipping_cost?: number | string | null;
  delivery_fee_cents?: number | null;
  /**
   * Quanto e' tornato indietro al cliente su questo ordine, in centesimi.
   *
   * 3/9/2026 — QUESTO CAMPO NON C'ERA, E PER COSTRUZIONE LA METRICA NON POTEVA
   * SAPERE DEI RIMBORSI. Un ordine da 100 euro rimborsato per 40 entrava per
   * 100: il cruscotto del negozio mostrava 40 euro che il negozio non ha, e la
   * pagina Guadagni — che il rimborso lo sottraeva — ne mostrava un altro.
   * Stesso mese, stesso negozio, due cifre diverse in due pagine dello stesso
   * pannello.
   */
  refunded_amount_cents?: number | null;
  /**
   * Quanto il cliente ha pagato col credito MyCity su questo ordine, in centesimi.
   *
   * 1/11/2026 — Negli ordini in contanti `total_price` e' scritto DOPO aver tolto
   * il credito: e' la cassa che il fattorino deve riportare, non quello che il
   * cliente ha speso. Commissione e quota del negozio invece nascono sul lordo
   * (app/api/orders/cod/route.ts). Contare solo `total_price` faceva vedere al
   * negoziante meno di quello che riceve: 50 euro pagati con 20 di credito
   * entravano per 30, e il suo netto scendeva di 20.
   */
  wallet_applied_cents?: number | null;
  /** 'cod' (contanti) o 'card': serve a riconoscere il contante ancora da incassare (R13-007). */
  payment_method?: string | null;
  created_at?: string | null;
};

/** Un ordine conta nel fatturato? */
export function ordineContaNelFatturato(o: OrdinePerMetriche): boolean {
  const annullato = o.delivery_status === 'CANCELED';
  const pagato = o.payment_status === 'PAID' || o.payment_status === 'PARTIALLY_REFUNDED';
  return !annullato && pagato;
}

/**
 * 28/11/2026 (R13-007, onda 3) — UN ORDINE IN CONTANTI È RICEVUTO PRIMA DI ESSERE INCASSATO.
 *
 * Un ordine in contanti nasce PENDING e diventa PAID solo quando il fattorino conferma l'incasso (o
 * il cliente ritira in negozio). Il cruscotto contava gli ordini con la regola del fatturato: alle 9
 * il fornaio con tre ordini in contanti da preparare leggeva «Oggi € 0,00 · 0 ordini». Due grandezze,
 * dette per nome: il fatturato (`ordineContaNelFatturato`, i soldi entrati) e gli ordini RICEVUTI,
 * cioè non annullati e pagati, oppure in contanti ancora da incassare.
 */
export function ordineRicevuto(o: OrdinePerMetriche): boolean {
  if (o.delivery_status === 'CANCELED') return false;
  return ordineContaNelFatturato(o) || contantiDaIncassare(o);
}

/**
 * La riga sotto il netto nel cruscotto: quanti ordini ricevuti e, se ci sono contanti ancora da
 * incassare, quanto resterà al negozio su quelli. «1 ordine», non «1 ordini».
 */
export function sottotitoloOrdini(ricevuti: number, daIncassareCents: number): string {
  const ordini = `${ricevuti} ${ricevuti === 1 ? 'ordine' : 'ordini'} · al netto`;
  return daIncassareCents > 0 ? `${ordini} · ${formatPriceFromCents(daIncassareCents)} in contanti da incassare` : ordini;
}

/** Un ordine in contanti, non annullato, il cui incasso non è ancora confermato. */
function contantiDaIncassare(o: OrdinePerMetriche): boolean {
  return o.delivery_status !== 'CANCELED' && o.payment_method === 'cod' && o.payment_status === 'PENDING';
}

function cent(v: number | string | null | undefined): number {
  return Math.round(Number(v ?? 0) * 100);
}

/**
 * QUANTO E' ENTRATO DAVVERO SU UN ORDINE — la definizione, una sola volta.
 *
 * Il totale che il cliente ha pagato, meno quello che gli e' stato restituito.
 * Sotto zero non si va: un rimborso non puo' generare un debito del negozio.
 *
 * Questa riga esisteva gia', ma in un altro file (lib/guadagni/negozio.ts) e
 * solo li'. Il cruscotto e la pagina Andamento sommavano `total_price` intero,
 * quindi lo stesso mese usciva con due cifre diverse a seconda della pagina
 * aperta. Adesso il conto e' scritto qui e lo chiamano tutti: perche' due
 * numeri tornino a divergere bisognerebbe scrivere una seconda formula, e la
 * prova in tests/unit/il-rimborso-al-cliente-scende-dai-guadagni-del-negozio
 * diventa rossa se qualcuno ci prova.
 */
export function incassatoDellOrdineCents(o: OrdinePerMetriche): number {
  // Il credito MyCity e' pagamento vero: torna dentro, come il contante e la carta.
  const pagatoCents = cent(o.total_price) + Math.max(0, o.wallet_applied_cents ?? 0);
  return Math.max(0, pagatoCents - (o.refunded_amount_cents ?? 0));
}

export type MetricheVenditore = {
  /** Ordini contati nel fatturato (pagati e non annullati). */
  ordini: number;
  /** R13-007 — Ordini ricevuti: quelli del fatturato più i contanti ancora da incassare. */
  ricevuti: number;
  /** R13-007 — Quanto resterà al negozio sui contanti ancora da incassare, in centesimi. */
  daIncassareCents: number;
  /** Totale incassato dal marketplace su quegli ordini, in centesimi. */
  incassatoCents: number;
  /** Quanto resta al negozio, in centesimi. */
  tuoNettoCents: number;
  /** Commissione trattenuta da MyCity, in centesimi. */
  commissioneCents: number;
};

/**
 * Quanto resta al negozio su un ordine.
 *
 * 5/11/2026 — Prima si toglievano commissione e consegna piene da un incasso
 * gia' scontato del rimborso intero: dopo un rimborso parziale il cruscotto
 * mostrava meno di quello che il negozio riceve (la quota di commissione e di
 * consegna del rimborso la assorbe MyCity), e l'euro della veloce reso dal
 * freno si toglieva due volte. Il netto scritto sull'ordine meno gli storni e'
 * quello che arriva sull'IBAN. Gli ordini senza netto scritto usano la regola
 * di prima.
 */
function nettoDelNegozioCents(o: OrdinePerMetriche): number {
  if (o.seller_payout_cents != null) {
    return Math.max(0, o.seller_payout_cents - (o.seller_payout_reversed_cents ?? 0));
  }
  // Spedizione e quota di consegna non sono soldi del negozio: la prima va al
  // fattorino, la seconda alla piattaforma.
  const nonDelNegozio = cent(o.shipping_cost) + (o.delivery_fee_cents ?? 0);
  return incassatoDellOrdineCents(o) - (o.application_fee_cents ?? 0) - nonDelNegozio;
}

/**
 * Calcola le metriche su un insieme di ordini del venditore.
 * `da` e `a` (opzionali) filtrano per data di creazione.
 */
export function metricheVenditore(
  ordini: OrdinePerMetriche[],
  da?: Date,
  a?: Date,
): MetricheVenditore {
  let incassatoCents = 0;
  let commissioneCents = 0;
  let tuoNettoCents = 0;
  let contati = 0;
  let ricevuti = 0;
  let daIncassareCents = 0;

  for (const o of ordini) {
    if (!ordineRicevuto(o)) continue;
    if (da || a) {
      const quando = o.created_at ? new Date(o.created_at) : null;
      if (!quando) continue;
      if (da && quando < da) continue;
      if (a && quando >= a) continue;
    }
    ricevuti += 1;
    if (!ordineContaNelFatturato(o)) {
      // Contanti ancora da incassare: un ordine ricevuto, non ancora fatturato.
      daIncassareCents += Math.max(0, nettoDelNegozioCents(o));
      continue;
    }
    contati += 1;
    incassatoCents += incassatoDellOrdineCents(o);
    commissioneCents += o.application_fee_cents ?? 0;
    tuoNettoCents += nettoDelNegozioCents(o);
  }

  return {
    ordini: contati,
    ricevuti,
    daIncassareCents,
    incassatoCents,
    commissioneCents,
    tuoNettoCents: Math.max(0, tuoNettoCents),
  };
}

/**
 * I TOTALI DI SEMPRE, MA SOLO SE CHI LI HA SOMMATI SAPEVA DEI RIMBORSI.
 *
 * I numeri «dall'inizio» del cruscotto non li somma il browser — che legge solo
 * gli ultimi trenta giorni — ma il database, con `numeri_del_negozio`. Quella
 * funzione è stata scritta prima di questo difetto e somma `total_price`
 * intero: i rimborsi non li ha mai visti.
 *
 * Qui c'è il cancello. Se dal database non arriva anche quanto è stato
 * rimborsato, i suoi totali NON si mostrano: si ripiega su quello che il
 * browser sa calcolare bene. È un numero più basso del vero — copre trenta
 * giorni invece di sempre — ma è un numero vero. Al contrario, un totale che
 * per costruzione non può aver tolto i rimborsi è più alto del vero, e su
 * quello il negoziante decide se restare con noi.
 *
 * Quando la migrazione che insegna i rimborsi a `numeri_del_negozio` sarà
 * firmata e applicata, questo cancello si apre da solo: nessun codice da
 * cambiare.
 */
export type NumeriDalDatabase = {
  incasso_totale_cents?: number | null;
  commissione_totale_cents?: number | null;
  non_del_negozio_cents?: number | null;
  /** La prova che chi ha sommato sapeva dei rimborsi. Se manca, non ci si fida. */
  rimborsi_totali_cents?: number | null;
} | null | undefined;

/**
 * CHE PERIODO COPRE IL NUMERO CHE STAI GUARDANDO.
 *
 * 8/9/2026 — non era una domanda che si potesse fare. `totaliDiSempre` tornava
 * due cifre e basta, e il cruscotto le mostrava sotto la scritta «Il tuo netto»
 * senza nessuna finestra — di fianco a «Articoli venduti», che la sua la
 * dichiara. Ma quelle due cifre valgono *dall'inizio* quando il database
 * risponde e sa dei rimborsi, e *ultimi 30 giorni* quando si ripiega sul conto
 * del browser: due grandezze diverse dietro la stessa scritta. Il negoziante
 * confronta il numero di lunedi' con quello di martedi' senza sapere che nel
 * frattempo e' cambiato il metro.
 *
 * La finestra adesso esce insieme al numero, dalla stessa funzione: chi mostra
 * il numero ha in mano anche il suo periodo e non deve indovinarlo.
 */
export type FinestraTotali = 'dall-inizio' | 'ultimi-30-giorni';

export type TotaliVenditore = Pick<MetricheVenditore, 'incassatoCents' | 'tuoNettoCents'> & {
  /** Il periodo che questi due numeri coprono davvero. */
  finestra: FinestraTotali;
};

/** Come si dice a un negoziante, in italiano. */
export function etichettaFinestra(finestra: FinestraTotali): string {
  return finestra === 'dall-inizio' ? 'dall’inizio' : 'ultimi 30 giorni';
}

/**
 * Il cancello, e la finestra che ne consegue: sono la stessa decisione, presa
 * una volta sola. Scriverla due volte e' il modo in cui l'etichetta e il numero
 * tornerebbero a divergere.
 */
export function finestraDeiTotali(numeri: NumeriDalDatabase): FinestraTotali {
  return !numeri || numeri.rimborsi_totali_cents == null ? 'ultimi-30-giorni' : 'dall-inizio';
}

export function totaliDiSempre(
  numeri: NumeriDalDatabase,
  ripiego: Pick<MetricheVenditore, 'incassatoCents' | 'tuoNettoCents'>,
): TotaliVenditore {
  const finestra = finestraDeiTotali(numeri);
  if (finestra === 'ultimi-30-giorni') {
    return {
      incassatoCents: ripiego.incassatoCents,
      tuoNettoCents: ripiego.tuoNettoCents,
      finestra,
    };
  }
  const incassatoCents = numeri!.incasso_totale_cents ?? 0;
  return {
    incassatoCents,
    tuoNettoCents: Math.max(
      0,
      incassatoCents
        - (numeri!.commissione_totale_cents ?? 0)
        - (numeri!.non_del_negozio_cents ?? 0),
    ),
    finestra,
  };
}

/**
 * 5/11/2026 — QUANTI PEZZI, NON QUANTE RIGHE.
 * «Articoli venduti» contava le righe d'ordine: sei cornetti in una riga
 * valevano uno. Una riga senza quantita' letta vale uno, com'era prima.
 */
export function pezziVenduti(righe: ReadonlyArray<{ quantity?: number | null }>): number {
  let pezzi = 0;
  for (const r of righe) {
    const q = Number(r.quantity ?? 1);
    pezzi += Number.isFinite(q) && q > 0 ? q : 1;
  }
  return pezzi;
}
