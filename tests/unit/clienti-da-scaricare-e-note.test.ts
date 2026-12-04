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
    expect(numeroDalCampo('')).toBeNull();
  });
  it('virgole e lettere non diventano un «vuoto» che cancella il numero di prima', () => {
    expect(numeroDalCampo('150000,50')).toBeUndefined();
    expect(numeroDalCampo('cento')).toBeUndefined();
    expect(numeroDalCampo('-3')).toBeUndefined();
  });
});
