/**
 * R02: le regole che confrontano gli attributi «come fa il database» (vuoto per il guardiano,
 * uguale per jsonb) hanno prove: ogni caso qui diventa rosso se si toglie la riga che lo tiene.
 */
import { describe, it, expect } from 'vitest';
import { attributiDiversi, dichiarazioniAlimentariVuote } from '@/lib/products/prontoPerLaVendita';

const alimento = (attributes: Record<string, unknown>) => ({ alimentare: true, categoriaTop: 'alimentari', attributes });

describe('vuoto come lo legge il guardiano', () => {
  it('un campo nullo o assente è vuoto (coalesce(..., \'\'))', () => {
    expect(dichiarazioniAlimentariVuote(alimento({ allergeni: null, ingredienti: 'farina' }))).toEqual(['Allergeni']);
    expect(dichiarazioniAlimentariVuote(alimento({ allergeni: undefined, ingredienti: 'farina' }))).toEqual(['Allergeni']);
  });
  it('un campo di soli spazi è vuoto (btrim)', () => {
    expect(dichiarazioniAlimentariVuote(alimento({ allergeni: '   ', ingredienti: 'farina' }))).toEqual(['Allergeni']);
  });
  it('un elenco o un oggetto non è vuoto per il database: il suo testo JSON non è \'\' (`->>` dà «[]»)', () => {
    expect(dichiarazioniAlimentariVuote(alimento({ allergeni: [], ingredienti: 'farina' }))).toEqual([]);
    expect(dichiarazioniAlimentariVuote(alimento({ allergeni: ['glutine'], ingredienti: 'farina' }))).toEqual([]);
  });
});

describe('attributi uguali per jsonb', () => {
  it('l\'ordine delle chiavi non conta', () => {
    expect(attributiDiversi({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false);
    expect(attributiDiversi({ x: { a: 1, b: 2 } }, { x: { b: 2, a: 1 } })).toBe(false);
  });
  it('una chiave senza valore (undefined) non esiste', () => {
    expect(attributiDiversi({ a: 1, b: undefined }, { a: 1 })).toBe(false);
  });
  it('un valore diverso, un elenco in altro ordine, null contro assente sono diversi', () => {
    expect(attributiDiversi({ a: 1 }, { a: 2 })).toBe(true);
    expect(attributiDiversi({ a: ['x', 'y'] }, { a: ['y', 'x'] })).toBe(true);
    expect(attributiDiversi({ a: null }, {})).toBe(true);
    expect(attributiDiversi(null, {})).toBe(true);
  });
});
