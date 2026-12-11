import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Onda 3 R05-008 — I commenti del calcolo dei guadagni citavano una «migrazione 350» e una «funzione 350»
 * per `segna_bonifico_manuale`: la 350 non c'è, la funzione sta nella 916. Chi seguiva il commento per
 * capire i cancelli del bonifico del lunedì non trovava niente.
 */

const radice = process.cwd();
const sorgente = readFileSync(join(radice, 'lib/guadagni/negozio.ts'), 'utf8');
const migrazioni = readdirSync(join(radice, 'migrations')).filter((f) => f.endsWith('.sql'));
const numeroDi = (f: string) => /^(\d+(?:z*[a-z])?)_/.exec(f)?.[1] ?? '';

describe('Onda 3 R05-008 — lib/guadagni/negozio.ts cita solo migrazioni che esistono', () => {
  it('ogni «migrazione NNN» o «funzione NNN» citata ha il suo file in migrations/', () => {
    const citate = [...sorgente.matchAll(/\b(?:migrazione|funzione)\s+(\d{2,4}(?:z*[a-z])?)\b/g)].map((m) => m[1]);
    expect(citate.length).toBeGreaterThan(0);
    const numeri = new Set(migrazioni.map(numeroDi));
    const mancanti = citate.filter((n) => !numeri.has(n));
    expect(mancanti, `migrazioni citate che non esistono: ${mancanti.join(', ')}`).toEqual([]);
  });

  it('dove cita `segna_bonifico_manuale` indica la migrazione che la definisce davvero (l’ultima)', () => {
    const definite = migrazioni
      .filter((f) => /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.segna_bonifico_manuale\b/i.test(readFileSync(join(radice, 'migrations', f), 'utf8')))
      .map(numeroDi)
      .sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b));
    const ultima = definite.at(-1);
    expect(ultima, 'nessuna migrazione definisce segna_bonifico_manuale').toBeDefined();
    const righe = sorgente.split('\n').filter((r) => r.includes('segna_bonifico_manuale'));
    expect(righe.length).toBeGreaterThan(0);
    for (const r of righe) {
      const n = /\b(?:migrazione|funzione)\s+(\d{2,4}(?:z*[a-z])?)\b/.exec(r)?.[1];
      if (n) expect(n, `«${r.trim()}» cita la ${n}, ma la funzione sta nella ${ultima}`).toBe(ultima);
    }
  });
});
