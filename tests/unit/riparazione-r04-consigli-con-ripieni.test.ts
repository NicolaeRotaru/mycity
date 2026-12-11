import { describe, expect, it } from 'vitest';
import { controllaNelNegozio } from '@/lib/products/controllo-della-scheda';

const allergeni = (name: string, description: string, dichiarati: string) =>
  controllaNelNegozio({
    prodotto: { id: 'p', name, description, category_id: 'cat-latticini', attributes: { allergeni: dichiarati } },
    alimento: true,
  }).map((p) => p.trovato);

describe('«ripieni» dentro un consiglio d\'uso non è la ricetta', () => {
  it('ricotta «ideale per ripieni di tortelli» non chiede il glutine', () => {
    expect(allergeni('Ricotta vaccina', 'Ricotta fresca, ideale per ripieni di tortelli.', 'latte')).toEqual([]);
    expect(allergeni('Ricotta vaccina', 'Ricotta fresca, ottima per i ripieni di tortelli e anolini.', 'latte')).toEqual([]);
  });

  it('un ripieno che è un ingrediente conta ancora', () => {
    expect(allergeni('Cornetto', 'Ottimo a colazione ripieno di crema alle nocciole.', 'glutine, latte, uova')).toEqual(['nocciole']);
  });
});
