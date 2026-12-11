import { describe, expect, it } from 'vitest';
import { sembraUnAlimento } from '@/lib/products/controllo-della-scheda';

// Voce «il controllo "sembra un alimento" perde ancora parte del cibo». L'elenco dei 20 nomi del collaudo non sta
// nel registro compatto: qui ci sono i nomi della voce, le tre perdite del giro di correzione e piatti «alla» veri.
describe('il controllo «sembra un alimento» riconosce i piatti che la voce nomina', () => {
  it.each([
    'Pastiera', 'Barrette proteiche cioccolato',
    'Penne', 'Penne integrali', 'Wafer cioccolato',
    'Spaghetti alla carbonara', 'Pasta alla norma', 'Pollo alla cacciatora', 'Trippa alla fiorentina',
    'Cotoletta alla milanese', 'Saltimbocca alla romana', 'Melanzane alla parmigiana', 'Ossobuco alla milanese',
    'Polpette al sugo', 'Vitello tonnato', 'Fettuccine Alfredo', 'Crema pasticcera', 'Carpaccio', 'Cannolo siciliano',
    'Lasagne alla bolognese', 'Gnocchi alla sorrentina', 'Tagliatelle al ragù',
  ])('%s', (nome) => {
    expect(sembraUnAlimento(nome), nome).not.toBeNull();
  });

  it.each([
    'Borsa alla moda', 'Penne a sfera', 'Wafer di silicio', 'Stampi per muffin', 'Lampada alla moda',
    'Giacca alla marinara', 'Camicia alla coreana', 'Cappello alla pescatora', 'Collana alla moda',
    'Gonna alla romana', 'Cuscino alla turca', 'Tenda alla veneziana', 'Divano alla moda', 'Candela alla vaniglia',
    'Sapone alla lavanda', 'Penne e quaderni', 'Penne colorate', 'Set di penne stilografiche',
  ])('un oggetto non sembra un alimento: %s', (nome) => {
    expect(sembraUnAlimento(nome), nome).toBeNull();
  });
});
