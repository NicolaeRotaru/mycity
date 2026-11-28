import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * 28/11/2026 (onda3, cucitura B) — COLL-R07-008: LE PROVE NEL BROWSER SEGUONO L'ISCRIZIONE VERA.
 *
 * R07-008 ha tolto la mattonella «Rider» dall'iscrizione (decisione 1 del 26/10: i fattorini li
 * cerchiamo di persona). Due prove Playwright (02-signup-flow e 05-auth-flow) pretendevano ancora la
 * mattonella visibile nel contenuto principale di /sign-up: sarebbero diventate rosse alla prima
 * esecuzione con le chiavi, e un «rimettiamola» per farle tornare verdi avrebbe riaperto il
 * reclutamento dal modulo. Qui: nessuna delle due pretende più «Rider» visibile, tutte e due
 * pretendono che non ci sia.
 */

const SPEC = ['tests/e2e/02-signup-flow.spec.ts', 'tests/e2e/05-auth-flow.spec.ts'];

describe('onda3 cucitura COLL-R07-008 · le prove nel browser non pretendono la mattonella «Rider»', () => {
  for (const file of SPEC) {
    it(`${file}: «Rider» non deve essere visibile nell'iscrizione, deve mancare`, () => {
      const s = readFileSync(file, 'utf8');
      expect(s).not.toMatch(/getByText\('Rider'[^)]*\)(?:\.first\(\))?\)\.toBeVisible\(\)/);
      expect(s).toMatch(/principale\.getByText\('Rider', \{ exact: false \}\)\)\.toHaveCount\(0\)/);
      expect(s, 'il commento parla ancora di tre scelte del ruolo').not.toMatch(/tre scelte del ruolo|3 role cards/);
      // Le altre due mattonelle restano pretese.
      expect(s).toMatch(/principale\.getByText\('Acquirente'[^\n]*toBeVisible\(\)/);
      expect(s).toMatch(/principale\.getByText\('Venditore'[^\n]*toBeVisible\(\)/);
    });
  }
});
