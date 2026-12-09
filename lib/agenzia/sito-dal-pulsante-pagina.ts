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

/** Ogni quanto la pagina ricontrolla mentre l'AD scrive: fra i 20 e i 30 secondi chiesti, 21 è di Fibonacci. */
export const CONTROLLO_OGNI_MS = 21_000;

/** «Puoi rifarlo ancora 9 volte questo mese», o il tetto pieno. `null` se il conto non si legge. */
export function fraseDelConto(s: Pick<StatoPerIlNegozio, 'conto' | 'online' | 'abbonato'>): string | null {
  if (!s.conto) return null;
  const { rimasti, tetto } = s.conto;
  if (rimasti <= 0) {
    return `Questo mese hai già fatto il sito ${tetto} volte, il massimo ${s.abbonato ? 'dell’abbonamento' : 'della versione gratis'}. Dal primo del mese prossimo puoi rifarlo.`;
  }
  const volte = rimasti === 1 ? '1 volta' : `${rimasti} volte`;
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
