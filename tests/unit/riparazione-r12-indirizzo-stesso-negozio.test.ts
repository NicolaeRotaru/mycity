import { describe, it, expect } from 'vitest';
import { stessoIndirizzo } from '@/lib/agenzia/indirizzo-certo';

describe('R12 — lo stesso negozio scritto con una aggiunta dopo il civico è lo stesso indirizzo', () => {
  it('le forme già chiuse prima restano uguali a «Via Roma 10»', () => {
    for (const forma of [
      'Via Roma 10 interno 3', 'Via Roma 10 int. 3', 'Via Roma 10 int.3', 'Via Roma 10 interno 3B',
      'Via Roma 10 scala B', 'Via Roma 10 sc. A', 'Via Roma 10 1° piano', 'Via Roma 10 piano 2',
      'Via Roma 10 piano terra', 'Via Roma 10 (interno 3)', 'Via Roma 10 - Int. 3',
    ]) {
      expect(stessoIndirizzo('Via Roma 10', forma), forma).toBe(true);
    }
    expect(stessoIndirizzo('Via Roma 10/A', 'Via Roma 10/A interno 3')).toBe(true);
  });

  it('i casi aperti del collaudo tornano uguali a «Via Roma 10»', () => {
    for (const forma of [
      'Via Roma 10 p.t.',
      'Via Roma 10 c/o Studio Rossi',
      'Via Roma 10 2° p.',
      'Via Roma 10 p. 1',
      'Via Roma 10, Piacenza, interno 3',
      'Via Roma 10, 29121 Piacenza, 1° piano',
    ]) {
      expect(stessoIndirizzo('Via Roma 10', forma), forma).toBe(true);
      expect(stessoIndirizzo(forma, 'Via Roma 10'), forma).toBe(true);
    }
  });

  it('indirizzi davvero diversi restano diversi', () => {
    const coppie: [string, string][] = [
      ['Via Roma 10', 'Via Roma 10B'],
      ['Via Roma 10', 'Via Roma 10/A'],
      ['Via Roma 10', 'Via Roma 10/P'],
      ['Via Roma 10', 'Via Roma 10 c'],
      ['Via Roma 10', 'Via Roma 12 p.t.'],
      ['Via Roma 10', 'Via Roma 12 c/o Studio Rossi'],
      ['Via Roma 10', 'Via Roma 3, Piacenza, interno 10'],
      ['Via Roma 10', 'Via Roma 3 2° p.'],
      ['Via Roma 10', 'Via Verdi 10 p. 1'],
      ['Via Roma 10', 'Via Roma 12, 29121 Piacenza, 1° piano'],
      ['Via Roma 10/A', 'Via Roma 10/B p.t.'],
      ['Via Roma 10 p.t.', 'Via Roma 12 p.t.'],
      ['SS 16 km 5', 'SS 16 km 120'],
      ['SP 6 km 2', 'SP 6'],
      ['Via del Piano 5', 'Via del Piano 6'],
    ];
    for (const [a, b] of coppie) expect(stessoIndirizzo(a, b), `${a} / ${b}`).toBe(false);
  });

  // Giro di correzione: il «c/o» toglieva il pezzo fino alla virgola, e il numero dopo la virgola diventava il civico.
  it('il numero dopo «c/o Rossi,» non diventa il civico', () => {
    const coppie: [string, string][] = [
      ['Via Roma 5 c/o Rossi, 2', 'Via Roma 2'],
      ['Via Roma 5, c/o Rossi, 2', 'Via Roma 2'],
      ['Via Roma 5 c/o Studio Bianchi, 7', 'Via Roma 7'],
      ['Via Roma 5 c/o Rossi 2', 'Via Roma 2'],
      ['Via Roma 5 c/o Rossi, 2/B', 'Via Roma 2/B'],
      ['Via Roma 5 c/o Rossi, 2 B', 'Via Roma 2B'],
    ];
    for (const [a, b] of coppie) {
      expect(stessoIndirizzo(a, b), `${a} / ${b}`).toBe(false);
      expect(stessoIndirizzo(b, a), `${b} / ${a}`).toBe(false);
    }
    // Le forme col «c/o» già chiuse restano uguali.
    for (const forma of ['Via Roma 10 c/o Studio Rossi', 'Via Roma 10, c/o Bar Sport', 'Via Roma 10 c/o Studio Rossi, 29121 Piacenza']) {
      expect(stessoIndirizzo('Via Roma 10', forma), forma).toBe(true);
    }
  });
});
