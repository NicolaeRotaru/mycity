import { describe, it, expect } from 'vitest';
import { csvDeiClienti, dataPerExcel, euroPerExcel, nomeDelFile, INTESTAZIONE_CSV } from '@/app/seller/customers/esporta-clienti';
import { notaPulita, LUNGHEZZA_MASSIMA_NOTA } from '@/app/seller/customers/note-clienti';
import { tabellaNonAncoraCreata } from '@/lib/digitalizzazione/tabella-mancante';
import type { CustomerRow } from '@/app/seller/customers/clienti';
import { numeroDalCampo } from '@/components/seller/NumeriDelNegozio';

/**
 * 4/12/2026 — LA LISTA DEI CLIENTI SI PORTA VIA (regola 2 dei paletti, voce europea «gestione dei clienti»).
 *
 * Il file lo apre un negoziante con un doppio clic in Excel italiano: queste prove dicono che si apre
 * a colonne giuste, con gli accenti, gli euro e le date come le scrive lui, e che un nome di consegna
 * scritto apposta non diventa una formula.
 */

const riga = (c: Partial<CustomerRow>): CustomerRow => ({
  userId: 'u1', fullName: 'Maria Rossi', totalSpent: 12.5, ordersCount: 2,
  lastOrderAt: '2026-12-03T23:30:00Z', lastOrderId: 'o1', firstOrderAt: '2026-11-01T10:00:00Z', ...c,
});

describe('la lista dei clienti per Excel', () => {
  it('comincia col BOM, separa col punto e virgola e va a capo come Excel', () => {
    const csv = csvDeiClienti([riga({})]);
    expect(csv.startsWith('﻿')).toBe(true);
    const righe = csv.slice(1).split('\r\n');
    expect(righe[0]).toBe(INTESTAZIONE_CSV.join(';'));
    expect(righe[1]).toBe('Maria Rossi;2;12,50;01/11/2026;04/12/2026;');
    expect(righe[2]).toBe('');
  });

  it('la data è quella di Piacenza: le 23:30 UTC del 3 dicembre sono già il 4', () => {
    expect(dataPerExcel('2026-12-03T23:30:00Z')).toBe('04/12/2026');
    expect(dataPerExcel('non è una data')).toBe('');
  });

  it('gli euro hanno la virgola e due decimali, senza punto delle migliaia', () => {
    expect(euroPerExcel(1234.5)).toBe('1234,50');
    expect(euroPerExcel(Number.NaN)).toBe('0,00');
  });

  it('un nome che comincia con = + - @ prende l’apostrofo: Excel non lo esegue', () => {
    const csv = csvDeiClienti([riga({ fullName: '=HYPERLINK("http://x.it","clic")' }), riga({ userId: 'u2', fullName: '+39 Mario' }), riga({ userId: 'u3', fullName: '@mario' }), riga({ userId: 'u4', fullName: '-1' })]);
    const righe = csv.slice(1).split('\r\n');
    expect(righe[1].startsWith(`"'=HYPERLINK(""http://x.it"",""clic"")"`)).toBe(true);
    expect(righe[2].startsWith(`'+39 Mario;`)).toBe(true);
    expect(righe[3].startsWith(`'@mario;`)).toBe(true);
    expect(righe[4].startsWith(`'-1;`)).toBe(true);
  });

  // Collaudo del 4/12, sera: togliendo la tabulazione dalla regola le prove restavano verdi, e la
  // protezione dagli spazi davanti stava solo in chi chiama.
  it('anche con tabulazione, spazi davanti o uguali «larghi» il campo prende l’apostrofo', () => {
    const csv = csvDeiClienti([
      riga({ fullName: '\t=1+1' }),
      riga({ userId: 'u2', fullName: ' =1+1' }),
      riga({ userId: 'u3', fullName: '\u00a0=1+1' }),
      riga({ userId: 'u4', fullName: '\u200b=1+1' }),
      riga({ userId: 'u5', fullName: '＝1+1' }),
      riga({ userId: 'u6', fullName: 'Mario = Rossi' }),
    ]);
    const righe = csv.slice(1).split('\r\n');
    for (const r of righe.slice(1, 6)) expect(r.startsWith(`'`), JSON.stringify(r)).toBe(true);
    expect(righe[6].startsWith('Mario = Rossi;'), 'un uguale in mezzo al nome non è una formula').toBe(true);
    // Una virgola nel nome: tra virgolette, così anche un programma che separa con la virgola tiene una cella sola.
    const conVirgola = csvDeiClienti([riga({ fullName: 'Mario,=HYPERLINK(1)' })]).split('\r\n')[1];
    expect(conVirgola.startsWith('"Mario,=HYPERLINK(1)";')).toBe(true);
  });

  it('punto e virgola, virgolette e a capo dentro una nota restano nella sua cella', () => {
    const csv = csvDeiClienti([riga({})], { u1: 'pane; ben "cotto"\ne senza sale' });
    expect(csv).toContain(';"pane; ben ""cotto""\ne senza sale"\r\n');
  });

  it('senza nome scrive «Cliente», e la nota di un altro cliente non finisce sulla riga sbagliata', () => {
    const csv = csvDeiClienti([riga({ fullName: null })], { altro: 'segreto' });
    expect(csv).toContain('\r\nCliente;2;');
    expect(csv).not.toContain('segreto');
  });

  it('dentro ci sono solo le sei colonne della pagina: niente telefono, email, indirizzo', () => {
    expect(INTESTAZIONE_CSV).toEqual(['Nome', 'Ordini', 'Speso (euro)', 'Primo ordine', 'Ultimo ordine', 'Nota']);
    expect(INTESTAZIONE_CSV.join(' ')).not.toMatch(/telefono|email|indirizzo|cellulare/i);
  });

  it('il file si chiama col giorno di Piacenza', () => {
    expect(nomeDelFile(new Date('2026-12-03T23:30:00Z'))).toBe('clienti-2026-12-04.csv');
  });
});

describe('le note e la tabella che non c’è ancora', () => {
  it('la nota si salva senza spazi ai lati e non oltre i 500 caratteri del database', () => {
    expect(notaPulita('  pane ben cotto  ')).toBe('pane ben cotto');
    expect(notaPulita('a'.repeat(600))).toHaveLength(LUNGHEZZA_MASSIMA_NOTA);
    // Un'emoji è un carattere solo: non si taglia a metà.
    const conEmoji = notaPulita('🥖'.repeat(600));
    expect(Array.from(conEmoji)).toHaveLength(LUNGHEZZA_MASSIMA_NOTA);
    expect(conEmoji.endsWith('🥖')).toBe(true);
    expect(LUNGHEZZA_MASSIMA_NOTA).toBe(500);
  });

  it('«la tabella non c’è» si riconosce; un guasto vero resta un guasto', () => {
    expect(tabellaNonAncoraCreata({ code: 'PGRST205', message: "Could not find the table 'public.note_sui_clienti' in the schema cache" })).toBe(true);
    expect(tabellaNonAncoraCreata({ code: '42P01', message: 'relation "public.note_sui_clienti" does not exist' })).toBe(true);
    expect(tabellaNonAncoraCreata({ message: 'relation "x" does not exist' })).toBe(true);
    expect(tabellaNonAncoraCreata({ code: '42501', message: 'permission denied for table note_sui_clienti' })).toBe(false);
    expect(tabellaNonAncoraCreata({ code: '', message: 'Failed to fetch' })).toBe(false);
    expect(tabellaNonAncoraCreata(null)).toBe(false);
  });
});

describe('i numeri scritti nel modulo', () => {
  it('«150.000» e «150000» sono lo stesso numero; vuoto è «non lo dico»', () => {
    expect(numeroDalCampo('150.000')).toBe(150000);
    expect(numeroDalCampo(' 150000 ')).toBe(150000);
    expect(numeroDalCampo('1.250.000')).toBe(1250000);
    expect(numeroDalCampo('')).toBeNull();
  });
  it('i centesimi dell’incasso si tolgono: il conto va per difetto', () => {
    expect(numeroDalCampo('150.000,50', 'euro')).toBe(150000);
    expect(numeroDalCampo('150000,50', 'euro')).toBe(150000);
    // Tre cifre dopo la virgola non sono centesimi: «150,000» voleva dire 150.000 (secondo collaudo).
    expect(numeroDalCampo('150,000', 'euro')).toBeUndefined();
    expect(numeroDalCampo('150.000,500', 'euro')).toBeUndefined();
    expect(numeroDalCampo('150,5', 'euro')).toBe(150);
  });
  // Collaudo del 4/12, sera: «7.5» diventava 75 megabit e dava il punto della linea a un'ADSL.
  it('la velocità con la virgola o col punto è un decimale, e si arrotonda per difetto', () => {
    expect(numeroDalCampo('7,5', 'velocita')).toBe(7);
    expect(numeroDalCampo('7.5', 'velocita')).toBe(7);
    expect(numeroDalCampo('29.5', 'velocita')).toBe(29);
    expect(numeroDalCampo('12.34', 'velocita')).toBe(12);
    // Secondo collaudo, 4/12 notte: sulla linea un punto con tre cifre è ambiguo («7.523»: 7,5 o 7523?).
    expect(numeroDalCampo('1.000', 'velocita'), 'ambiguo: si chiede di scriverlo senza punto').toBeUndefined();
    expect(numeroDalCampo('7.523', 'velocita')).toBeUndefined();
    expect(numeroDalCampo('7,523', 'velocita')).toBeUndefined();
    expect(numeroDalCampo('1000', 'velocita')).toBe(1000);
    expect(numeroDalCampo('100', 'velocita')).toBe(100);
  });
  it('le persone sono intere', () => {
    expect(numeroDalCampo('3', 'persone')).toBe(3);
    expect(numeroDalCampo('2,5', 'persone')).toBeUndefined();
    expect(numeroDalCampo('2.5', 'persone')).toBeUndefined();
  });
  it('lettere e segni non diventano un «vuoto» che cancella il numero di prima', () => {
    expect(numeroDalCampo('cento')).toBeUndefined();
    expect(numeroDalCampo('-3')).toBeUndefined();
    expect(numeroDalCampo('30 mega', 'velocita')).toBeUndefined();
    expect(numeroDalCampo('1,2,3', 'velocita')).toBeUndefined();
  });
});
