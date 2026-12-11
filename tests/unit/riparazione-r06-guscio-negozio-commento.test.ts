import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Il commento del guscio del negozio (app/store/[id]/layout.tsx) diceva che lo scheletro del negozio
 * (app/store/loading.tsx) era tolto: c'è, ed è proprio una delle attese che fanno partire la risposta con 200 prima
 * che il guscio decida la 404.
 * Casi: la frase «è tolto» non c'è più; il commento nomina le due attese che ci sono; i due file ci sono davvero.
 */

const RADICE = process.cwd();
const GUSCIO = readFileSync(join(RADICE, 'app', 'store', '[id]', 'layout.tsx'), 'utf8');

describe('il commento del guscio del negozio dice com\'è oggi', () => {
  it('non dice più che lo scheletro del negozio è tolto', () => {
    expect(GUSCIO).not.toContain('app/store/loading.tsx è tolto');
  });

  it('nomina le due attese sopra il guscio, che ci sono davvero', () => {
    expect(GUSCIO).toContain('ci sono tutte e due, app/store/loading.tsx (lo scheletro del negozio) e app/loading.tsx');
    expect(existsSync(join(RADICE, 'app', 'store', 'loading.tsx'))).toBe(true);
    expect(existsSync(join(RADICE, 'app', 'loading.tsx'))).toBe(true);
  });
});
