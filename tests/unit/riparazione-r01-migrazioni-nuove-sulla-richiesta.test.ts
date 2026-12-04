/**
 * R01-001 — «Il rilascio non applica le migrazioni: il codice nuovo arriva su un database vecchio».
 *
 * Oggi la produzione la pubblica Vercel da solo a ogni unione su main ("main": true in vercel.json),
 * e su quella strada nessuno applica le migrazioni: vanno applicate a mano PRIMA di unire. Lo diceva
 * solo il riepilogo di «Rilascio dopo CI verde», che parte DOPO l'unione. Spegnere quella strada e'
 * una scelta di Nicola; qui si prova la parte che non chiede segreti ne' il database: la CI dice,
 * sulla richiesta stessa, che porta migrazioni nuove e che il rilascio non le applica.
 *
 * Il giro che dice deve essere eseguibile (collaudo del 4/12): «Migrazioni a mano (produzione)» gira
 * solo da main e applica solo i file gia' su main, quindi sulla richiesta dice «prima le sole
 * migrazioni, poi applicale da main con le caselle quante e ultima, poi il codice»; su main dice che
 * sono appena arrivate e vanno applicate ora. Conta le migrazioni come lo script che le applica:
 * una rinomina e' una migrazione nuova, una sottocartella di migrations/ non conta.
 *
 * Le prove leggono ci.yml con un lettore YAML ed ESEGUONO lo script del passo in un deposito git
 * finto, con il riepilogo di GitHub su un file vero. Nessuna chiamata verso fuori.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { condizioneVera, interpola } from './_condizioni-github';

const yaml = createRequire(import.meta.url)('js-yaml') as { load: (t: string) => unknown };

type Passo = { name?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> };
type Lavoro = { if?: unknown; needs?: string | string[]; steps?: Passo[] };

const NOME = 'Le migrazioni nuove di questa unione, e chi le applica';

function lavoriDellaCi(): Record<string, Lavoro> {
  return (yaml.load(readFileSync('.github/workflows/ci.yml', 'utf8')) as { jobs: Record<string, Lavoro> }).jobs;
}

/** Le caselle vere di «Migrazioni a mano (produzione)»: il testo della CI deve nominarle cosi'. */
function caselleDelFlussoAMano(): string[] {
  const flusso = yaml.load(readFileSync('.github/workflows/migrazioni-a-mano.yml', 'utf8')) as {
    name?: string;
    on?: { workflow_dispatch?: { inputs?: Record<string, unknown> } };
  };
  expect(flusso.name).toBe('Migrazioni a mano (produzione)');
  return Object.keys(flusso.on?.workflow_dispatch?.inputs ?? {});
}

function ilPasso(): { id?: string; lavoro?: Lavoro; passo?: Passo } {
  for (const [id, lavoro] of Object.entries(lavoriDellaCi())) {
    const passo = (lavoro.steps ?? []).find((s) => s.name === NOME);
    if (passo) return { id, lavoro, passo };
  }
  return {};
}

const cartelle: string[] = [];
afterAll(() => {
  for (const c of cartelle) rmSync(c, { recursive: true, force: true });
});

const AMBIENTE_GIT = {
  PATH: process.env.PATH ?? '',
  HOME: tmpdir(),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'prova',
  GIT_AUTHOR_EMAIL: 'prova@example.invalid',
  GIT_COMMITTER_NAME: 'prova',
  GIT_COMMITTER_EMAIL: 'prova@example.invalid',
};

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], {
    cwd,
    encoding: 'utf8',
    env: AMBIENTE_GIT as unknown as NodeJS.ProcessEnv,
  });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

function scrivi(cartella: string, file: string, testo: string) {
  mkdirSync(join(cartella, file, '..'), { recursive: true });
  writeFileSync(join(cartella, file), testo);
}

/** Un deposito con main a un commit, e le migrazioni che c'erano gia'. */
function deposito(vercelMain: boolean): { cartella: string; prima: string } {
  const cartella = mkdtempSync(join(tmpdir(), 'r01-migrazioni-'));
  cartelle.push(cartella);
  git(cartella, 'init', '-q');
  scrivi(cartella, 'vercel.json', JSON.stringify({ git: { deploymentEnabled: { main: vercelMain } } }, null, 2));
  scrivi(cartella, 'migrations/001_profili.sql', 'create table profili (id int);\n');
  scrivi(cartella, 'app/pagina.ts', 'export const a = 1;\n');
  git(cartella, 'add', '-A');
  git(cartella, 'commit', '-q', '-m', 'base');
  return { cartella, prima: git(cartella, 'rev-parse', 'HEAD') };
}

type Esito = { uscita: number; riepilogo: string; log: string };

function eseguiIlPasso(cartella: string, github: Record<string, unknown>, vars: Record<string, string> = {}): Esito {
  const { passo } = ilPasso();
  expect(passo, `in ci.yml non c'e' il passo «${NOME}»`).toBeDefined();
  expect(passo?.run, 'il passo non ha uno script').toBeTypeOf('string');
  const sommario = join(cartella, '..', `${cartella.split('/').pop()}-riepilogo.md`);
  writeFileSync(sommario, '');
  cartelle.push(sommario);
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(passo?.env ?? {})) env[k] = interpola(v, { github, vars, secrets: {} });
  const r = spawnSync('bash', ['-e', '-c', passo?.run ?? 'exit 99'], {
    cwd: cartella,
    encoding: 'utf8',
    env: { ...AMBIENTE_GIT, ...env, GITHUB_OUTPUT: '/dev/null', GITHUB_STEP_SUMMARY: sommario } as unknown as NodeJS.ProcessEnv,
  });
  return { uscita: r.status ?? -1, riepilogo: readFileSync(sommario, 'utf8'), log: `${r.stdout}\n${r.stderr}` };
}

describe('R01-001 · la CI dice sulla richiesta che porta migrazioni nuove e che il rilascio non le applica', () => {
  it('un invio su main con una migrazione nuova: dice che e\' appena arrivata e va applicata ora, con le caselle vere', () => {
    const { cartella, prima } = deposito(true);
    scrivi(cartella, 'migrations/002_ordini.sql', 'alter table profili add column x int;\n');
    scrivi(cartella, 'app/pagina.ts', 'export const a = 2;\n');
    git(cartella, 'add', '-A');
    git(cartella, 'commit', '-q', '-m', 'usa la colonna nuova');

    const esito = eseguiIlPasso(cartella, { event_name: 'push', ref: 'refs/heads/main', event: { before: prima } });
    expect(esito.uscita, esito.log).toBe(0);
    expect(esito.log).toMatch(/::warning title=Migrazioni nuove: il rilascio non le applica::Su main sono appena arrivate 1 migrazioni nuove \(002_ordini\.sql\)/);
    expect(esito.log).toMatch(/applicale ora/);
    expect(esito.riepilogo).toContain('`migrations/002_ordini.sql`');
    expect(esito.riepilogo).not.toContain('001_profili.sql');
    expect(esito.riepilogo).toMatch(/il rilascio non le applica/);
    expect(esito.riepilogo).toMatch(/appena arrivate/);
    expect(esito.riepilogo).toMatch(/Cosa fare ora/);
    expect(esito.riepilogo).toContain('Migrazioni a mano (produzione)');
    // Dopo l'unione «prima di unire» e' un consiglio che non si puo' piu' seguire.
    expect(esito.log + esito.riepilogo).not.toMatch(/prima di unire/i);
    // Le caselle col loro nome vero, e i valori se in produzione mancano solo queste.
    const caselle = caselleDelFlussoAMano();
    for (const c of ['conferma', 'quante', 'ultima']) {
      expect(caselle).toContain(c);
      expect(esito.riepilogo).toContain(`\`${c}\``);
    }
    expect(esito.riepilogo).toContain('`quante` = 1');
    expect(esito.riepilogo).toContain('`ultima` = 002');
    expect(esito.riepilogo).toContain('`APPLICA`');
  });

  it('una richiesta: il giro che si puo\' fare davvero (prima le sole migrazioni, poi applicarle da main, poi il codice)', () => {
    const { cartella } = deposito(true);
    git(cartella, 'checkout', '-q', '-b', 'lavoro');
    scrivi(cartella, 'migrations/007_buoni.sql', 'create table buoni (id int);\n');
    scrivi(cartella, 'migrations/008_buoni_scadenza.sql', 'alter table buoni add column scade date;\n');
    git(cartella, 'add', '-A');
    git(cartella, 'commit', '-q', '-m', 'buoni');
    git(cartella, 'checkout', '-q', 'main');
    git(cartella, 'merge', '-q', '--no-ff', '-m', 'commit di prova della richiesta', 'lavoro');

    const esito = eseguiIlPasso(cartella, { event_name: 'pull_request', ref: 'refs/pull/8/merge', event: {} });
    expect(esito.uscita, esito.log).toBe(0);
    expect(esito.log).toMatch(/::warning title=Migrazioni nuove: il rilascio non le applica::Questa richiesta porta 2 migrazioni nuove/);
    // Non dice di applicarle PRIMA di unire: il flusso a mano gira solo da main e vede solo main.
    expect(esito.log + esito.riepilogo).not.toMatch(/PRIMA di unire/);
    expect(esito.log).not.toMatch(/appena arrivate/);
    const r = esito.riepilogo;
    const soleMigrazioni = r.indexOf('le sole migrazioni');
    const applica = r.indexOf('Migrazioni a mano (produzione)» → Run workflow');
    const codice = r.indexOf('Solo dopo unisci il codice');
    expect(soleMigrazioni, r).toBeGreaterThan(-1);
    expect(applica, r).toBeGreaterThan(soleMigrazioni);
    expect(codice, r).toBeGreaterThan(applica);
    expect(r).toMatch(/dal ramo `main`/);
    expect(r).toContain('`quante` = 2');
    expect(r).toContain('`ultima` = 008');
    expect(esito.log).toMatch(/caselle «quante» e «ultima»/);
  });

  it('una migrazione di main rinominata (e ritoccata) e\' nuova: lo script che le applica la riconosce dal numero', () => {
    const { cartella, prima } = deposito(true);
    git(cartella, 'mv', 'migrations/001_profili.sql', 'migrations/005_profili.sql');
    scrivi(cartella, 'migrations/005_profili.sql', 'create table profili (id int);\n-- ritoccata\n');
    git(cartella, 'add', '-A');
    git(cartella, 'commit', '-q', '-m', 'rinomina');
    // Per git, da solo, questa e' una rinomina: senza --no-renames non sarebbe «aggiunta».
    expect(git(cartella, '-c', 'diff.renames=true', 'diff', '--name-status', prima, 'HEAD')).toMatch(/^R\d+/);

    const esito = eseguiIlPasso(cartella, { event_name: 'push', ref: 'refs/heads/main', event: { before: prima } });
    expect(esito.uscita, esito.log).toBe(0);
    expect(esito.log).toMatch(/::warning title=Migrazioni nuove: il rilascio non le applica::Su main sono appena arrivate 1 migrazioni nuove \(005_profili\.sql\)/);
    expect(esito.riepilogo).toContain('`migrations/005_profili.sql`');
  });

  it('le sottocartelle di migrations/ non contano, come per lo script che le applica (migrations/*.sql)', () => {
    const { cartella, prima } = deposito(true);
    scrivi(cartella, 'migrations/archivio/010_vecchia.sql', 'select 1;\n');
    scrivi(cartella, 'migrations/prove/011_dati.sql', 'select 2;\n');
    scrivi(cartella, 'migrations/LEGGIMI.md', 'note\n');
    git(cartella, 'add', '-A');
    git(cartella, 'commit', '-q', '-m', 'solo sottocartelle');

    const solo = eseguiIlPasso(cartella, { event_name: 'push', ref: 'refs/heads/main', event: { before: prima } });
    expect(solo.uscita, solo.log).toBe(0);
    expect(solo.log).not.toContain('::warning');
    expect(solo.riepilogo).toBe('');

    const dopo = git(cartella, 'rev-parse', 'HEAD');
    scrivi(cartella, 'migrations/archivio/012_altra.sql', 'select 3;\n');
    scrivi(cartella, 'migrations/012_vera.sql', 'create table vera (id int);\n');
    git(cartella, 'add', '-A');
    git(cartella, 'commit', '-q', '-m', 'una vera e una in sottocartella');
    const misto = eseguiIlPasso(cartella, { event_name: 'push', ref: 'refs/heads/main', event: { before: dopo } });
    expect(misto.uscita, misto.log).toBe(0);
    expect(misto.log).toMatch(/Su main sono appena arrivate 1 migrazioni nuove \(012_vera\.sql\)/);
    expect(misto.riepilogo).not.toContain('archivio');
  });

  it('un nome con gli spazi resta su una riga del riepilogo', () => {
    const { cartella, prima } = deposito(true);
    scrivi(cartella, 'migrations/006_nome con spazi.sql', 'select 1;\n');
    git(cartella, 'add', '-A');
    git(cartella, 'commit', '-q', '-m', 'spazi');

    const esito = eseguiIlPasso(cartella, { event_name: 'push', ref: 'refs/heads/main', event: { before: prima } });
    expect(esito.uscita, esito.log).toBe(0);
    expect(esito.riepilogo.split('\n')).toContain('- `migrations/006_nome con spazi.sql`');
    expect(esito.riepilogo).not.toMatch(/^- `spazi\.sql`$/m);
  });

  it('una richiesta di unione (commit di prova unito a main): conta solo le migrazioni della richiesta', () => {
    const { cartella } = deposito(true);
    git(cartella, 'checkout', '-q', '-b', 'lavoro');
    scrivi(cartella, 'migrations/003_negozi.sql', 'create table negozi (id int);\n');
    git(cartella, 'add', '-A');
    git(cartella, 'commit', '-q', '-m', 'negozi');
    git(cartella, 'checkout', '-q', 'main');
    scrivi(cartella, 'README.md', 'main va avanti\n');
    git(cartella, 'add', '-A');
    git(cartella, 'commit', '-q', '-m', 'altro su main');
    git(cartella, 'merge', '-q', '--no-ff', '-m', 'commit di prova della richiesta', 'lavoro');

    const esito = eseguiIlPasso(cartella, { event_name: 'pull_request', ref: 'refs/pull/7/merge', event: {} });
    expect(esito.uscita, esito.log).toBe(0);
    expect(esito.log).toMatch(/::warning title=Migrazioni nuove: il rilascio non le applica::Questa richiesta porta 1 migrazioni nuove \(003_negozi\.sql\)/);
    expect(esito.riepilogo).toContain('`migrations/003_negozi.sql`');
  });

  it('senza migrazioni nuove non dice niente', () => {
    const { cartella, prima } = deposito(true);
    scrivi(cartella, 'app/pagina.ts', 'export const a = 3;\n');
    scrivi(cartella, 'migrations/001_profili.sql', 'create table profili (id int, nome text);\n');
    git(cartella, 'add', '-A');
    git(cartella, 'commit', '-q', '-m', 'solo codice');

    const esito = eseguiIlPasso(cartella, { event_name: 'push', ref: 'refs/heads/main', event: { before: prima } });
    expect(esito.uscita, esito.log).toBe(0);
    expect(esito.log).not.toContain('::warning');
    expect(esito.riepilogo).toBe('');
  });

  it('con "main": false e RILASCIO_DOPO_CI = 1 dice che le applica il rilascio dopo la CI, senza avviso', () => {
    const { cartella, prima } = deposito(false);
    scrivi(cartella, 'migrations/004_resi.sql', 'create table resi (id int);\n');
    git(cartella, 'add', '-A');
    git(cartella, 'commit', '-q', '-m', 'resi');

    const acceso = eseguiIlPasso(cartella, { event_name: 'push', ref: 'refs/heads/main', event: { before: prima } }, { RILASCIO_DOPO_CI: '1' });
    expect(acceso.uscita, acceso.log).toBe(0);
    expect(acceso.log).not.toContain('::warning');
    expect(acceso.log).toContain('::notice title=Migrazioni nuove::');
    expect(acceso.riepilogo).toMatch(/le applica il rilascio/);

    // "main": false ma interruttore spento: nessuno le applica, l'avviso resta.
    const spento = eseguiIlPasso(cartella, { event_name: 'push', ref: 'refs/heads/main', event: { before: prima } }, {});
    expect(spento.log).toMatch(/::warning title=Migrazioni nuove: il rilascio non le applica::/);
  });

  it('se non sa da dove parte l’unione lo dice, e non diventa rosso', () => {
    const { cartella } = deposito(true);
    const esito = eseguiIlPasso(cartella, { event_name: 'push', ref: 'refs/heads/main', event: { before: '0'.repeat(40) } });
    expect(esito.uscita, esito.log).toBe(0);
    expect(esito.log).toMatch(/::warning title=Migrazioni nuove::Non so da quale commit parte/);
  });

  it('gira sulle richieste e su main, non sui rami di lavoro; ha il genitore per confrontare; il cancello «Main» lo aspetta', () => {
    const { id, lavoro } = ilPasso();
    expect(lavoro, `in ci.yml non c'e' il passo «${NOME}»`).toBeDefined();
    expect(condizioneVera(lavoro?.if, { github: { event_name: 'pull_request', ref: 'refs/pull/7/merge' } })).toBe(true);
    expect(condizioneVera(lavoro?.if, { github: { event_name: 'push', ref: 'refs/heads/main' } })).toBe(true);
    expect(condizioneVera(lavoro?.if, { github: { event_name: 'push', ref: 'refs/heads/claude/lavoro' } })).toBe(false);
    const checkout = (lavoro?.steps ?? []).find((s) => s.with && 'fetch-depth' in s.with);
    expect(Number(checkout?.with?.['fetch-depth'])).toBeGreaterThanOrEqual(2);
    const cancello = Object.values(lavoriDellaCi()).find((l) => (l as { name?: string }).name === 'Main');
    const attesi = ([] as string[]).concat(cancello?.needs ?? []);
    expect(attesi).toContain(id);
  });
});
