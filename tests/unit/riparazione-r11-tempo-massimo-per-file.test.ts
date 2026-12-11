import { describe, expect, it } from 'vitest';
import config from '../../vitest.config';

/**
 * Il tempo massimo di una prova non si alza per tutte quando bastano due: le prove lente (il rilascio, le chiavi della
 * cache) prendono un tempo per file (`LENTA`), il resto resta a 15 s e un caso bloccato si ferma presto.
 */
describe('il tempo massimo globale delle prove non è raddoppiato', () => {
  it('resta 15 secondi per le prove che non si danno un tempo loro', () => {
    const test = (config as { test?: { testTimeout?: number } }).test;
    expect(test?.testTimeout).toBe(15000);
  });
});
