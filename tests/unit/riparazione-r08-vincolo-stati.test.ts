import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * R08-010 — la prova «ogni stato di consegna non finale ha un allarme» leggeva il vincolo del database
 * solo nella forma `IN (...)`. Qui si lancia quella prova su una cartella di migrazioni finta (in
 * `MIGRAZIONI_DI_PROVA`, fuori dal deposito) e si guarda come finisce:
 *  - vincolo in forma pg_dump (`= ANY (ARRAY[...])`) con uno stato senza allarme → la prova DEVE fallire;
 *  - vincolo in forma pg_dump con gli stati veri → DEVE passare (la forma si legge davvero);
 *  - nessun vincolo → DEVE fallire, non passare a vuoto.
 */
const PROVA = 'tests/unit/ondata2-accettato-mai-pronto-passa-a-nicola.test.ts';

const statiVeri = (() => {
  const sql = readFileSync('migrations/011_orders_delivery.sql', 'utf8').replace(/--[^\n]*/g, '');
  const blocco = sql.slice(sql.indexOf('ADD CONSTRAINT orders_delivery_status_check'));
  return [...blocco.slice(0, blocco.indexOf(');')).matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
})();

function lanciaSu(sql: string | null) {
  const cartella = mkdtempSync(join(tmpdir(), 'migrazioni-finte-'));
  try {
    mkdirSync(cartella, { recursive: true });
    writeFileSync(join(cartella, '001_altro.sql'), 'CREATE TABLE public.altro (id int);\n');
    if (sql !== null) writeFileSync(join(cartella, '002_ordini.sql'), sql);
    const r = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', '--reporter=dot', PROVA], {
      cwd: process.cwd(),
      env: { ...process.env, MIGRAZIONI_DI_PROVA: cartella },
      encoding: 'utf8',
      timeout: 120_000,
    });
    return { uscita: r.status, testo: `${r.stdout}\n${r.stderr}` };
  } finally {
    rmSync(cartella, { recursive: true, force: true });
  }
}

const inForma = (stati: string[]) =>
  `ALTER TABLE ONLY public.orders\n    ADD CONSTRAINT orders_delivery_status_check CHECK ((delivery_status = ANY (ARRAY[${stati
    .map((s) => `'${s}'::text`)
    .join(', ')}])));\n`;

describe('R08-010 — il lettore del vincolo degli stati', () => {
  it('forma pg_dump con uno stato senza allarme: la prova «ogni stato ha un allarme» cade', () => {
    const r = lanciaSu(inForma([...statiVeri, 'STATO_SENZA_ALLARME']));
    expect(r.uscita, r.testo.slice(-1500)).not.toBe(0);
    expect(r.testo).toContain('STATO_SENZA_ALLARME');
  }, 150_000);

  it('forma pg_dump con gli stati veri: si legge e la prova passa', () => {
    const r = lanciaSu(inForma(statiVeri));
    expect(r.uscita, r.testo.slice(-1500)).toBe(0);
  }, 150_000);

  it('nessun vincolo nelle migrazioni: la prova fallisce, non passa a vuoto', () => {
    const r = lanciaSu(null);
    expect(r.uscita).not.toBe(0);
    expect(r.testo).toMatch(/Nessun vincolo orders_delivery_status_check/);
  }, 150_000);
});
