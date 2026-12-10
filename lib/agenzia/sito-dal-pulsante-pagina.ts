/**
 * IL SITO DAL PULSANTE, COME LO VEDE LA PAGINA «SITO WEB» — 09/12/2026 (migrazione 999zt).
 *
 * Le parti che servono anche nel browser, senza niente del server: la forma dello stato che la rotta
 * /api/seller/sito-generato manda, e le frasi del riquadro (components/seller/GeneraIlSito.tsx). La logica vera
 * sta in lib/agenzia/sito-dal-pulsante.ts.
 */

export type StatoDellaRichiesta = 'da_collegare' | 'in_corso' | 'pronto' | 'errore';

/** Quello che la pagina «Sito web» riceve. Mai il codice del lavoro, mai il motivo tecnico. */
export type StatoPerIlNegozio = {
  /** Falso prima della 999zt: la pagina non mostra il pulsante. */
  acceso: boolean;
  /** Falso se il negozio non può usare il pulsante (sito dall'ordine, negozio sospeso…): `perche` dice il motivo. */
  puoGenerare: boolean;
  perche: string | null;
  stato: 'nessuno' | StatoDellaRichiesta;
  /** C'è un sito online del pulsante (anche mentre l'AD ne scrive uno nuovo, o dopo che il nuovo è andato storto). */
  online: boolean;
  indirizzo: string | null;
  onlineDal: string | null;
  /** Perché l'ultima richiesta non è arrivata, in parole semplici. */
  motivo: string | null;
  abbonato: boolean;
  pagine: number;
  /** `null` se il conto non si legge: la pagina non lo mostra, il tetto lo tiene comunque il database. */
  conto: { usati: number; tetto: number; rimasti: number; oggiCePosto: boolean } | null;
};

/**
 * Regola del 10/12 alle 11:57 (Nicola): una pressione conta solo se il sito arriva. Ogni motivo di una corsa finita
 * senza sito lo dice con la stessa frase, sul server (che la scrive in `sito_errore`) e nel riquadro.
 */
export const NON_CONTATO = 'Questa volta non conta nel tuo mese: puoi riprovare.';

/**
 * I motivi di una richiesta andata storta, in parole semplici e senza sigle (collaudo del 10/12). Sono gli unici
 * testi che finiscono in `sito_errore`: il motivo tecnico resta nei log del server, così non arriva al negozio e
 * non esce nemmeno con «scarica i miei dati». La pagina li mostra così come sono. Tutti dicono che il sito non è
 * arrivato e che non conta (`NON_CONTATO`): il database ha già restituito la pressione del mese.
 */
export const MOTIVI = {
  nonPartito: `Il sito non è partito: il servizio che lo scrive in questo momento non risponde. ${NON_CONTATO}`,
  nonAmmesso: `Il sito nuovo conteneva una cosa che non può andare online, come un prezzo, un telefono o un orario che non ci hai dato: non l’abbiamo pubblicato. ${NON_CONTATO}`,
  nonFinito: `Il sito nuovo non è arrivato. ${NON_CONTATO}`,
  fuoriTempo: `Il sito nuovo non è arrivato in tempo. ${NON_CONTATO}`,
} as const;

/** Il motivo da mostrare per quello che sta in `sito_errore`: uno dei MOTIVI, o il più generico. */
export function motivoPerIlNegozio(errore: string | null | undefined): string | null {
  const e = (errore ?? '').trim();
  if (!e) return null;
  return (Object.values(MOTIVI) as string[]).includes(e) ? e : MOTIVI.nonFinito;
}

/** Ogni quanto la pagina ricontrolla mentre l'AD scrive: fra i 20 e i 30 secondi chiesti, 21 è di Fibonacci. */
export const CONTROLLO_OGNI_MS = 21_000;

/** Il tetto del giorno (somma di tutti i negozi): la stessa frase nella risposta del pulsante e nel riquadro. */
export const OGGI_FINITO = 'Oggi i siti sono finiti: riprova domani.';

/** Il tetto del mese: la stessa frase nella risposta del pulsante e nel conto del riquadro. */
export const fraseTettoMese = (tetto: number, abbonato: boolean) =>
  `Questo mese hai già fatto il sito ${tetto} volte, il massimo ${abbonato ? 'dell’abbonamento' : 'della versione gratis'}. Dal primo del mese prossimo puoi rifarlo.`;

/** «Puoi rifarlo ancora 9 volte su 10 questo mese», o il tetto pieno. `null` se il conto non si legge. */
export function fraseDelConto(s: Pick<StatoPerIlNegozio, 'conto' | 'online' | 'abbonato'>): string | null {
  if (!s.conto) return null;
  const { rimasti, tetto } = s.conto;
  if (rimasti <= 0) return fraseTettoMese(tetto, s.abbonato);
  // Ogni numero col suo metro: «9 volte su 10», non «9 volte».
  const volte = `${rimasti === 1 ? '1 volta' : `${rimasti} volte`} su ${tetto}`;
  return s.online ? `Puoi rifarlo ancora ${volte} questo mese.` : `Puoi generarlo ancora ${volte} questo mese.`;
}

/** Il testo del pulsante: «Riprova» dopo un errore, «Rifai il sito» se un sito c'è, altrimenti «Genera il mio sito». */
export function testoDelPulsante(s: Pick<StatoPerIlNegozio, 'stato' | 'online' | 'motivo'>): string {
  if (s.motivo && (s.stato === 'errore' || s.stato === 'da_collegare')) return 'Riprova';
  return s.online ? 'Rifai il sito' : 'Genera il mio sito';
}

/** Mentre l'AD scrive la pagina ricontrolla da sola; poi si ferma. */
export const ogniQuantoRicontrollare = (s: Pick<StatoPerIlNegozio, 'stato'> | null | undefined): number | false =>
  s?.stato === 'in_corso' ? CONTROLLO_OGNI_MS : false;
