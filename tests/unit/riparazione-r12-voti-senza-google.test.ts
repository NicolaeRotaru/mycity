import { describe, it, expect } from 'vitest';
import { fraseMostrabile } from '@/lib/agenzia/rapporto';

/**
 * Il controllo comune delle frasi (rapporto, piano dell'AD, bozza del sito) scarta i voti anche quando non c'è la
 * parola «Google» e non c'è un conteggio di recensioni: «voto 9», «9/10», «un 4 e mezzo», «nove clienti su dieci».
 * Una frase scartata fa cadere tutto il documento: per questo ogni forma ha la sua parola-spia e le frasi lecite
 * accanto («Giovedì 2/10 un post…», «Albergo 3 stelle…») restano. Il collaudo della volta scorsa le aveva rotte.
 */

const passa = (t: string) => fraseMostrabile(t, 1, 300) !== null;

describe('i voti detti senza Google né conteggio si scartano', () => {
  it.each([
    'Un 4 e mezzo che ci fa piacere.',
    'I clienti ci danno quattro virgola sette.',
    'Il 95% delle recensioni è positivo.',
    'Il 98% dei clienti è soddisfatto della cucina.',
    '9 clienti su 10 ci consigliano a chi passa.',
    'Otto clienti su dieci ci consigliano agli amici.',
    'Nove clienti su dieci ci consigliano.',
    'Voto 9 per la cucina di casa.',
    'Voto: 9 per la pizza.',
    'Voto: 9 su 10 per la cucina di casa.',
    'Un bel 9/10 dai clienti della domenica.',
    'La pizza ha 4,5/5 fra gli ospiti.',
    'Cinque stelle per la cucina di casa.',
    'Il locale ha 5 stelle tra i clienti.',
    'I clienti ci mettono 5 stelline.',
    'Ospiti entusiasti: ★★★★★',
    'Centinaia di recensioni positive per la cucina.',
    // già scartate oggi: devono restare scartate
    'Su Google il locale ha 4,6 stelle.',
    'Il locale ha 4,6 su 5 fra i clienti.',
    'Quattro e mezzo su cinque per la cucina.',
    'Più di 120 recensioni positive.',
  ])('«%s» cade', (t) => {
    expect(passa(t)).toBe(false);
  });
});

describe('le frasi lecite accanto restano', () => {
  it.each([
    'Giovedì 2/10 un post sui social media per la castagnata.',
    'In media 4/5 post a settimana su Instagram.',
    'Albergo 3 stelle a due passi dal Duomo.',
    'Ristorante con 1 stella Michelin.',
    'Minestrina con le stelline per i bambini.',
    'Fino a 60 persone su 2 sale, apprezzate per i pranzi di lavoro.',
    'Aperti alle 5 e mezzo del mattino per i lavoratori.',
    'Il 20% dei clienti in più a pranzo con il nuovo menù.',
    'Il 31/5 inauguriamo il dehors nuovo.',
    'Le stelle di Natale in vetrina da dicembre.',
    'Un post su 3 sale diverse del locale.',
    'Il sito ha un voto alto per la velocità nel test tecnico.',
    'Pubblichiamo 3 post a settimana su Instagram.',
    'Clienti di passaggio e clienti abituali, a pranzo e a cena.',
    'La cucina è curata e i clienti la apprezzano molto.',
  ])('«%s» passa', (t) => {
    expect(passa(t)).toBe(true);
  });
});
