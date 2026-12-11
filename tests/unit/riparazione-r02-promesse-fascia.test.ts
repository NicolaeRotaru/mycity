// Il filtro delle promesse conta «a settimana» come quattro volte al mese, per ogni numero della frase coordinata.
import { expect, test } from 'vitest';
import { promessaFuoriFascia } from '@/lib/agenti/scheda';

test('«3 post e 2 video a settimana»: la frequenza vale per post e video, e si riporta al mese', () => {
  expect(promessaFuoriFascia('business', 'Pubblichiamo 3 post e 2 video a settimana.')).toBe(true); // 8 video al mese contro 2
  expect(promessaFuoriFascia('base', 'Sul profilo 3 post a settimana.')).toBe(true); // 12 al mese contro 8
  expect(promessaFuoriFascia('business', 'Sul profilo 4 post a settimana.')).toBe(true); // 16 al mese contro 12
});

test('«n volte a settimana» si riporta al mese', () => {
  expect(promessaFuoriFascia('base', 'Un post 3 volte a settimana.')).toBe(true);
  expect(promessaFuoriFascia('business', 'Un video 1 volta al mese e un post 5 volte a settimana.')).toBe(true);
});

test('le frasi dentro il listino restano giuste', () => {
  expect(promessaFuoriFascia('business', 'Pubblichiamo 12 post al mese e 2 video al mese.')).toBe(false);
  expect(promessaFuoriFascia('business', 'Pubblichiamo 2 post a settimana.')).toBe(false); // 8 al mese
  expect(promessaFuoriFascia('base', 'Sul profilo 2 post a settimana.')).toBe(false); // 8 al mese
  expect(promessaFuoriFascia('business', '12 post al mese, e l’analisi ogni mese.')).toBe(false);
});

test('«ogni settimana 4 post»: la settimana prima del numero vale quattro volte', () => {
  expect(promessaFuoriFascia('business', 'Ogni settimana 4 post sul vostro profilo.')).toBe(true); // 16 al mese contro 12
  expect(promessaFuoriFascia('business', 'Ogni settimana 2 post sul vostro profilo.')).toBe(false); // 8 al mese
});

test('«una volta a settimana un video» nel Business sono 4 video al mese contro 2', () => {
  expect(promessaFuoriFascia('business', 'Una volta a settimana un video per il vostro negozio.')).toBe(true);
  expect(promessaFuoriFascia('business', 'Un video una volta al mese.')).toBe(false);
  expect(promessaFuoriFascia('business', 'Un video 1 volta al mese e un post 5 volte a settimana.')).toBe(true);
});

test('«2 volte a settimana» per i video del mese è una frase sul contatto, non una promessa di pubblicazione', () => {
  for (const id of ['business', 'premium'] as const) {
    expect(promessaFuoriFascia(id, 'Vi scriviamo 2 volte a settimana per i video del mese.')).toBe(false);
  }
  expect(promessaFuoriFascia('business', 'Vi scriviamo 2 volte a settimana.')).toBe(false);
});

test('«ogni settimana» con un verbo in mezzo conta; riferito a un\'altra cosa non moltiplica i post', () => {
  expect(promessaFuoriFascia('base', 'Ogni settimana pubblichiamo 3 post.')).toBe(true); // 12 contro 8
  expect(promessaFuoriFascia('base', 'Ogni settimana pubblichiamo 4 post.')).toBe(true); // 16 contro 8
  expect(promessaFuoriFascia('base', 'Ogni settimana pubblichiamo 1 post.')).toBe(false); // 4
  expect(promessaFuoriFascia('base', 'Ogni mese 8 post, ogni settimana un controllo.')).toBe(false);
  expect(promessaFuoriFascia('business', 'Ogni mese 8 post, ogni settimana un controllo.')).toBe(false);
});
