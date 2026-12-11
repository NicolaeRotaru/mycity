/**
 * 5/12/2026 — LA SOTTOCATEGORIA INDOVINATA MALE NON PORTA IL PANE SULLA SOLA RADICE.
 *
 * Il difetto (grave, registro del sito): al modello della chat e del lotto
 * arrivano solo le categorie di primo livello, e il nome della sottocategoria
 * lo indovina. Il fornaio scrive «sposta la focaccia in Pane», la categoria vera
 * si chiama «Panificio»: prima il prodotto finiva sulla sola radice
 * «Alimentari», usciva da «Panificio» e tornava rimborsabile per ripensamento.
 *
 * Si accende con gli strumenti AI per i negozi (AI_NEGOZI_ACCESA, riaccesi il
 * 5/12): la prova chiama la libreria che usano tutte le rotte che scrivono
 * (catalog-apply, catalog-apply-bulk, catalog-batch/apply) e il modulo.
 */
import { describe, it, expect } from 'vitest';
import {
  resolveAiPatch,
  pianoPatchPerIlModulo,
  categoriaDellaProposta,
  type CategoryRow,
} from '@/lib/products/aiPatch';

const categorie: CategoryRow[] = [
  { id: 'cat-alimentari', name: 'Alimentari', slug: 'alimentari', parent_id: null },
  { id: 'cat-panificio', name: 'Panificio', slug: 'panificio', parent_id: 'cat-alimentari' },
  { id: 'cat-dolci', name: 'Dolci', slug: 'dolci', parent_id: 'cat-alimentari' },
  { id: 'cat-casa', name: 'Casa', slug: 'casa', parent_id: null },
  { id: 'cat-fiori', name: 'Fiori', slug: 'fiori', parent_id: null },
];

const focaccia = { attributes: {}, category_id: 'cat-panificio', price: 3.5 };

describe('la chat e il lotto: la categoria proposta', () => {
  it('«Pane» invece di «Panificio»: la focaccia resta in Panificio e il negoziante legge perché', () => {
    const esito = resolveAiPatch({
      patch: { category_slug: 'alimentari', subcategory_name: 'Pane' },
      current: focaccia,
      categories: categorie,
    });
    expect(esito.update).not.toHaveProperty('category_id');
    expect(esito.rifiutati.map((r) => r.campo)).toContain('category_id');
    expect(esito.rifiutati.find((r) => r.campo === 'category_id')?.motivo).toMatch(/Pane/);
  });

  it('solo la radice «Alimentari», senza sottocategoria: la focaccia non perde «Panificio»', () => {
    const esito = resolveAiPatch({
      patch: { category_slug: 'alimentari' },
      current: focaccia,
      categories: categorie,
    });
    expect(esito.update).not.toHaveProperty('category_id');
    expect(esito.changed).not.toContain('categoria');
  });

  it('la sottocategoria di adesso non si perde anche se il modello nomina la sola radice in un modo vuoto', () => {
    const esito = resolveAiPatch({
      patch: { category_slug: 'alimentari', subcategory_name: '   ' },
      current: focaccia,
      categories: categorie,
    });
    expect(esito.update).not.toHaveProperty('category_id');
    // Non e' un rifiuto per un errore: e' la nota che il prodotto resta dov'e' (e nient'altro).
    expect(esito.rifiutati).toEqual([
      { campo: 'category_id', motivo: expect.stringMatching(/^Categoria lasciata in «Panificio»/) },
    ]);
  });

  it('controprova: la sottocategoria scritta giusta (anche in minuscolo) si scrive', () => {
    const esito = resolveAiPatch({
      patch: { category_slug: 'alimentari', subcategory_name: 'dolci' },
      current: focaccia,
      categories: categorie,
    });
    expect(esito.update.category_id).toBe('cat-dolci');
    expect(esito.changed).toContain('categoria');
    expect(esito.rifiutati).toEqual([]);
  });

  it('«lasciala in Panificio»: la categoria di adesso, nominata giusta, si salva come prima (non «nessuna modifica valida»)', () => {
    const esito = resolveAiPatch({
      patch: { category_slug: 'alimentari', subcategory_name: 'Panificio' },
      current: focaccia,
      categories: categorie,
    });
    expect(esito.update.category_id).toBe('cat-panificio');
    expect(esito.changed).toContain('categoria');
  });

  it('controprova: una radice senza sottocategorie si scrive come prima', () => {
    const esito = resolveAiPatch({
      patch: { category_slug: 'fiori' },
      current: { attributes: {}, category_id: 'cat-casa', price: 10 },
      categories: categorie,
    });
    expect(esito.update.category_id).toBe('cat-fiori');
  });
});

describe('il modulo del prodotto: la stessa regola', () => {
  it('«Pane» che non esiste: il modulo non scrive la categoria e lo dice negli avvisi', () => {
    const piano = pianoPatchPerIlModulo(
      { category_slug: 'alimentari', subcategory_name: 'Pane' },
      { categorie, categoriaAttuale: 'cat-panificio', modo: 'edit', prezzoAttuale: 3.5 },
    );
    expect(piano.scritture.some((s) => s.campo === 'category_id')).toBe(false);
    expect(piano.avvisi.join(' ')).toMatch(/Pane/);
  });

  it('prodotto NUOVO dalla voce o dal codice a barre, «Pane» che non esiste: radice, caratteristiche e avviso (non si perde niente)', () => {
    const piano = pianoPatchPerIlModulo(
      {
        name: 'Pane casereccio',
        category_slug: 'alimentari',
        subcategory_name: 'Pane',
        attributes: { marca: 'Forno Rossi', peso: '500 g' },
      },
      { categorie, categoriaAttuale: '', modo: 'create', prezzoAttuale: null },
    );
    expect(piano.scritture.find((s) => s.campo === 'category_id')?.valore).toBe('cat-alimentari');
    const chiavi = piano.scritture.filter((s) => s.campo === 'attributo').map((s) => (s as { chiave: string }).chiave);
    expect(chiavi).toEqual(expect.arrayContaining(['marca', 'peso']));
    expect(piano.avvisi.join(' ')).toMatch(/Pane/);
  });

  it('nuovo prodotto senza categoria: la sola radice resta ammessa, il modulo chiede poi la sottocategoria', () => {
    expect(categoriaDellaProposta(categorie, 'alimentari', undefined, null)).toEqual({ id: 'cat-alimentari' });
  });
});
