// Le prove SQL lanciate da un amministratore che non si chiama postgres, su un Postgres
// che il ruolo postgres non ce l'ha (il caso del Mac): tests/sql/harness/apply.sh lo crea,
// perche' le prove girino come in CI. Ma un superutente nuovo, con accesso e senza
// password, valido su tutto il server, non si crea in silenzio: apply.sh lo deve dire su
// stderr, con il modo per toglierlo.
//
// La prova accende un Postgres usa e getta col superutente «amministratore» e nessun
// ruolo postgres, ricostruisce il database con apply.sh e guarda il ruolo e lo stderr.
// Senza i programmi di PostgreSQL non si salta: cade dicendolo. In CI initdb c'e' sempre
// (ci.yml si ferma se manca).
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BIN_POSTGRES } from './postgres-usa-e-getta';

const ROOT = join(__dirname, '..', '..');
const AMMINISTRATORE = 'amministratore';

describe('apply.sh dice quando crea il ruolo postgres', () => {
  const bin = BIN_POSTGRES ?? '';
  const daRoot = process.getuid?.() === 0;
  let cartella = '';
  let dati = '';

  // initdb rifiuta di girare come root: da root il server gira come `postgres`.
  const server = (programma: string, argomenti: string[]) =>
    execFileSync(daRoot ? 'runuser' : join(bin, programma),
      daRoot ? ['-u', 'postgres', '--', join(bin, programma), ...argomenti] : argomenti,
      { encoding: 'utf8', stdio: 'pipe' });

  const env = () => ({ ...process.env, PGHOST: cartella, PGUSER: AMMINISTRATORE, PGPORT: '5432', PGDATABASE: 'postgres' });
  const psql = (sql: string) =>
    execFileSync(join(bin, 'psql'), ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], { env: env(), encoding: 'utf8' }).trim();

  beforeAll(() => {
    if (!BIN_POSTGRES) throw new Error('PostgreSQL (initdb) non c\'e\' su questa macchina: questa prova lo vuole, come la CI');
    cartella = mkdtempSync(join(existsSync('/tmp') ? '/tmp' : tmpdir(), 'pg-r09-ruolo-'));
    chmodSync(cartella, 0o777);
    dati = join(cartella, 'dati');
    server('initdb', ['-D', dati, '-U', AMMINISTRATORE, '--auth=trust', '-E', 'UTF8', '--no-locale', '--no-sync']);
    server('pg_ctl', ['-D', dati, '-l', join(cartella, 'registro.log'), '-w', '-o', `-k ${cartella} -c listen_addresses='' -F`, 'start']);
  }, 60_000);

  afterAll(() => {
    try {
      if (dati) server('pg_ctl', ['-D', dati, '-m', 'immediate', '-w', 'stop']);
    } finally {
      if (cartella) rmSync(cartella, { recursive: true, force: true });
    }
  });

  it('crea postgres superutente con accesso e lo scrive su stderr, con il modo per toglierlo', () => {
    expect(psql("select count(*) from pg_roles where rolname = 'postgres'")).toBe('0');

    const r = spawnSync('bash', [join(ROOT, 'tests/sql/harness/apply.sh'), 'r09_ruolo_creato'], { env: env(), encoding: 'utf8' });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);

    // Con accesso, non NOLOGIN: la prova del lucchetto si ricollega come current_user (postgres).
    expect(psql("select rolsuper::text || ' ' || rolcanlogin::text from pg_roles where rolname = 'postgres'")).toBe('true true');
    // Le sessioni del database ricostruito entrano come postgres.
    expect(execFileSync(join(bin, 'psql'), ['-X', '-At', '-d', 'r09_ruolo_creato', '-c', 'select current_user'],
      { env: env(), encoding: 'utf8' }).trim()).toBe('postgres');

    // Il punto della prova: non in silenzio.
    expect(r.stderr).toMatch(/WARNING:\s+ho creato il ruolo postgres su tutto questo server/);
    expect(r.stderr).toMatch(/superutente, con accesso e senza password/);
    expect(r.stderr).toMatch(/DROP ROLE postgres/);
  }, 240_000);

  it('una seconda ricostruzione, col ruolo ormai presente, non lo dice di nuovo', () => {
    const r = spawnSync('bash', [join(ROOT, 'tests/sql/harness/apply.sh'), 'r09_ruolo_creato'], { env: env(), encoding: 'utf8' });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    expect(r.stderr).not.toMatch(/ho creato il ruolo postgres/);
  }, 240_000);
});
