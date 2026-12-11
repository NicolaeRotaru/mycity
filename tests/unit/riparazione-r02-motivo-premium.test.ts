// Nel Premium lo scarto di una promessa viene solo da più post o video del listino, e il motivo lo dice.
import { expect, test } from 'vitest';
import { pulisci } from '@/lib/agenti/scheda';

test('Premium: troppi post scartati col motivo giusto, senza nominare storie, pagine o visite', () => {
  const r = pulisci({ su_misura: { premium: { perche: 'Il servizio completo.', social: 'Vi pubblichiamo 30 post al mese.' } } });
  expect(r.su_misura?.premium?.servizi.social).toBeUndefined();
  const motivo = r.scartati.join(' | ');
  expect(motivo).toMatch(/più post o video del listino/);
  expect(motivo).not.toMatch(/storie|visite|referente/);
});

test('Premium: dentro il listino passa (20 post, 4 video, storie e visite)', () => {
  const r = pulisci({ su_misura: { premium: { perche: 'Il servizio completo.', social: 'Le storie ogni giorno, 20 post, 4 video e una visita al mese.' } } });
  expect(r.su_misura?.premium?.servizi.social).toBeTruthy();
  expect(r.scartati).toEqual([]);
});

test('Base: il motivo resta quello delle promesse fuori fascia', () => {
  const r = pulisci({ su_misura: { base: { social: 'Con il Base 2 video al mese.' } } });
  expect(r.scartati.join(' ')).toMatch(/non dà/);
});
