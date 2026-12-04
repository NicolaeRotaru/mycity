import type { CustomerRow } from './clienti';

/**
 * LA LISTA DEI CLIENTI DA SCARICARE — 4/12/2026.
 *
 * Nicola: «Noi possiamo inserire dentro mycity tutte e 12», poi «le fondamenta di tutte e undici».
 * La voce europea «gestione dei clienti» e la regola 2 dei paletti di CONTESTO_BUSINESS.md dicono la
 * stessa cosa: i clienti restano del negozio, e il negozio se li porta via quando vuole. Prima la
 * pagina «Clienti» li mostrava e basta.
 *
 * Il file si apre con un doppio clic in Excel italiano, senza importazioni:
 *  · il separatore è il punto e virgola (con la virgola Excel italiano mette tutto in una colonna);
 *  · in testa c'è il segno BOM, se no le lettere accentate escono storte;
 *  · gli euro hanno la virgola dei decimali, le date sono gg/mm/aaaa all'ora di Piacenza;
 *  · un campo che comincia con = + - @ (o tabulazione/a capo) prende un apostrofo davanti: se no
 *    Excel lo esegue come formula, e un nome di consegna scritto apposta diventa un comando.
 *
 * Dentro ci sono solo i dati che la pagina mostra già (nome di consegna, ordini, speso, date) e la
 * nota del negozio. Niente telefono, email o indirizzo: dopo la migrazione 161 il negozio non li legge,
 * e per mandare pubblicità serve il consenso della persona (punto 9 delle condizioni).
 */

export const INTESTAZIONE_CSV = ['Nome', 'Ordini', 'Speso (euro)', 'Primo ordine', 'Ultimo ordine', 'Nota'] as const;

const BOM = '﻿';
const SEPARATORE = ';';

/**
 * Un campo che Excel leggerebbe come formula prende un apostrofo davanti. Si guarda anche dopo gli
 * spazi (normali, non separabili, a larghezza zero) e si contano anche gli uguali «larghi» (＝, ﹦):
 * collaudo del 4/12, sera — « =1+1» e «＝1+1» passavano, e la protezione stava solo nel fatto che
 * chi chiama toglie gli spazi prima.
 */
const COMINCIA_COME_FORMULA = /^[\s\u00a0\u200b-\u200d\u2060\ufeff]*[=+\-@\uff1d\ufe66\uff0b\ufe62\uff0d\ufe63\uff20\t\r\n]/;
function senzaFormula(testo: string): string {
  return COMINCIA_COME_FORMULA.test(testo) ? `'${testo}` : testo;
}

/**
 * Tra virgolette se serve (separatore, virgolette, a capo); le virgolette dentro si raddoppiano. Anche
 * con una virgola: un programma che separa con la virgola (Excel in inglese, Numbers) apriva una cella
 * nuova a metà nome, e «Mario,=HYPERLINK(…)» diventava una formula (secondo collaudo, 4/12 notte).
 */
function campo(valore: string): string {
  const v = senzaFormula(valore);
  return /[;,"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** 12,5 → «12,50»: la virgola dei decimali, senza separatore delle migliaia (Excel lo legge come numero). */
export function euroPerExcel(euro: number): string {
  const n = Number.isFinite(euro) ? euro : 0;
  return n.toFixed(2).replace('.', ',');
}

/** La data all'ora di Piacenza, gg/mm/aaaa. Una data non leggibile resta vuota. */
export function dataPerExcel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Rome' }).format(d);
}

export function csvDeiClienti(clienti: readonly CustomerRow[], note: Readonly<Record<string, string>> = {}): string {
  const righe = [INTESTAZIONE_CSV.join(SEPARATORE)];
  for (const c of clienti) {
    righe.push(
      [
        campo(c.fullName ?? 'Cliente'),
        String(c.ordersCount),
        euroPerExcel(c.totalSpent),
        dataPerExcel(c.firstOrderAt),
        dataPerExcel(c.lastOrderAt),
        campo((note[c.userId] ?? '').trim()),
      ].join(SEPARATORE),
    );
  }
  // CRLF: è quello che Excel si aspetta, e gli a capo dentro una nota restano tra virgolette.
  return BOM + righe.join('\r\n') + '\r\n';
}

/** «clienti-2026-12-04.csv», col giorno di Piacenza. */
export function nomeDelFile(adesso: Date = new Date()): string {
  const giorno = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Rome' }).format(adesso);
  return `clienti-${giorno}.csv`;
}
