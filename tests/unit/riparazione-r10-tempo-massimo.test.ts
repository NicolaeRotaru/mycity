import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../../vitest.config';

/**
 * R10-010 — Due prove cadevano per tempo scaduto quando il computer era carico, e da sole
 * passavano. Quella delle chiavi della cache legge tutto il progetto: da sola 3-5 s, sotto il
 * carico di due lotti insieme 16,1 s, contro i 15 s di vitest.config.ts. Il tempo di ogni caso
 * deve avere margine sopra quella misura: almeno 30 s (il tetto che tiene anche R30-021).
 */
describe('il tempo massimo di una prova regge un computer carico', () => {
  it('il tempo di ogni prova unitaria e\' di almeno 30 secondi', () => {
    const test = (config as { test?: { testTimeout?: number } }).test;
    expect(test?.testTimeout ?? 5000, 'sotto carico la prova delle chiavi della cache ha impiegato 16,1 s').toBeGreaterThanOrEqual(30_000);
  });

  it('la prova del rilascio non ha un tempo suo sotto i 90 secondi', () => {
    const file = readFileSync(
      join(process.cwd(), 'tests/unit/il-rilascio-non-riallinea-da-solo-un-database-rimasto-indietro.test.ts'),
      'utf8',
    );
    const m = /const LENTA = \{ timeout: ([\d_]+) \}/.exec(file);
    expect(m, 'la costante LENTA non si trova più').not.toBeNull();
    expect(Number((m as RegExpExecArray)[1].replace(/_/g, '')), 'sotto carico servono 33 s').toBeGreaterThanOrEqual(90000);
  });
});
