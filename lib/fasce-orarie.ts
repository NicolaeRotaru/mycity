/**
 * 28/11/2026 (onda 3, R14-005) — LE FASCE IN UN FILE CHE NON IMPORTA NIENTE DEL SITO.
 *
 * Le sette fasce, quelle di prima, l'etichetta della veloce e i due margini (60 minuti dalla fine,
 * un quarto d'ora per il ritiro) stavano in lib/quando-arriva.ts, che importa lib/store-hours.ts; e
 * lib/store-hours.ts le importava da lì: i due file si importavano a giro. Reggeva solo perché i nomi
 * si usavano dentro funzioni; una costante letta al caricamento sarebbe potuta arrivare `undefined`
 * secondo chi si carica per primo. Qui stanno da sole (importano solo l'etichetta della veloce da
 * lib/delivery.ts, che non importa niente): le leggono tutti e due, e lib/quando-arriva.ts le
 * riesporta con gli stessi nomi. La prova tests/unit/onda3-r14-005-nessun-giro-di-import.test.ts
 * ferma un giro nuovo.
 *
 * 🟢 Puro: nessuna rete, nessun orologio.
 */
import { EXPRESS_ETA_LABEL } from './delivery';

/**
 * 30/10/2026 (ondata 22) — LE SETTE FASCE DI NICOLA, UGUALI PER OGGI E PER DOMANI.
 *
 * Scelta di Nicola (30/10 23:15, fatto `consegna.fasce-orarie`). Le fasce di prima (oggi 15-18 e
 * 18-20, domani 9-12, 12-15, 15-18:30, 18:30-20) non seguivano gli orari veri: alle 15:00 di un
 * giorno feriale nessuno dei 9 negozi di Piacenza con orario trovato è aperto
 * (consegne/intelligence/2026-10-30-orari-negozi-piacenza.md), e quasi tutti chiudono fra le 19 e
 * le 19:30. I minuti sono quelli dell'orologio di Roma, dalla mezzanotte.
 */
const ORARI_DELLE_FASCE: readonly { orario: string; daMinuti: number; aMinuti: number }[] = [
  { orario: '7:30–9:00', daMinuti: 7 * 60 + 30, aMinuti: 9 * 60 },
  { orario: '9:00–11:00', daMinuti: 9 * 60, aMinuti: 11 * 60 },
  { orario: '11:00–13:00', daMinuti: 11 * 60, aMinuti: 13 * 60 },
  { orario: '13:00–16:30', daMinuti: 13 * 60, aMinuti: 16 * 60 + 30 },
  { orario: '16:30–18:00', daMinuti: 16 * 60 + 30, aMinuti: 18 * 60 },
  { orario: '18:00–19:30', daMinuti: 18 * 60, aMinuti: 19 * 60 + 30 },
  { orario: '19:30–21:00', daMinuti: 19 * 60 + 30, aMinuti: 21 * 60 },
];

/** Una fascia di oggi coi suoi minuti. `oraDiFine` resta per chi la leggeva (19:30 = 19.5). */
export type FasciaDiOggi = { etichetta: string; daMinuti: number; aMinuti: number; oraDiFine: number };

/**
 * Le fasce di oggi, ognuna con l'ora in cui FINISCE: è quella che conta per la regola dei 60
 * minuti. Le etichette seguono la forma di sempre: «Oggi · 16:30–18:00».
 */
export const FASCE_DI_OGGI: FasciaDiOggi[] = ORARI_DELLE_FASCE.map((f) => ({
  etichetta: `Oggi · ${f.orario}`,
  daMinuti: f.daMinuti,
  aMinuti: f.aMinuti,
  oraDiFine: f.aMinuti / 60,
}));

export const FASCE_DI_DOMANI: string[] = ORARI_DELLE_FASCE.map((f) => `Domani · ${f.orario}`);

/**
 * LE FASCE DI PRIMA (fino al 30/10/2026). La cassa non le propone più.
 *
 * Restano lette per due motivi: sono scritte sugli ordini già nati (`orders.delivery_slot`, che
 * leggono la scadenza, le email e la pagina dell'ordine), e una cassa aperta prima del rilascio
 * le può ancora mandare. Le rotte le giudicano con la stessa regola delle nuove: lunedì alle 17:50
 * «In giornata · 15:00–18:00» prende il 409 dei 60 minuti, con la carta come coi contanti.
 */
export const FASCE_DI_PRIMA: readonly { etichetta: string; giorno: 'oggi' | 'domani'; daMinuti: number; aMinuti: number }[] = [
  { etichetta: 'In giornata · 15:00–18:00', giorno: 'oggi', daMinuti: 15 * 60, aMinuti: 18 * 60 },
  { etichetta: 'Stasera · 18:00–20:00', giorno: 'oggi', daMinuti: 18 * 60, aMinuti: 20 * 60 },
  { etichetta: 'Domani · 9:00–12:00', giorno: 'domani', daMinuti: 9 * 60, aMinuti: 12 * 60 },
  { etichetta: 'Domani · 12:00–15:00', giorno: 'domani', daMinuti: 12 * 60, aMinuti: 15 * 60 },
  { etichetta: 'Domani · 15:00–18:30', giorno: 'domani', daMinuti: 15 * 60, aMinuti: 18 * 60 + 30 },
  { etichetta: 'Domani · 18:30–20:00', giorno: 'domani', daMinuti: 18 * 60 + 30, aMinuti: 20 * 60 },
];

/** La finestra in cui un rider c'è davvero. Fuori da qui l'express non si offre. */
export const APERTURA_EXPRESS = 8;
export const CHIUSURA_EXPRESS = 21;

/** La promessa dell'express, presa da dove è decisa e non riscritta a mano. */
export const ETICHETTA_ADESSO = `Adesso · arrivo in ${EXPRESS_ETA_LABEL}`;
export const SOTTOTITOLO_ADESSO = EXPRESS_ETA_LABEL;

/**
 * TUTTE le fasce che una rotta può ricevere: l'express, le sette di oggi, le sette di domani e
 * quelle di prima (lette, mai proposte).
 *
 * ⚠️ Questo elenco è un CANCELLO, non una comodità. La fascia scelta viaggia dal browser fino
 * alle due rotte che creano gli ordini, e lì decide se il negozio può servire: una fascia per
 * domani fa guardare gli orari di domani invece dell'orologio di adesso. Finché era testo
 * libero bastava scrivere la parola «domani» per far rispondere «sì» a un negozio chiuso —
 * alle 3 di notte nasceva un ordine che nessuno avrebbe preparato.
 *
 * Chi aggiunge una fascia la aggiunge qui sopra e la trova ammessa da sola. Chi ne inventa una
 * dal browser non entra: `lib/ordini/fascia-consegna.ts` rifiuta la richiesta, e
 * `lib/store-hours.ts` non la legge nemmeno come una finestra.
 */
export const FASCE_AMMESSE: readonly string[] = [
  ETICHETTA_ADESSO,
  ...FASCE_DI_OGGI.map((f) => f.etichetta),
  ...FASCE_DI_DOMANI,
  ...FASCE_DI_PRIMA.map((f) => f.etichetta),
];

/** Vero solo per le etichette qui sopra. Il confronto è esatto: niente interpretazioni. */
export function fasciaAmmessa(valore: unknown): valore is string {
  return typeof valore === 'string' && FASCE_AMMESSE.includes(valore);
}

/**
 * Di che giorno parla un'etichetta, letto dall'ELENCO che la genera e non da una parola dentro
 * il testo. `null` per tutto ciò che non è una fascia nota.
 */
export function finestraDellaFascia(
  etichetta: string | null | undefined,
): { giorno: 'oggi' | 'domani'; daMinuti: number; aMinuti: number } | null {
  const oggi = FASCE_DI_OGGI.find((f) => f.etichetta === etichetta);
  if (oggi) return { giorno: 'oggi', daMinuti: oggi.daMinuti, aMinuti: oggi.aMinuti };
  const domani = FASCE_DI_DOMANI.indexOf(String(etichetta));
  if (domani >= 0) {
    const f = ORARI_DELLE_FASCE[domani];
    return { giorno: 'domani', daMinuti: f.daMinuti, aMinuti: f.aMinuti };
  }
  const prima = FASCE_DI_PRIMA.find((f) => f.etichetta === etichetta);
  return prima ? { giorno: prima.giorno, daMinuti: prima.daMinuti, aMinuti: prima.aMinuti } : null;
}

/** «adesso», «oggi», «domani», oppure `null` se l'etichetta non è una fascia nota. */
export function giornoDellaFascia(etichetta: string | null | undefined): 'adesso' | 'oggi' | 'domani' | null {
  if (etichetta === ETICHETTA_ADESSO) return 'adesso';
  return finestraDellaFascia(etichetta)?.giorno ?? null;
}

/**
 * 30/10/2026 (ondata 21) — UNA FASCIA SI SCEGLIE FINO A 60 MINUTI PRIMA DELLA SUA FINE.
 *
 * Scelta di Nicola (fatto `consegna.fascia-fino-a-60-minuti`). Prima la fascia restava
 * proponibile finché non era finita: lunedì alle 17:50 la cassa segnava da sola «In giornata ·
 * 15:00–18:00», cioè «arriva entro dieci minuti», meno della veloce (30-60 min), e la rotta
 * accettava. Nessun fattorino ce la fa. È anche il margine della regola del ritiro
 * (`negozioPuoServire`): il negozio deve essere aperto prima di quest'ora dalla fine.
 */
export const MINUTI_PRIMA_DELLA_FINE = 60;

/**
 * 30/10/2026 (collaudo dell'ondata 22) — IL RITIRO CHIEDE UN QUARTO D'ORA DI NEGOZIO APERTO.
 *
 * La regola del ritiro (`negozioPuoServire`) chiedeva il negozio aperto «in un momento» fra
 * l'ordine e 60 minuti prima della fine della fascia: lunedì alle 12:50 bastavano i 10 minuti
 * prima che Pane Quotidiano chiudesse alle 13 per accettare la 13:00–16:30, e il forno riapre
 * quando la fascia è finita. Adesso dal momento del ritiro il negozio deve restare aperto almeno
 * un quarto d'ora: il tempo di accettare e preparare la busta. Scelta ragionata dell'AD, coerente
 * col caso 7 di Nicola (lunedì 19:15, la 19:30–21:00 sì: forno aperto fino alle 19:30).
 */
export const MINUTI_PER_IL_RITIRO = 15;
