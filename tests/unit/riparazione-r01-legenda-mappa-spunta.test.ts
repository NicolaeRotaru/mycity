import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COLORI } from '@/lib/agenti/clienti-vista';

// «già su MyCity» e «sì / iscritta» hanno la stessa tinta: li distingue solo la spunta del segnaposto,
// e la legenda la mostra solo se la vista la dichiara.
describe('legenda della mappa dei clienti: la spunta', () => {
  it('«già su MyCity» porta la spunta', () => {
    expect(COLORI.mycity.spunta).toBe(true);
  });
  it('«sì / iscritta» non la porta, anche se ha la stessa tinta', () => {
    expect(COLORI.si.tinta).toBe(COLORI.mycity.tinta);
    expect(COLORI.si.spunta).toBeUndefined();
  });
  it('nessun altro stato ha la spunta', () => {
    const conSpunta = Object.entries(COLORI).filter(([, v]) => v.spunta).map(([k]) => k);
    expect(conSpunta).toEqual(['mycity']);
  });
});

describe('la pagina disegna la spunta nella legenda', () => {
  const pagina = readFileSync(join(process.cwd(), 'app', 'agente', 'clienti', 'page.tsx'), 'utf8');
  const legenda = pagina.slice(pagina.indexOf('Legenda dei colori'), pagina.indexOf('Legenda delle icone'));
  it('il pallino di ogni stato con `spunta` contiene la spunta', () => {
    // `{v.spunta && <Check` e basta: né negata (`!v.spunta`) né sull'oggetto di un altro (`x.v.spunta`).
    expect(legenda).toMatch(/\{\s*v\.spunta\s*&&\s*<Check\b/);
    expect(legenda, 'la spunta è negata: starebbe su tutti gli stati tranne «già su MyCity»').not.toMatch(/!\s*v\.spunta/);
  });
});
