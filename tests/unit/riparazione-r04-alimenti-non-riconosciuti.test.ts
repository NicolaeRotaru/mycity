import { describe, expect, it } from 'vitest';
import { sembraUnAlimento } from '@/lib/products/controllo-della-scheda';

describe('il controllo «sembra un alimento» riconosce anche questi', () => {
  it.each([
    'Pastiera napoletana',
    'Pastiera',
    'Barrette proteiche cioccolato',
    'Trofie alla genovese',
    'Orecchiette alle cime di rapa',
    'Pizzoccheri alla valtellinese',
    'Penne all\'arrabbiata',
    'Sfogliatelle ricce',
    'Pesto al basilico',
    'Penne rigate',
    'Penne lisce',
    'Babà al rum',
    'Cappelletti in brodo',
    'Ciambella al limone',
    'Muffin ai mirtilli',
    'Cassata siciliana',
  ])('%s', (nome) => {
    expect(sembraUnAlimento(nome), nome).not.toBeNull();
  });

  it('gli oggetti con la stessa parola restano oggetti', () => {
    for (const nome of ['Tagliere per il pane', 'Barrette per capelli', 'Libro di pastiera e dolci', 'Candela al profumo di pesto']) {
      expect(sembraUnAlimento(nome), nome).toBeNull();
    }
  });

  it.each([
    'Penne a sfera blu',
    'Set di penne stilografiche',
    'Penne biro',
    'Penne per lavagna',
    'Penne gel',
    'Penne e matite',
    'Pesto in marmo',
    'Wafer di silicio',
    'Baba Yaga costume',
    'Stampo muffin',
    'Muffin tin teglia',
    'Cookies cutter set',
    'Sfoglia oro per decorazioni',
    'Cassata tovaglia',
    'Ragu t-shirt',
    'Pizzoccheri maglietta',
    'Orecchiette ceramica',
    'Plumcake stampo',
    'Muesli bowl ciotola',
    'Ciambella salvagente',
    'Sfogliatella portachiavi',
    'Cappelletti da pesca',
    'Cappelletti di paglia',
    'Linguine bag',
  ])('un oggetto col nome di un piatto non sembra un alimento: %s', (nome) => {
    expect(sembraUnAlimento(nome), nome).toBeNull();
  });
});
