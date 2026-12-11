import { describe, it, expect } from 'vitest';
import { fraseMostrabile } from '@/lib/agenzia/rapporto';

/**
 * Un obiettivo del piano («Raccogliere 30 recensioni entro marzo») nomina un numero di recensioni da raggiungere, non
 * uno letto su Google: il controllo comune delle frasi lo scartava, e una frase scartata fa cadere tutto il piano.
 * Un conteggio di Google detto come un fatto («Raccogliamo 87 recensioni su Google», «Arriviamo a 120 recensioni su
 * Google») resta scartato, e così quello che si nasconde accanto a un obiettivo («… siamo a 120 su Maps»).
 */

const passa = (t: string) => fraseMostrabile(t, 1, 300) !== null;

describe('un obiettivo di recensioni passa', () => {
  it.each([
    'Raccogliere 30 recensioni entro marzo.',
    'Obiettivo del mese: 30 recensioni nuove.',
    'Arrivare alle 50 recensioni entro marzo.',
    'Scheda Google: raccogliere 30 recensioni entro marzo.',
    'Ottenere almeno 20 recensioni nuove entro Pasqua.',
    'Obiettivo: 30 recensioni nuove entro marzo.',
    'Punteremo a 40 recensioni nuove nel primo trimestre.',
  ])('«%s»', (t) => {
    expect(passa(t)).toBe(true);
  });
});

describe('un conteggio di Google resta scartato', () => {
  it.each([
    'Raccogliamo 87 recensioni su Google.',
    'Raccogliere 30 recensioni: siamo a 120 su Maps.',
    'Arriviamo a 120 recensioni su Google.',
    'Raccogliere 30 recensioni, ne abbiamo 120.',
    'Obiettivo del locale: su Google ci sono 120 recensioni.',
    'Su Google leggiamo che puntiamo a 120 recensioni.',
    'Raccogliere da Google 120 recensioni.',
    'Raccogliere 30 recensioni e avere 4,8 su Google.',
    'Abbiamo già 120 recensioni e vogliamo crescere.',
    'Obiettivo: 30 recensioni, oltre alle 120 già presenti.',
    // già scartate oggi
    'Il locale ha 120 recensioni.',
    'Su Google il locale ha 4,6 stelle e 120 recensioni.',
    'Più di 120 recensioni positive.',
    'Quattro e mezzo su cinque.',
  ])('«%s»', (t) => {
    expect(passa(t)).toBe(false);
  });
});

describe('le frasi vicine che passano oggi passano ancora', () => {
  it.each([
    'Chiedere ai clienti contenti di lasciare una recensione.',
    'Rispondere a ogni recensione con calma e gentilezza.',
    'Il sito del 2015 senza mappa di Google è da rifare.',
    '3 post con le stelle di Natale in vetrina.',
    'Aggiornare la scheda su Google Maps con le foto nuove.',
  ])('«%s»', (t) => {
    expect(passa(t)).toBe(true);
  });
});

/*
 * Il giro di correzione (revisore di oggi): obiettivi leciti ancora scartati, e conteggi di Google accanto a un
 * obiettivo che sulla base cadevano e il primo tentativo lasciava passare.
 */
describe('giro di correzione: gli obiettivi di recensioni passano', () => {
  it.each([
    'Obiettivo del primo mese: 30 recensioni nuove.',
    'Obiettivo del prossimo mese: 20 recensioni nuove.',
    'Obiettivo del primo trimestre: 40 recensioni nuove.',
    'Obiettivo dei prossimi tre mesi: 30 recensioni.',
    'Obiettivo per il 2027: 100 recensioni.',
    'Obiettivo a fine anno: 100 recensioni.',
    'Obiettivo entro marzo: 30 recensioni.',
    'Obiettivo realistico: 30 recensioni nuove entro marzo.',
    'Raccogliere ogni mese 10 recensioni nuove.',
    'Raccogliere, entro marzo, 30 recensioni nuove.',
    'Raccogliere in tre mesi 30 recensioni.',
    'Raccogliere 30-40 recensioni entro marzo.',
    'Puntiamo a 30 recensioni entro marzo.',
  ])('«%s»', (t) => {
    expect(passa(t)).toBe(true);
  });
});

describe('giro di correzione: il conteggio di Google accanto a un obiettivo resta scartato', () => {
  it.each([
    'Raccogliere 30 recensioni su Google, dopo le 120 già presenti.',
    'Raccogliere 30 recensioni nuove dopo le 87 già raccolte.',
    'Obiettivo 30 recensioni; oggi sono 87.',
    'Raccogliere 30 recensioni: Google ne mostra 87.',
    'Raccogliere 30 recensioni; su Tripadvisor 87.',
    'Raccogliere 30 recensioni nuove, su Google ora 87.',
    'Raccogliere 30 recensioni nuove sulle 87 che abbiamo su Google.',
    'Obiettivo 30 recensioni; sulla scheda Google ce ne sono 87.',
    'Arrivare a 120 recensioni partendo da 87.',
  ])('«%s»', (t) => {
    expect(passa(t)).toBe(false);
  });
});
