/**
 * Un voto detto senza la parola «Google» non passa il controllo comune delle frasi (lib/agenzia/rapporto.ts,
 * fraseMostrabile): stelle precedute da una cifra, simboli di stella, sinonimi di recensione con un numero. La categoria
 * ufficiale di un albergo («albergo a 3 stelle») e le date («il mercato del 4/5») restano mostrabili.
 */
import { describe, expect, it } from 'vitest';
import { fraseMostrabile, temaMostrabile } from '@/lib/agenzia/rapporto';

const mostra = (t: string) => fraseMostrabile(t, 1, 10_000);

describe('un voto senza «Google» non si mostra', () => {
  it.each([
    'Il locale ha una media di 4,5 stelle fra i clienti.',
    'I clienti gli danno 5 stelle quasi sempre.',
    'Il giudizio dei clienti è ★★★★★ da mesi.',
    'Ha raccolto 230 opinioni dei clienti in un anno.',
    'Ha raccolto 230 voti in un anno.',
    'Il bar ha 5 stelline.',
    'Ha 4.5 stelle.',
    'Per i clienti è un hotel da 4 stelle su 5.',
    'Il bar ha quattro stelle e mezzo.',
    'Cinque stelle piene, dicono i clienti.',
    'Ha duecento recensioni.',
    'Prende 8,5 su 10.',
    'Il servizio prende 9/10 dai clienti abituali.',
    'Ha una media di 4/5 fra chi ci va.',
    'Un ⭐ per tutti.',
  ])('«%s» si ferma', (t) => {
    expect(mostra(t)).toBeNull();
  });

  it('un tema con le stelle non si mostra', () => {
    expect(temaMostrabile('5 stelle al servizio')).toBe(false);
  });
});

describe('le frasi vere restano', () => {
  it.each([
    "L'Hotel Roma a 4 stelle è a due passi.",
    'Albergo diffuso a 3 stelle in centro.',
    'Vicino a un albergo a 3 stelle.',
    'Il B&B 3 stelle di fronte.',
    'Hotel 4 stelle superior in centro.',
    'Un hotel a cinque stelle apre in piazza.',
    'Il mercato del 4/5 in piazza Cavalli.',
    'Dal 25/5 al 2/6 la fiera.',
    '3 post con le stelle di Natale.',
    'La notte delle stelle cadenti il 10 agosto.',
    'Le risposte alle recensioni scritte da noi.',
    '8 persone su 10 cercano online prima di uscire.',
    'Il Movimento 5 Stelle governa la città.',
  ])('«%s» si mostra', (t) => {
    expect(mostra(t)).toBe(t);
  });
});
