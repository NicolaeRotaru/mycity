import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { NAME_RE as NOME_PER_LA_DERIVA } from '@/scripts/check-migration-drift.mjs';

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
// 11/12/2026 — Dopo 999zz si prosegue allo stesso modo: 999zza…999zzy, 999zzz, 999zzza… Una fila di «z»
// e poi una lettera. Restano liberi infiniti nomi, sempre in ordine; «999zab_» o «999aa_» no, perché
// finirebbero in mezzo a nomi già usati.
const NAME_RE = /^(\d{3}(?:z*[a-z])?)_[a-z0-9]+(?:_[a-z0-9]+)*\.sql$/;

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

  it('dopo 999zz i nomi 999zza, 999zzb… 999zzz, 999zzza… passano e restano in ordine (LC_ALL=C)', () => {
    // I nomi che vengono dopo 999zz, uno dopo l'altro: 25 lettere, poi una «z» in più, e via.
    const dopo: string[] = [];
    for (let zeta = 2; zeta <= 4; zeta++) {
      for (const l of 'abcdefghijklmnopqrstuvwxy') dopo.push(`999${'z'.repeat(zeta)}${l}`);
      dopo.push(`999${'z'.repeat(zeta + 1)}`);
    }
    const file = ['999zy', '999zz', ...dopo].map((p) => `${p}_una_migrazione_nuova.sql`);
    for (const f of file) expect(NAME_RE.test(f), f).toBe(true);
    // L'ordine vero: quello di `sort` con LC_ALL=C, come tests/sql/harness/apply.sh e la CI.
    const mescolati = [...file].reverse();
    const ordinati = spawnSync('sort', [], { input: mescolati.join('\n'), encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } })
      .stdout.trim().split('\n');
    expect(ordinati).toEqual(file);
    // In mezzo non entra niente: due lettere dopo la fila di z finirebbero fra nomi già dati.
    for (const f of ['999zzab_x.sql', '999zab_x.sql', '999aa_x.sql', '999zzA_x.sql', '9999_x.sql', '999zz1_x.sql']) {
      expect(NAME_RE.test(f), f).toBe(false);
    }
  });

  it('lo script della deriva vede ogni file che la convenzione accetta, anche dopo 999zz', () => {
    // Se lo script non riconosce un nome, quel file per lui non esiste: mai segnalato come «non applicato».
    const nomi = [...sqlFiles(), '999zza_dopo_la_zz.sql', '999zzz_tre_zeta.sql', '999zzzzb_ancora_avanti.sql'];
    const nonVisti = nomi.filter((f) => NAME_RE.test(f) && !NOME_PER_LA_DERIVA.test(f));
    expect(nonVisti, 'nomi accettati qui ma ignorati da scripts/check-migration-drift.mjs').toEqual([]);
  });

  it('nessun file migration vuoto', () => {
    const empty = sqlFiles().filter(
      (f) => fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8').trim().length === 0,
    );
    expect(empty, `file vuoti: ${empty.join(', ')}`).toEqual([]);
  });
});
