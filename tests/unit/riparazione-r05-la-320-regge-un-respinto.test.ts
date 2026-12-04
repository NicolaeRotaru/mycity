/**
 * R05-002 — La migrazione 320 riempie `profiles.rejected_at` per i respinti. Lo script del rilascio
 * la applicava senza la chiave del guardiano dei profili (`mycity.allow_profile_write`): su un
 * database con anche un solo negozio respinto il guardiano rispondeva 42501 «campo riservato non
 * modificabile», la 320 tornava indietro e lo script si fermava lì, con tutte le migrazioni dopo.
 * Sulle tabelle vuote della CI non si vedeva. Qui il database ha le migrazioni fino alla 319 e un
 * negozio respinto, e la 320 passa dallo script vero. Contro un PostgreSQL usa e getta su questa
 * macchina, mai remoto.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { avviaPostgresConIndirizzo, BIN_POSTGRES, type PostgresConIndirizzo } from './riparazione-r01-pg';

const ROOT = process.cwd();
const MIG = join(ROOT, 'migrations');
const LA_320 = '320_il_rifiuto_ha_la_sua_ora.sql';
const RESPINTO = '22222222-2222-2222-2222-222222222222';

describe('R05-002 · la 320 passa dallo script anche con un negozio respinto', { timeout: 120_000 }, () => {
  let pg: PostgresConIndirizzo;
  let cartella: string;
  let approvatoIl: string;

  beforeAll(() => {
    pg = avviaPostgresConIndirizzo();
    cartella = mkdtempSync(join(tmpdir(), 'mig-r05-'));
    // Il database come la produzione prima della 320: impalcatura e migrazioni in ordine byte per byte.
    const prima = readdirSync(MIG).filter((f) => f.endsWith('.sql') && f < '320_').sort();
    execFileSync(
      join(BIN_POSTGRES!, 'psql'),
      ['-X', '-q', '-v', 'ON_ERROR_STOP=1', pg.url, '-f', join(ROOT, 'tests/sql/harness/00_shim_supabase.sql'),
        ...prima.flatMap((f) => ['-f', join(MIG, f)])],
      { stdio: 'pipe' },
    );
    // Il respinto scritto dalla rotta di moderazione prima della 320: l'ora del rifiuto in approved_at.
    pg.psql(`BEGIN;
      SET LOCAL mycity.allow_profile_write = '1';
      INSERT INTO auth.users (id, email, raw_user_meta_data)
        VALUES ('${RESPINTO}', 'respinto@test.it', '{"role":"seller"}');
      UPDATE public.profiles
         SET role = 'seller', approval_status = 'rejected', is_approved = false,
             approved_at = now() - interval '10 days', rejection_reason = 'documenti illeggibili'
       WHERE id = '${RESPINTO}';
      COMMIT;`);
    approvatoIl = pg.psql(`SELECT approved_at FROM public.profiles WHERE id = '${RESPINTO}'`);
    // Da applicare: la 320 vera e una migrazione che viene dopo.
    copyFileSync(join(MIG, LA_320), join(cartella, LA_320));
    writeFileSync(join(cartella, '321_dopo_la_320.sql'), 'CREATE TABLE public.r05_dopo_la_320 (id int);\n');
  });
  afterAll(() => {
    pg?.ferma();
    if (cartella) rmSync(cartella, { recursive: true, force: true });
  });

  it('la 320 si applica, copia l\'ora del rifiuto e la migrazione dopo non resta fuori', () => {
    expect(approvatoIl).not.toBe('');
    const r = spawnSync('bash', [join(ROOT, 'scripts/applica-migrazioni-mancanti.sh')], {
      env: { ...process.env, SUPABASE_DB_URL: pg.url, CARTELLA_MIGRAZIONI: cartella, MASSIMO_MIGRAZIONI: '' },
      encoding: 'utf8',
    });
    expect(r.stderr).not.toContain('campo riservato');
    expect(r.status).toBe(0);
    expect(pg.psql("SELECT string_agg(version, ',' ORDER BY version) FROM supabase_migrations.schema_migrations"))
      .toBe('320,321');
    expect(pg.psql(`SELECT rejected_at = approved_at FROM public.profiles WHERE id = '${RESPINTO}'`)).toBe('t');
    expect(pg.psql(`SELECT approved_at FROM public.profiles WHERE id = '${RESPINTO}'`)).toBe(approvatoIl);
    expect(pg.psql("SELECT to_regclass('public.r05_dopo_la_320') IS NOT NULL")).toBe('t');
  });

  it('la chiave vale solo dentro la transazione della migrazione', () => {
    // Una migrazione che chiude la sua transazione e poi tocca una colonna riservata resta fermata:
    // la chiave non sopravvive al COMMIT e non resta sulla connessione.
    writeFileSync(join(cartella, '322_dopo_il_commit.sql'),
      `COMMIT;\nUPDATE public.profiles SET rejection_reason = 'x' WHERE id = '${RESPINTO}';\n`);
    const r = spawnSync('bash', [join(ROOT, 'scripts/applica-migrazioni-mancanti.sh')], {
      env: { ...process.env, SUPABASE_DB_URL: pg.url, CARTELLA_MIGRAZIONI: cartella, MASSIMO_MIGRAZIONI: '' },
      encoding: 'utf8',
    });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('campo riservato');
    expect(pg.psql(`SELECT rejection_reason FROM public.profiles WHERE id = '${RESPINTO}'`)).toBe('documenti illeggibili');
  });
});
