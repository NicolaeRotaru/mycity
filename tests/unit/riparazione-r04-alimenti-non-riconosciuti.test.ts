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
  ])('%s', (nome) => {
    expect(sembraUnAlimento(nome), nome).not.toBeNull();
  });

  it('gli oggetti con la stessa parola restano oggetti', () => {
    for (const nome of ['Tagliere per il pane', 'Barrette per capelli', 'Libro di pastiera e dolci', 'Candela al profumo di pesto']) {
      expect(sembraUnAlimento(nome), nome).toBeNull();
    }
  });
});
