import { describe, it, expect } from 'vitest';
import { cosaMancaDopoLaModifica, type ProdottoAttuale } from '@/lib/products/prontoPerLaVendita';
import type { CategoryRow } from '@/lib/products/aiPatch';

/**
 * 3/12/2026 — Una radice alimentare che non si chiama «alimentari».
 *
 * La migrazione 363 lascia segnare una categoria qualunque come alimentare
 * (`richiede_dichiarazioni_alimentari`). Per il guardiano del database (195 con
 * la 363) un prodotto in vendita li' dentro e' un alimento: senza Allergeni o
 * senza Ingredienti rifiuta con 23514.
 *
 * Il sito guardava solo i campi della radice: «Gastronomia» non ne ha di suoi,
 * cosi' un barattolo spostato da «Casa» a «Gastronomia / Sughi» passava il
 * controllo e il database poi lo rifiutava.
 */
const CATEGORIE = [
  { id: 'alim', name: 'Alimentari', slug: 'alimentari', parent_id: null },
  { id: 'casa', name: 'Casa', slug: 'casa', parent_id: null },
  { id: 'gastro', name: 'Gastronomia', slug: 'gastronomia', parent_id: null, richiede_dichiarazioni_alimentari: true },
  { id: 'sughi', name: 'Sughi', slug: 'sughi', parent_id: 'gastro' },
] as unknown as CategoryRow[];

const prodotto = (o: Partial<ProdottoAttuale>): ProdottoAttuale => ({
  status: 'available',
  name: 'Sugo al pomodoro',
  description: 'Sugo di pomodoro fatto in casa, vasetto da 300 g',
  price: 4.5,
  category_id: 'casa',
  images: ['https://x/1.jpg'],
  attributes: {},
  ...o,
});

describe('un prodotto spostato in una radice alimentare con un nome suo', () => {
  it('gia in vendita in «Casa», spostato in «Gastronomia / Sughi» senza niente: chiede Allergeni e Ingredienti', () => {
    const mancanti = cosaMancaDopoLaModifica({
      prima: prodotto({}),
      update: { category_id: 'sughi' },
      categories: CATEGORIE,
    });
    expect(mancanti).toContain('Allergeni');
    expect(mancanti).toContain('Ingredienti');
  });

  it('con gli allergeni ma senza ingredienti: chiede gli Ingredienti', () => {
    const mancanti = cosaMancaDopoLaModifica({
      prima: prodotto({}),
      update: { category_id: 'sughi', attributes: { allergeni: 'Sedano' } },
      categories: CATEGORIE,
    });
    expect(mancanti).toEqual(['Ingredienti']);
  });

  it('da bozza in vendita direttamente in «Sughi»: chiede Allergeni e Ingredienti', () => {
    const mancanti = cosaMancaDopoLaModifica({
      prima: prodotto({ status: 'draft', category_id: 'sughi' }),
      update: { status: 'available' },
      categories: CATEGORIE,
    });
    expect(mancanti).toEqual(expect.arrayContaining(['Allergeni', 'Ingredienti']));
  });

  it('controprova: con allergeni e ingredienti lo spostamento passa', () => {
    expect(cosaMancaDopoLaModifica({
      prima: prodotto({}),
      update: { category_id: 'sughi', attributes: { allergeni: 'Nessuno dei 14 allergeni', ingredienti: 'Pomodoro, olio, sale' } },
      categories: CATEGORIE,
    })).toEqual([]);
  });

  it('controprova: un sugo vecchio gia in «Sughi» senza allergeni, cambio solo del prezzo, passa (come il database)', () => {
    expect(cosaMancaDopoLaModifica({
      prima: prodotto({ category_id: 'sughi' }),
      update: { price: 5 },
      categories: CATEGORIE,
    })).toEqual([]);
  });
});
