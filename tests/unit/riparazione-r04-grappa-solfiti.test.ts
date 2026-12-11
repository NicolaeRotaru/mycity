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

describe('il nome «Grappa» da solo non si prende la prima parola della descrizione', () => {
  const soloGrappa = (description: string) => ({ ...grappa(description), name: 'Grappa' });

  it('«Grappa» + «Distillato di vinacce di Barbera.» non fa scattare i solfiti', () => {
    const p = controllaNelNegozio({ prodotto: soloGrappa('Distillato di vinacce di Barbera.'), alimento: true });
    expect(p.filter((x) => x.regola === 'allergene' && /solfiti/.test(x.dettaglio ?? ''))).toEqual([]);
  });

  it('«Grappa» + «Distillato di vinacce del Gutturnio.» non fa scattare i solfiti', () => {
    const p = controllaNelNegozio({ prodotto: soloGrappa('Distillato di vinacce del Gutturnio.'), alimento: true });
    expect(p.filter((x) => x.regola === 'allergene' && /solfiti/.test(x.dettaglio ?? ''))).toEqual([]);
  });

  it('un vino di Barbera chiede ancora i solfiti', () => {
    const p = controllaNelNegozio({
      prodotto: { ...grappa('Vino rosso fermo dei colli piacentini.'), name: 'Barbera dei colli' },
      alimento: true,
    });
    expect(p.some((x) => x.regola === 'allergene' && /solfiti/.test(x.dettaglio ?? ''))).toBe(true);
  });
});
