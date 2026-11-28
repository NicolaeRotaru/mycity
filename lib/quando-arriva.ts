/**
 * Quando arriva l'ordine: quali fasce si possono davvero scegliere, e cosa si scrive sull'ordine.
 *
 * TRE DIFETTI NELLO STESSO RIQUADRO — «Quando vuoi riceverlo», al checkout, un attimo prima di
 * pagare. Tutti e tre dicono alla persona un orario che non può succedere.
 *
 * ① L'ORDINE NASCEVA CON UN APPUNTAMENTO GIÀ PASSATO. Le fasce di oggi finiscono alle 18 e alle
 *    20. Dalle 20:00 in poi non ne resta nessuna, e la lista si svuota. Ma il giorno restava
 *    «oggi» — la mattonella non si spegneva mai — e la fascia di partenza ripiegava sulla PRIMA
 *    voce, «In giornata · 15:00–18:00». Quella stringa finiva nel corpo della richiesta e su
 *    `orders.delivery_slot`. Alle 21:40 nasceva un ordine con scritto sopra «arriva fra le 15 e le
 *    18», e nessuno lo fermava. Non è un testo sbagliato: è un appuntamento nel passato preso con
 *    un negoziante che poi deve consegnarlo.
 *
 * ② TRE PROMESSE DIVERSE NELLO STESSO RIQUADRO. La mattonella «Adesso» diceva «~30–45 min», la
 *    riga sotto «In 30-60 minuti dalla conferma del negozio», e la fascia preselezionata «In
 *    giornata · 15:00–18:00». Tre risposte alla stessa domanda, nel momento della decisione.
 *
 * ③ LA RIGA CHE NON ASCOLTAVA. Quel «In 30-60 minuti» era un testo fisso: chi sceglieva «Domani ·
 *    9:00–12:00» continuava a leggere che arrivava in mezz'ora.
 *
 * ── Perché un file invece di tre correzioni ─────────────────────────────────────────────────
 * Perché la radice è una sola: **non esisteva un posto che rispondesse alla domanda**. Il numero
 * dei minuti stava scritto a mano in due punti mentre `EXPRESS_ETA_LABEL` esiste dal giorno in cui
 * qualcuno l'ha deciso; la fascia di partenza la sceglieva una funzione che non sapeva dire «oggi
 * non si può»; e la mattonella «Oggi» non chiedeva niente a nessuno. Correggere i tre testi lascia
 * in piedi il meccanismo, e il quarto punto nasce sbagliato il mese prossimo.
 *
 * ── La regola, ed è la stessa di tutta questa casa ──────────────────────────────────────────
 * Le risposte sono TRE, non due: **non serve** (ritiro in negozio) · **questa fascia** ·
 * **non-valida**. La terza è quella che mancava, e ripiegava sulla peggiore. Un ordine con una
 * fascia non valida NON parte: la conferma resta ferma e lo dice.
 *
 * 🟢 Puro: nessuna rete, nessun orologio dentro. L'ora si passa da fuori — così le prove possono
 * mettersi alle 21:40 senza aspettare le 21:40.
 */
import { EXPRESS_ETA_LABEL } from './delivery';
import { motivoNegozioChiuso, negozioPuoServire, ritiroPossibile, romeNow } from './store-hours';
import {
  APERTURA_EXPRESS,
  CHIUSURA_EXPRESS,
  ETICHETTA_ADESSO,
  FASCE_DI_DOMANI,
  FASCE_DI_OGGI,
  MINUTI_PRIMA_DELLA_FINE,
  finestraDellaFascia,
} from './fasce-orarie';

export type Giorno = 'now' | 'today' | 'tomorrow';

// 28/11/2026 (onda 3, R14-005) — Le fasce, l'etichetta della veloce e i due margini stanno in
// lib/fasce-orarie.ts, un file che non importa niente del sito: anche lib/store-hours.ts li legge da lì,
// e i due file non si importano più a giro. Qui restano gli stessi nomi, per chi li prende da qui.
export {
  APERTURA_EXPRESS,
  CHIUSURA_EXPRESS,
  ETICHETTA_ADESSO,
  FASCE_AMMESSE,
  FASCE_DI_DOMANI,
  FASCE_DI_OGGI,
  FASCE_DI_PRIMA,
  MINUTI_PER_IL_RITIRO,
  MINUTI_PRIMA_DELLA_FINE,
  SOTTOTITOLO_ADESSO,
  fasciaAmmessa,
  finestraDellaFascia,
  giornoDellaFascia,
  type FasciaDiOggi,
} from './fasce-orarie';

/** Un'ora intera (le 17 = 17:00) oppure l'orologio di Roma, coi minuti. */
function minutiDi(adesso: number | Date): number {
  return typeof adesso === 'number' ? adesso * 60 : adesso.getHours() * 60 + adesso.getMinutes();
}

/** È una fascia di oggi (anche di quelle di prima)? Solo per queste conta l'orologio dei 60 minuti. */
export function eFasciaDiOggi(etichetta: string | null | undefined): boolean {
  return finestraDellaFascia(etichetta)?.giorno === 'oggi';
}

/**
 * Perché questa fascia di oggi non si fa più in tempo, o `null` se si fa (o se non è di oggi).
 *
 * È la regola dei 60 minuti, in un posto solo. Vale anche per il negozio senza orari scritti:
 * lì la regola del ritiro non ha niente da chiedere, ma una fascia finita resta finita.
 */
export function fasciaFuoriTempo(etichetta: string | null | undefined, adesso: number | Date): string | null {
  const f = finestraDellaFascia(etichetta);
  if (!f || f.giorno !== 'oggi') return null;
  const mancano = f.aMinuti - minutiDi(adesso);
  if (mancano >= MINUTI_PRIMA_DELLA_FINE) return null;
  if (mancano <= 0) {
    return 'La fascia che hai scelto è già passata. Scegline una ancora disponibile, oppure ordina per domani.';
  }
  return 'La fascia che hai scelto finisce fra meno di un’ora: non si fa più in tempo. Scegline una più tardi, oppure ordina per domani.';
}

/**
 * 30/10/2026 (ondata 22) — LA REGOLA UNICA: QUESTA FASCIA SI PUÒ SERVIRE ADESSO?
 *
 * Due domande, sempre nello stesso ordine: ① i 60 minuti (`fasciaFuoriTempo`) ② la regola del
 * ritiro, negozio per negozio (`negozioPuoServire`): ogni negozio del carrello dev'essere aperto,
 * per almeno `MINUTI_PER_IL_RITIRO`, a partire da un momento fra adesso e 60 minuti prima della
 * fine della fascia; MyCity tiene la merce da parte fino alla fascia. La usano il selettore, la
 * cassa, la vetrina, la bozza e il freno della veloce: così nessuno propone quello che le rotte rifiutano (`motivoFasciaRifiutata`).
 * Senza orari (lista vuota) resta solo la regola dei 60 minuti, come nelle rotte.
 */
export function fasciaSiPuo(fascia: string, adesso: Date, orari: readonly unknown[] = []): boolean {
  return fasciaFuoriTempo(fascia, adesso) === null && orari.every((h) => negozioPuoServire(h, fascia, adesso));
}

/**
 * La stessa regola, detta come la dicono le rotte: il motivo del 409, o `null` se l'ordine passa.
 * Una casa sola per i contanti e per la carta: stesso controllo, stesso messaggio.
 *
 * L'orologio di Roma si legge una volta sola, e solo se serve (`adesso` lo passano le prove).
 */
export function motivoFasciaRifiutata(
  fascia: string | null | undefined,
  negozi: readonly { nome?: string | null; orari?: unknown }[],
  adesso?: Date,
): string | null {
  const ora = adesso ?? (eFasciaDiOggi(fascia) ? romeNow() : undefined);
  const fuori = ora ? fasciaFuoriTempo(fascia, ora) : null;
  if (fuori) return fuori;
  // 28/11/2026 — Un orologio solo. Qui c'era anche `propostaIl`, il momento in cui la cassa aveva
  // proposto la fascia, per contare «Domani» da lì: nessuna rotta lo passava, perché la fascia
  // arrivata dopo mezzanotte la riportano prima le rotte stesse (`fasciaDelGiornoDellaRichiesta`,
  // e il webhook della carta con `fasciaAlGiornoDellOrdine`, lib/ordini/fascia-leggibile.ts).
  // Due modi di dire la stessa cosa, di cui uno morto, facevano credere che il conto si facesse qui.
  const chiuso = negozi.find((n) => !negozioPuoServire(n.orari, fascia, ora));
  return chiuso ? motivoNegozioChiuso(chiuso.nome ?? 'Il negozio', fascia, ora, chiuso.orari) : null;
}

/**
 * R12-009 — Il no al ritiro in negozio, detto dalle due rotte che creano l'ordine (contanti e carta).
 *
 * Il ritiro non ha fascia e non passa da `motivoFasciaRifiutata`; ma un negozio in ferie (settimana
 * tutta chiusa) non apre mai, e prima l'ordine col ritiro passava lo stesso. `null` = si può.
 */
export function motivoRitiroRifiutato(negozi: readonly { nome?: string | null; orari?: unknown }[]): string | null {
  const chiuso = negozi.find((n) => !ritiroPossibile(n.orari));
  return chiuso
    ? `${chiuso.nome ?? 'Il negozio'} in questi giorni è chiuso: il ritiro in negozio non si può fare finché non riapre.`
    : null;
}

/**
 * 26/11/2026 — AL MASSIMO CINQUE GIRI PER FASCIA.
 *
 * Regola di Nicola (fatto `consegna.capienza`, 1/11): in una fascia si accettano al massimo 5
 * ordini, e il numero si cambia dal pannello. Questo è il valore di partenza, finché il pannello
 * non lo scrive. I giri li conta chi crea l'ordine: quelli non annullati, nello stesso giorno e
 * nella stessa fascia; un carrello con più negozi (gli ordini dello stesso cliente) vale un giro.
 * Al sesto la rotta risponde 409 con `MOTIVO_FASCIA_PIENA`.
 */
export const ORDINI_PER_FASCIA = 5;

export const MOTIVO_FASCIA_PIENA =
  'Questa fascia è piena: in quell’orario abbiamo già tutte le consegne che riusciamo a fare. Scegline un’altra.';

/**
 * Le fasce di oggi che si possono ancora scegliere. Vuota dopo l'ultima.
 *
 * Con l'ora intera (le vecchie chiamate) vale solo la regola dei 60 minuti alle :00. Con
 * l'orologio di Roma è la regola unica (`fasciaSiPuo`): giovedì alle 14:00 Pane Quotidiano non
 * riapre, quindi per oggi non resta niente.
 */
export function fasceAncoraPossibili(ora: number): string[];
export function fasceAncoraPossibili(adesso: Date, orari?: readonly unknown[]): string[];
export function fasceAncoraPossibili(adesso: number | Date, orari: readonly unknown[] = []): string[] {
  return FASCE_DI_OGGI.filter((f) =>
    typeof adesso === 'number' ? fasciaFuoriTempo(f.etichetta, adesso) === null : fasciaSiPuo(f.etichetta, adesso, orari),
  ).map((f) => f.etichetta);
}

/** Le fasce di domani che i negozi del carrello possono servire: sabato sera, per la domenica chiusa, nessuna. */
export function fasceDiDomaniPossibili(adesso: Date, orari: readonly unknown[] = []): string[] {
  return FASCE_DI_DOMANI.filter((f) => fasciaSiPuo(f, adesso, orari));
}

/**
 * Cosa dice la tessera «Oggi» quando è spenta: il motivo vero, come fa già «Domani».
 * «Non più oggi» se anche senza negozi non resta una fascia (dopo le 20:00); altrimenti è il
 * negozio che non si fa trovare aperto in tempo: domenica alle 10, giovedì alle 14.
 */
export function sottotitoloOggiSpento(adesso: Date, orari: readonly unknown[] = []): 'Non più oggi' | 'Negozio chiuso' {
  if (fasceAncoraPossibili(adesso, []).length === 0) return 'Non più oggi';
  // 5/11/2026 — «Negozio chiuso» solo se un negozio del carrello è chiuso davvero adesso. Lunedì
  // alle 19:20 il forno è aperto fino alle 19:30 ma non fa più in tempo per una fascia di oggi:
  // la tessera diceva «Negozio chiuso» a negozio aperto.
  const unoChiusoAdesso = orari.some((h) => !negozioPuoServire(h, null, adesso));
  return unoChiusoAdesso || orari.length === 0 ? 'Negozio chiuso' : 'Non più oggi';
}

/** «Oggi» si può ancora scegliere? Dalle 20:01 in poi, no; con gli orari, anche prima. */
export function oggiSiPuoAncora(ora: number): boolean;
export function oggiSiPuoAncora(adesso: Date, orari?: readonly unknown[]): boolean;
export function oggiSiPuoAncora(adesso: number | Date, orari: readonly unknown[] = []): boolean {
  return (typeof adesso === 'number' ? fasceAncoraPossibili(adesso) : fasceAncoraPossibili(adesso, orari)).length > 0;
}

/** L'express si può offrire adesso? */
export function expressSiPuo(ora: number): boolean {
  return ora >= APERTURA_EXPRESS && ora < CHIUSURA_EXPRESS;
}

/**
 * Il giorno da cui partire, aprendo il checkout.
 *
 * Mai uno che non si può scegliere: era il difetto ①, dove si partiva da «oggi» anche a mezzanotte
 * e la fascia ripiegava su una del pomeriggio passato. Con gli orari dei negozi, giovedì alle
 * 14:00 si parte da domani perché oggi il forno non riapre.
 */
export function giornoDiPartenza(ora: number): Giorno;
export function giornoDiPartenza(adesso: Date, orari?: readonly unknown[]): Giorno;
export function giornoDiPartenza(adesso: number | Date, orari: readonly unknown[] = []): Giorno {
  const oggi = typeof adesso === 'number' ? oggiSiPuoAncora(adesso) : oggiSiPuoAncora(adesso, orari);
  return oggi ? 'today' : 'tomorrow';
}

/** La fascia da cui partire per «oggi»: la prima ancora possibile, o nessuna. */
export function fasciaDiPartenzaOggi(ora: number): string | null;
export function fasciaDiPartenzaOggi(adesso: Date, orari?: readonly unknown[]): string | null;
export function fasciaDiPartenzaOggi(adesso: number | Date, orari: readonly unknown[] = []): string | null {
  return (typeof adesso === 'number' ? fasceAncoraPossibili(adesso) : fasceAncoraPossibili(adesso, orari))[0] ?? null;
}

/** Le tre risposte. La terza è quella che mancava. */
export type Consegna =
  | { tipo: 'non-serve' }
  | { tipo: 'scelta'; etichetta: string }
  | { tipo: 'non-valida'; perche: string };

/**
 * Cosa si scrive sull'ordine.
 *
 * ⚠️ `non-serve` e `non-valida` NON sono la stessa cosa, e prima lo erano: tutt'e due finivano in
 * un `null`, cioè in un ordine spedito senza fascia. Il ritiro in negozio non ha bisogno di una
 * fascia; una fascia passata è un ordine da fermare.
 */
export function consegnaScelta(s: {
  giorno: Giorno;
  ora: number;
  fasciaOggi: string;
  fasciaDomani: string;
  ritiroInNegozio: boolean;
  /**
   * 30/10/2026 (ondata 21) — L'orologio di Roma e gli orari dei negozi del carrello. Con questi,
   * la cassa frena le stesse fasce che la rotta rifiuterebbe (60 minuti, negozio chiuso).
   */
  adesso?: Date;
  orari?: readonly unknown[];
}): Consegna {
  if (s.ritiroInNegozio) return { tipo: 'non-serve' };

  if (s.giorno === 'now') {
    if (!expressSiPuo(s.ora)) {
      return { tipo: 'non-valida', perche: 'A quest’ora la consegna immediata non è disponibile. Scegli una fascia di domani.' };
    }
    return { tipo: 'scelta', etichetta: ETICHETTA_ADESSO };
  }

  if (s.giorno === 'today') {
    const possibili = s.adesso ? fasceAncoraPossibili(s.adesso, s.orari) : fasceAncoraPossibili(s.ora);
    if (possibili.length === 0) {
      return { tipo: 'non-valida', perche: 'Per oggi non ci sono più fasce disponibili. Scegli Domani.' };
    }
    if (!possibili.includes(s.fasciaOggi)) {
      const fuori = fasciaFuoriTempo(s.fasciaOggi, s.adesso ?? s.ora);
      return {
        tipo: 'non-valida',
        perche: fuori ?? 'In quella fascia il negozio non fa in tempo a preparare l’ordine: è chiuso, o apre troppo tardi. Scegline una ancora disponibile.',
      };
    }
    return { tipo: 'scelta', etichetta: s.fasciaOggi };
  }

  const domani = s.adesso ? fasceDiDomaniPossibili(s.adesso, s.orari) : FASCE_DI_DOMANI;
  if (domani.length === 0) {
    return { tipo: 'non-valida', perche: 'Domani i negozi del carrello sono chiusi: per ora non c’è una fascia di consegna.' };
  }
  if (!domani.includes(s.fasciaDomani)) {
    return { tipo: 'non-valida', perche: 'Scegli una fascia per domani.' };
  }
  return { tipo: 'scelta', etichetta: s.fasciaDomani };
}

/** L'etichetta da mandare all'ordine: `null` SOLO quando la fascia non serve. */
export function etichettaPerLOrdine(c: Consegna): string | null {
  return c.tipo === 'scelta' ? c.etichetta : null;
}

/** Si può confermare l'ordine? No su `non-valida`: è il freno che mancava. */
export function siPuoConfermare(c: Consegna): boolean {
  return c.tipo !== 'non-valida';
}

/**
 * La riga sotto le mattonelle, che prima diceva sempre «In 30-60 minuti».
 *
 * Adesso segue la scelta: chi ha scelto domani legge domani. Era il difetto ③.
 */
export function rigaQuandoArriva(c: Consegna): string {
  if (c.tipo === 'non-serve') return 'Ritiro in negozio: nessuna consegna.';
  if (c.tipo === 'non-valida') return c.perche;
  if (c.etichetta === ETICHETTA_ADESSO) {
    return `In ${EXPRESS_ETA_LABEL} dalla conferma del negozio`;
  }
  return c.etichetta;
}
