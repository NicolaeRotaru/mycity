import { describe, expect, it } from 'vitest';
import { controllaNelNegozio } from '@/lib/products/controllo-della-scheda';

const grappa = (description: string) => ({
  id: 'p1',
  name: 'Grappa di Gutturnio',
  description,
  category_id: 'c-liquori',
  attributes: { allergeni: 'nessuno' },
});

describe('la grappa descritta come distillato di vinacce non chiede i solfiti', () => {
  it('«distillato delle vinacce del Gutturnio» non fa scattare i solfiti', () => {
    const p = controllaNelNegozio({ prodotto: grappa('Distillato delle vinacce del Gutturnio, invecchiato in botte.'), alimento: true });
    expect(p.filter((x) => x.regola === 'allergene')).toEqual([]);
  });

  it('un vino col Gutturnio nella descrizione chiede ancora i solfiti', () => {
    const p = controllaNelNegozio({
      prodotto: { ...grappa('Vino rosso fermo, Gutturnio dei colli piacentini.'), name: 'Vino rosso dei colli' },
      alimento: true,
    });
    expect(p.some((x) => x.regola === 'allergene' && /solfiti/.test(x.dettaglio ?? ''))).toBe(true);
  });
});
