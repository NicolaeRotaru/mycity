/**
 * La sola radice «Alimentari» proposta su un prodotto che sta già in «Pane e forno» non scrive
 * niente (giusto), ma deve dirlo: «Categoria lasciata in …», non «nessuna modifica valida» né
 * l'invito a scriverla a mano nel campo (che riporterebbe il difetto originale).
 */
import { describe, it, expect } from 'vitest';
import {
  messaggioDellaChatDopoIlPatch,
  pianoPatchPerIlModulo,
  resolveAiPatch,
  type CategoryRow,
} from '@/lib/products/aiPatch';

const categories: CategoryRow[] = [
  { id: 'alim', name: 'Alimentari', slug: 'alimentari', parent_id: null },
  { id: 'pane', name: 'Pane e forno', slug: 'pane-e-forno', parent_id: 'alim' },
];
const PROPOSTA = { category_slug: 'alimentari' };

describe('la sola radice su un prodotto già nella sua sottocategoria', () => {
  it('il server non scrive la categoria e dice che resta dov\'è', () => {
    const r = resolveAiPatch({ patch: PROPOSTA, current: { attributes: {}, category_id: 'pane', price: 3 }, categories });
    expect(r.update).toEqual({});
    expect(r.restaDove).toMatch(/Categoria lasciata in «Pane e forno»/);
    // La frase non è un rifiuto né una modifica: le richieste dell'AD li leggono come problemi.
    expect(r.rifiutati).toEqual([]);
    expect(r.changed).toEqual([]);
  });

  it('con altre modifiche valide la categoria resta e il resto si scrive', () => {
    const r = resolveAiPatch({
      patch: { ...PROPOSTA, name: 'Focaccia' },
      current: { attributes: {}, category_id: 'pane', price: 3 },
      categories,
    });
    expect(r.update).toEqual({ name: 'Focaccia' });
    expect(r.update).not.toHaveProperty('category_id');
    expect(r.rifiutati).toEqual([]);
  });

  it('la chat dice che il prodotto resta dov\'è, senza invitare a scriverla a mano', () => {
    const piano = pianoPatchPerIlModulo(PROPOSTA, { categorie: categories, categoriaAttuale: 'pane', modo: 'edit' });
    const m = messaggioDellaChatDopoIlPatch('Fatto!', { cambiati: piano.cambiati, daControllare: piano.daControllare }, true);
    expect(m.testo).toMatch(/Categoria lasciata in «Pane e forno»/);
    expect(m.testo).not.toMatch(/Scrivilo tu nel campo|NON è stata scritta/);
    expect(m.aggiornato).toBe(false);
  });
});
