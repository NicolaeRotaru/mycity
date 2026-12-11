/**
 * R10-003 — Lo script del rilascio applicava il file e lo registrava DOPO, nello stesso psql.
 * Per i file con un COMMIT loro quel COMMIT chiudeva la transazione, e la registrazione girava da
 * sola: se cadeva, la migrazione restava fatta ma non segnata. E senza un lucchetto, due lanci
 * insieme applicavano due volte la stessa migrazione, con ON CONFLICT DO NOTHING che nascondeva il
 * doppione.
 *
 * Qui lo script vero gira contro un PostgreSQL usa e getta su questa macchina (solo socket, mai un
 * indirizzo remoto), un database nuovo per ogni caso:
 *   ① la registrazione cade: la migrazione non resta fatta ma non segnata;
 *   ② la connessione cade subito dopo il COMMIT del file: fatta e segnata vanno insieme, e il
 *      rilascio dopo non si ferma;
 *   ③ due lanci insieme sulla stessa migrazione: si applica una volta sola;
 *   ④ un file con lavoro DOPO il suo COMMIT che si rompe li': nessuna riga nel registro, e il
 *      rilascio dopo resta rosso invece di dire «applicate 0» con la colonna che manca per sempre;
 *   ⑤ lo stesso file quando va tutto bene: registrato una volta, e il giro dopo applica zero.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { avviaPostgresConIndirizzo, BIN_POSTGRES, type PostgresConIndirizzo } from './riparazione-r01-pg';

const SCRIPT = join(process.cwd(), 'scripts/applica-migrazioni-mancanti.sh');
const REGISTRO = `CREATE SCHEMA supabase_migrations;
CREATE TABLE supabase_migrations.schema_migrations (version text PRIMARY KEY, name text, statements text[]);`;

type Esito = { status: number | null; stdout: string; stderr: string };

describe('R10-003 · la migrazione e la sua registrazione vanno insieme', { timeout: 90_000 }, () => {
  let pg: PostgresConIndirizzo;
  const cartelle: string[] = [];
  beforeAll(() => { pg = avviaPostgresConIndirizzo(); });
  afterAll(() => {
    pg?.ferma();
    for (const c of cartelle) rmSync(c, { recursive: true, force: true });
  });

  /** Un database nuovo nello stesso server, col registro già creato, e una cartella di migrazioni. */
  function nuovoCaso(nome: string, preparazione: string, migrazioni: Record<string, string>) {
    pg.psql(`CREATE DATABASE ${nome}`);
    const url = pg.url.replace('/postgres?', `/${nome}?`);
    const sql = (testo: string) =>
      execFileSync(join(BIN_POSTGRES!, 'psql'), ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', url], { input: testo, encoding: 'utf8' }).trim();
    sql(`${REGISTRO}\n${preparazione}`);
    const cartella = mkdtempSync(join(tmpdir(), `mig-r10-${nome}-`));
    cartelle.push(cartella);
    for (const [file, testo] of Object.entries(migrazioni)) writeFileSync(join(cartella, file), testo);
    const env = { ...process.env, SUPABASE_DB_URL: url, CARTELLA_MIGRAZIONI: cartella, MASSIMO_MIGRAZIONI: '' };
    const lancia = (): Promise<Esito> =>
      new Promise((risolvi) => {
        const figlio = spawn('bash', [SCRIPT], { env });
        let stdout = '';
        let stderr = '';
        figlio.stdout.on('data', (d) => { stdout += d; });
        figlio.stderr.on('data', (d) => { stderr += d; });
        figlio.on('close', (status) => risolvi({ status, stdout, stderr }));
      });
    return { url, sql, lancia };
  }

  const aspetta = (ms: number) => new Promise((r) => setTimeout(r, ms));
  async function finche(condizione: () => boolean, cosa: string) {
    const fine = Date.now() + 30_000;
    while (!condizione()) {
      if (Date.now() > fine) throw new Error(`aspettavo ${cosa}, e non e' successo in 30 secondi`);
      await aspetta(100);
    }
  }

  it('la registrazione cade: la migrazione col suo COMMIT non resta fatta ma non segnata', async () => {
    const caso = nuovoCaso('caso_registrazione', `
      CREATE FUNCTION supabase_migrations.rifiuta() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'la rete del pooler si chiude proprio adesso'; END $$;
      CREATE TRIGGER rifiuta BEFORE INSERT ON supabase_migrations.schema_migrations
        FOR EACH ROW WHEN (NEW.version = '501') EXECUTE FUNCTION supabase_migrations.rifiuta();`, {
      '501_con_commit.sql': "BEGIN;\nCREATE TABLE public.con_commit (id int);\nCOMMIT;\nNOTIFY pgrst, 'reload schema';\n",
    });

    const primo = await caso.lancia();
    expect(primo.status, 'la registrazione e\' caduta: lo script deve uscire rosso').not.toBe(0);
    const registrata = caso.sql("SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version = '501'");
    const fatta = caso.sql("SELECT to_regclass('public.con_commit') IS NOT NULL");
    expect(registrata).toBe('0');
    expect(fatta, 'la migrazione e\' rimasta fatta ma non segnata: il rilascio dopo si fermerebbe').toBe('f');

    // Tornata la rete, il rilascio dopo la applica e la registra.
    caso.sql('DROP TRIGGER rifiuta ON supabase_migrations.schema_migrations');
    const secondo = await caso.lancia();
    expect(secondo.status, 'il rilascio dopo deve passare').toBe(0);
    expect(caso.sql("SELECT to_regclass('public.con_commit') IS NOT NULL")).toBe('t');
    expect(caso.sql("SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version = '501'")).toBe('1');
  });

  it('la connessione cade subito dopo il COMMIT del file: fatta e segnata insieme, e il rilascio dopo non si ferma', async () => {
    const caso = nuovoCaso('caso_rete', '', {
      '502_rete_che_cade.sql':
        'BEGIN;\nCREATE TABLE public.dopo_commit (id int);\nCOMMIT;\nSELECT pg_terminate_backend(pg_backend_pid());\n',
    });

    const primo = await caso.lancia();
    expect(primo.status, 'la connessione e\' caduta: lo script deve uscire rosso').not.toBe(0);
    const fatta = caso.sql("SELECT to_regclass('public.dopo_commit') IS NOT NULL");
    const segnata = caso.sql("SELECT count(*) > 0 FROM supabase_migrations.schema_migrations WHERE version = '502'");
    expect(fatta, 'fatta e segnata devono andare insieme: qui e\' fatta ma non segnata').toBe(segnata);

    const secondo = await caso.lancia();
    expect(secondo.status, 'il rilascio dopo si ferma su una migrazione fatta ma non segnata').toBe(0);
    expect(caso.sql("SELECT to_regclass('public.dopo_commit') IS NOT NULL")).toBe('t');
    expect(caso.sql("SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version = '502'")).toBe('1');
  });

  it('due lanci insieme sulla stessa migrazione la applicano una volta sola', async () => {
    const caso = nuovoCaso('caso_insieme', `
      CREATE TABLE public.conto (saldo int NOT NULL);
      INSERT INTO public.conto VALUES (0);
      CREATE TABLE public.porta (id int);`, {
      // La migrazione aspetta davanti a una porta che la prova tiene chiusa: cosi' i due lanci
      // arrivano tutti e due al passo dell'applicazione prima che uno dei due finisca.
      '503_saldo.sql': 'LOCK TABLE public.porta IN ACCESS EXCLUSIVE MODE;\nUPDATE public.conto SET saldo = saldo + 100;\n',
    });

    const porta = spawn(join(BIN_POSTGRES!, 'psql'), ['-X', '-q', '-v', 'ON_ERROR_STOP=1', caso.url], { stdio: ['pipe', 'ignore', 'ignore'] });
    porta.stdin.write('BEGIN;\nLOCK TABLE public.porta IN ACCESS EXCLUSIVE MODE;\n');
    const inAttesa = () =>
      Number(caso.sql("SELECT count(*) FROM pg_stat_activity WHERE datname = 'caso_insieme' AND wait_event_type = 'Lock'"));
    try {
      await finche(
        () => caso.sql("SELECT count(*) FROM pg_locks l JOIN pg_class c ON c.oid = l.relation WHERE c.relname = 'porta' AND l.granted") === '1',
        'che la prova chiudesse la porta',
      );
      const primo = caso.lancia();
      await finche(() => inAttesa() >= 1, 'che il primo lancio arrivasse alla migrazione');
      const secondo = caso.lancia();
      await finche(() => inAttesa() >= 2, 'che il secondo lancio arrivasse alla migrazione');
      porta.stdin.end('COMMIT;\n');

      const esiti = await Promise.all([primo, secondo]);
      expect(caso.sql('SELECT saldo FROM public.conto'), 'due lanci insieme hanno applicato due volte la stessa migrazione').toBe('100');
      expect(caso.sql("SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version = '503'")).toBe('1');
      expect(esiti.filter((e) => e.status === 0), 'uno dei due lanci deve applicarla e uscire verde').toHaveLength(1);

      // Il lancio dopo trova tutto fatto: zero applicate, verde.
      const dopo = await caso.lancia();
      expect(dopo.status).toBe(0);
      expect(dopo.stdout).toContain('▶ applicate 0 ');
      expect(caso.sql('SELECT saldo FROM public.conto')).toBe('100');
    } finally {
      if (porta.exitCode === null) porta.kill('SIGKILL');
    }
  });
  it('lavoro dopo il COMMIT che si rompe: nessuna riga nel registro, e il rilascio dopo resta rosso', async () => {
    const caso = nuovoCaso('caso_dopo_il_commit', '', {
      '504_lavoro_dopo_il_commit.sql':
        'BEGIN;\nCREATE TABLE public.a (x int);\nCOMMIT;\nBEGIN;\nALTER TABLE public.a ADD y int;\nSELECT 1/0;\nCOMMIT;\n',
    });
    const registrata = () => caso.sql("SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version = '504'");

    const primo = await caso.lancia();
    expect(primo.status, 'il secondo pezzo del file si e\' rotto: lo script deve uscire rosso').not.toBe(0);
    expect(registrata(), 'registrata a meta\': il rilascio dopo non la riprova piu\'').toBe('0');

    const secondo = await caso.lancia();
    expect(secondo.stdout, 'il rilascio dopo dice «applicate 0» con la colonna y che manca').not.toContain('▶ applicate 0 ');
    expect(secondo.status, 'il rilascio dopo deve restare rosso: la migrazione non e\' finita').not.toBe(0);
    expect(registrata()).toBe('0');
    expect(caso.sql("SELECT count(*) FROM information_schema.columns WHERE table_name = 'a' AND column_name = 'y'")).toBe('0');
  });

  it('lavoro dopo il COMMIT che va a buon fine: registrata una volta, e il giro dopo applica zero', async () => {
    const caso = nuovoCaso('caso_dopo_il_commit_verde', '', {
      '505_due_pezzi.sql':
        "BEGIN;\nCREATE TABLE public.b (x int);\nCOMMIT;\n\nNOTIFY pgrst, 'reload schema';\n\nBEGIN;\nALTER TABLE public.b ADD y int;\nCOMMIT;\n\nNOTIFY pgrst, 'reload schema';\n",
    });

    const primo = await caso.lancia();
    expect(primo.status, primo.stderr).toBe(0);
    expect(primo.stdout).toContain('▶ applicate 1 ');
    expect(caso.sql("SELECT count(*) FROM information_schema.columns WHERE table_name = 'b' AND column_name = 'y'")).toBe('1');
    expect(caso.sql("SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version = '505'")).toBe('1');

    const secondo = await caso.lancia();
    expect(secondo.status, secondo.stderr).toBe(0);
    expect(secondo.stdout).toContain('▶ applicate 0 ');
  });
});
