import { describe, expect, it } from 'vitest';
import { controllaNelNegozio } from '@/lib/products/controllo-della-scheda';

const allergeni = (name: string, description: string, dichiarati: string) =>
  controllaNelNegozio({
    prodotto: { id: 'p', name, description, category_id: 'cat-latticini', attributes: { allergeni: dichiarati } },
    alimento: true,
  }).map((p) => p.trovato);

describe('«fatti», «contiene», «ingredienti» dentro un consiglio d\'uso non fanno scattare un allergene falso', () => {
  it('«dolci fatti in casa» è un uso, non la ricetta', () => {
    expect(allergeni('Ricotta vaccina', 'Ricotta fresca, perfetta per dolci fatti in casa con pane o biscotti, come preferisci.', 'latte')).toEqual([]);
    expect(allergeni('Mascarpone', 'Ideale per torte fatte in casa e per i ripieni, con pane e biscotti a piacere.', 'latte')).toEqual([]);
  });

  it('«la confezione contiene 250 g» è la quantità, non gli ingredienti', () => {
    expect(allergeni('Ricotta vaccina', 'Ottima per la colazione, la confezione contiene 250 g, con pane e crackers inclusi nel cestino.', 'latte')).toEqual([]);
    expect(allergeni('Burrata', 'Ottima per l\'aperitivo, il vasetto contiene due burrate da 125 g, con pane e pomodori nel cestino.', 'latte')).toEqual([]);
  });

  it('«ingredienti per le torte» è un uso, non la ricetta', () => {
    expect(allergeni('Ricotta vaccina', 'Ottima per i dolci, ingredienti per le torte con farina e uova.', 'latte')).toEqual([]);
  });

  it('le dichiarazioni vere restano: nocciole dopo «fatti con», «contiene», «ingredienti genuini come»', () => {
    expect(allergeni('Biscotti', 'Ideali per la colazione fatti con farina e nocciole.', 'glutine')).toEqual(['nocciole']);
    expect(allergeni('Granola', 'Perfetta con lo yogurt e contiene nocciole tostate.', 'glutine')).toEqual(['nocciole']);
    expect(allergeni('Biscotti', 'Ideali per la merenda con ingredienti genuini come farina e nocciole.', 'glutine')).toEqual(['nocciole']);
  });
});
