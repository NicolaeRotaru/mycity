import { describe, expect, it } from 'vitest';
import { fraseMostrabile } from '@/lib/agenzia/rapporto';

// Un voto detto senza «Google», senza stelle e senza un conteggio non deve passare il controllo comune delle frasi.
const VOTI = [
  'I clienti ci danno un 4 e mezzo.',
  'Valutazione media altissima: quattro virgola sette.',
  'Il 95% delle recensioni è positivo.',
  '9 clienti su 10 ci consigliano.',
  'Voto 9 per la pizza, dicono i clienti.',
  'La pizza prende 9/10 da chi la prova.',
  'Le stelline dei clienti sono quasi tutte cinque.',
  'Centinaia di recensioni entusiaste dei clienti.',
  'Ospiti entusiasti: 5 Stelle',
  'Merita un 5 stelle',
  '5/5 per la cucina, dicono le recensioni',
  // i voti detti con Google restano scartati
  'Su Google abbiamo 4,6 stelle.',
  'Il locale ha 4,8 su cinque.',
];

// Frasi lecite vicine: non si devono perdere (una frase scartata fa cadere tutta la bozza).
const LECITE = [
  'Chiudiamo alle 5 e mezzo del pomeriggio.',
  'Puntiamo a un aumento del 20% dei clienti in più.',
  'Il mercato è il 31/5 in piazza.',
  'Mettiamo le stelle di Natale in vetrina per i clienti.',
  'Rispondere al 100% delle recensioni entro due giorni.',
  'Apriamo il 9/10 con una serata speciale.',
  'Tre clienti su dieci tornano ogni settimana.',
  'Pubblichiamo un post a settimana sui piatti del giorno.',
];

describe('R06: i voti senza Google, stelle o conteggio non passano il controllo comune delle frasi', () => {
  it.each(VOTI)('scarta «%s»', (f) => {
    expect(fraseMostrabile(f, 1, 300)).toBeNull();
  });
  it.each(LECITE)('lascia passare «%s»', (f) => {
    expect(fraseMostrabile(f, 1, 300)).toBe(f);
  });
});
