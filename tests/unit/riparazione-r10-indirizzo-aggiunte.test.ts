import { describe, it, expect } from 'vitest';
import { stessoIndirizzo } from '@/lib/agenzia/indirizzo-certo';

describe('R10 — le aggiunte dopo il civico non cambiano l\'indirizzo', () => {
  it('interno, piano, scala e km dopo il civico sono lo stesso indirizzo', () => {
    expect(stessoIndirizzo('Via Roma 10', 'Via Roma 10 interno 3')).toBe(true);
    expect(stessoIndirizzo('Via Roma 10', 'Via Roma 10, int. 3')).toBe(true);
    expect(stessoIndirizzo('Via Roma 10', 'Via Roma 10, 1° piano')).toBe(true);
    expect(stessoIndirizzo('Via Roma 10', 'Via Roma 10 piano 2, 29121 Piacenza PC')).toBe(true);
    expect(stessoIndirizzo('Via Roma 10', 'Via Roma 10 scala B interno 3')).toBe(true);
    expect(stessoIndirizzo('Via Roma 10/B', 'Via Roma 10b int 4')).toBe(true);
  });
  it('indirizzi davvero diversi restano diversi', () => {
    expect(stessoIndirizzo('Via Roma 10', 'Via Roma 3 interno 10')).toBe(false);
    expect(stessoIndirizzo('Via Roma 10', 'Via Roma 12 interno 3')).toBe(false);
    expect(stessoIndirizzo('Via Roma 10', 'Via Verdi 10 interno 3')).toBe(false);
    expect(stessoIndirizzo('Via del Piano 5', 'Via del Piano 6')).toBe(false);
  });
  it('il civico con la lettera e i separatori «/», «-», «(» non fermano l\'aggiunta', () => {
    expect(stessoIndirizzo('Via Roma 10/A', 'Via Roma 10/A interno 3')).toBe(true);
    expect(stessoIndirizzo('Via Roma 10 A', 'Via Roma 10 A interno 3')).toBe(true);
    expect(stessoIndirizzo('Via Roma 10/A', 'Via Roma 10 A interno 3')).toBe(true);
    expect(stessoIndirizzo('Via Roma 10', 'Via Roma 10 - int. 3')).toBe(true);
    expect(stessoIndirizzo('Via Roma 10', 'Via Roma 10 (interno 3)')).toBe(true);
    expect(stessoIndirizzo('Via Roma 10', 'Via Roma 10 interno 3/B')).toBe(true);
  });
  it('su una strada numerata il km è il civico: km diversi sono posti diversi', () => {
    expect(stessoIndirizzo('SS 16 km 5', 'SS 16 km 120')).toBe(false);
    expect(stessoIndirizzo('Strada Statale 45 km 9', 'Strada Statale 45 km 15')).toBe(false);
    expect(stessoIndirizzo('SP 6 km 2', 'SP 6')).toBe(false);
    expect(stessoIndirizzo('SS 16 km 5', 'SS 16 km 5')).toBe(true);
  });
  it('con i separatori nuovi gli indirizzi diversi restano diversi', () => {
    expect(stessoIndirizzo('Via Roma 10', 'Via Roma 3 - interno 10')).toBe(false);
    expect(stessoIndirizzo('Via Roma 10', 'Via Roma 12 (interno 3)')).toBe(false);
    expect(stessoIndirizzo('Via Roma 10/A', 'Via Roma 10/B interno 3')).toBe(false);
  });
});
