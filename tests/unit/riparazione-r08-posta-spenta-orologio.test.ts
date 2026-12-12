/**
 * R08-008 — La prova dell'ordine con la posta spenta non aspetta più un tempo a orologio vero
 * (era un `setTimeout` da 60 ms: sotto carico la posta non aveva finito e la prova cadeva a caso).
 * Questa guardia legge il sorgente di quella prova e dà rosso se un'attesa a tempo vero torna.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const sorgente = readFileSync(
  join(process.cwd(), 'tests', 'unit', 'riparazione-r27-ordine-con-la-posta-spenta.test.ts'),
  'utf8',
);
// Via i commenti: una frase che nomina setTimeout non è un'attesa.
const codice = sorgente.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('R08-008 · la prova della posta spenta aspetta il fatto, non il tempo', () => {
  it('nessun setTimeout né sleep a tempo vero', () => {
    expect(codice, 'attesa a orologio vero').not.toMatch(/setTimeout\s*\(/);
    expect(codice, 'attesa a orologio vero').not.toMatch(/\bsleep\s*\(/i);
    expect(codice, 'attesa a orologio vero').not.toMatch(/new Promise\s*\(\s*\(?\s*\w+\s*\)?\s*=>\s*setTimeout/);
  });

  it('il lavoro dopo la risposta si aspetta davvero', () => {
    expect(codice).toMatch(/dopoLaRisposta/);
    expect(codice).toMatch(/await\s+dopoLaRisposta\.shift\(\)/);
  });

  it('le aspettative della prova restano tutte', () => {
    for (const pezzo of [
      "toHaveLength(0)",
      "toBe(NEGOZI.length)",
      "toContain('RESEND_API_KEY')",
      "toContain('in coda')",
      "toContain('RESEND_FROM')",
    ]) expect(codice).toContain(pezzo);
  });
});
