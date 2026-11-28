import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Guardia di integrita' sui file migration (puro, niente DB).
 *
 * Storia: e' gia' successo di avere due file con lo stesso prefisso numerico
 * (doppio "052") -> ordine di applicazione ambiguo. E nomi fuori convenzione
 * sfuggono al tracking. Questo test, che gira sempre in CI, blocca quei casi.
 *
 * NB: questo NON verifica che le migration siano APPLICATE al DB (drift
 * file<->DB): quello e' coperto dai test d'integrazione (effetti delle
 * migration di sicurezza) e dallo script scripts/check-migration-drift.mjs.
 */
const MIGRATIONS_DIR = path.resolve(process.cwd(), 'migrations');
// NNN, con suffisso-lettera opzionale per gli "slot" intermedi (es. 052b_).
// 28/11/2026 — Dopo 999z le lettere erano finite: si prosegue con 999za, 999zb… Nell'ordine dei byte
// (LC_ALL=C, quello di tests/sql/harness/apply.sh e di scripts/applica-migrazioni-mancanti.sh) «999z_»
// viene prima di «999za_», perché «_» viene prima delle lettere: l'ordine di applicazione resta quello
// dei nomi. Un numero a quattro cifre («1000_») invece finirebbe prima di «999_», per questo non si usa.
const NAME_RE = /^(\d{3}(?:z?[a-z])?)_[a-z0-9]+(?:_[a-z0-9]+)*\.sql$/;

function sqlFiles(): string[] {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
}

describe('integrita file migration', () => {
  it('la cartella migrations esiste e contiene file .sql', () => {
    expect(fs.existsSync(MIGRATIONS_DIR)).toBe(true);
    expect(sqlFiles().length).toBeGreaterThan(0);
  });

  it('ogni file rispetta la convenzione NNN_snake_case.sql', () => {
    const bad = sqlFiles().filter((f) => !NAME_RE.test(f));
    expect(bad, `file fuori convenzione: ${bad.join(', ')}`).toEqual([]);
  });

  it('nessun prefisso numerico duplicato (ordine di applicazione univoco)', () => {
    const byPrefix = new Map<string, string[]>();
    for (const f of sqlFiles()) {
      const m = f.match(NAME_RE);
      if (!m) continue;
      const arr = byPrefix.get(m[1]) ?? [];
      arr.push(f);
      byPrefix.set(m[1], arr);
    }
    const dups = [...byPrefix.entries()].filter(([, files]) => files.length > 1);
    expect(
      dups.map(([p, files]) => `${p}: ${files.join(' + ')}`),
      'prefissi duplicati',
    ).toEqual([]);
  });

  it('dopo 999z i nomi 999za, 999zb… passano e restano in ordine; quattro cifre no', () => {
    expect(NAME_RE.test('999za_dopo_la_z.sql')).toBe(true);
    expect(NAME_RE.test('1000_quattro_cifre.sql')).toBe(false);
    expect(NAME_RE.test('999aa_due_lettere_senza_z.sql')).toBe(false);
    const ordinati = ['999za_b.sql', '999_a.sql', '999z_a.sql', '999zb_c.sql', '999y_a.sql'].sort();
    expect(ordinati).toEqual(['999_a.sql', '999y_a.sql', '999z_a.sql', '999za_b.sql', '999zb_c.sql']);
  });

  it('nessun file migration vuoto', () => {
    const empty = sqlFiles().filter(
      (f) => fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8').trim().length === 0,
    );
    expect(empty, `file vuoti: ${empty.join(', ')}`).toEqual([]);
  });
});
