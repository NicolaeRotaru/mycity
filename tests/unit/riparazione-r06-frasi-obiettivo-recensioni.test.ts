import { describe, expect, it } from 'vitest';
import { fraseMostrabile } from '@/lib/agenzia/rapporto';

// Un obiettivo di recensioni da raccogliere è lecito; un numero di recensioni (o un voto) letto su Google no.
const OBIETTIVI = [
  'Raccogliere 30 recensioni entro marzo.',
  'Obiettivo: 30 recensioni entro marzo.',
  'Puntiamo a ottenere 20 nuove recensioni in primavera.',
  'Chiediamo 15 recensioni ai clienti più fedeli entro aprile.',
  'Raccogliere 30 recensioni su Google entro marzo.',
  // giro di correzione: restano lecite
  'Ottenere 20 nuove recensioni.',
  'Raggiungere 30 recensioni.',
  'Raccogliere trenta recensioni entro marzo.',
  'Obiettivo: 30 recensioni.',
  'Arrivare a quota 50 recensioni entro giugno.',
];

const ANCORA_SCARTATE = [
  'Abbiamo 120 recensioni.',
  'Il locale ha 350 recensioni a 4,8.',
  'Su Google ci sono 120 recensioni.',
  'Raccogliere 30 recensioni e arrivare a 4,8 su Google.',
  'Raccogliere 30 recensioni oltre alle 120 recensioni già presenti.',
  // Collaudo dell'11/12/2026: un conteggio di Google dopo un verbo di obiettivo passava
  'Obiettivo del locale: su Google ci sono 120 recensioni.',
  'Come obiettivo, Google mostra 120 recensioni di clienti.',
  'Su Google leggiamo che puntiamo a 120 recensioni.',
  'Raccogliere da Google 120 recensioni.',
  // quello che dice il commento del codice: «oltre alle 120 già presenti» fa scartare la frase
  'Raccogliere 30 recensioni entro marzo, oltre alle 120 già presenti.',
  'Raccogliere 30 recensioni entro marzo e avere 4,8 su Google.',
  'Arrivare a 50 recensioni su Google con 4,7.',
  'Abbiamo già 120 recensioni e vogliamo raccogliere 30 recensioni.',
  // i voti senza Google restano scartati anche insieme a un obiettivo
  'Raccogliere 30 recensioni: i clienti ci danno un 4 e mezzo.',
  'Il 95% delle recensioni è positivo.',
  'Voto 9 per la pizza, dicono i clienti.',
];

describe('R06: un obiettivo di recensioni passa il controllo comune delle frasi', () => {
  it.each(OBIETTIVI)('lascia passare «%s»', (f) => {
    expect(fraseMostrabile(f, 1, 300)).toBe(f);
  });
  it.each(ANCORA_SCARTATE)('scarta ancora «%s»', (f) => {
    expect(fraseMostrabile(f, 1, 300)).toBeNull();
  });
});
