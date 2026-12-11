/**
 * R13-004 — Lo script del rilascio (scripts/applica-migrazioni-mancanti.sh) registrava la
 * migrazione per ultima, dopo il file, e senza nessun lucchetto.
 *
 *  - Per i file con un COMMIT loro (cento su trecento), quel COMMIT chiudeva la transazione e la
 *    registrazione girava dopo, da sola: se cadeva (la registrazione rifiutata, la rete del pooler
 *    che si chiude proprio li') la migrazione restava fatta ma non segnata, e il rilascio dopo si
 *    fermava su «already exists».
 *  - Due lanci insieme passavano tutti e due il controllo «gia' registrata?» e applicavano due
 *    volte la stessa migrazione; ON CONFLICT DO NOTHING nascondeva il doppione.
 *
 * Una cura provata prima (registrare in testa a quasi tutti i file) era caduta al collaudo: un
 * file con «commit;» minuscolo, con «COMMIT WORK;», o con altro lavoro dopo il suo COMMIT restava
 * registrato a meta' e il giro dopo era verde su «applicate 0»; un «COMMIT;» su una riga sua dentro
 * un corpo $$ faceva finire la registrazione dentro la procedura; e due lanci insieme di un file
 * con lavoro dopo il COMMIT lo applicavano ancora due volte (il lucchetto si scioglieva al primo
 * COMMIT). Qui ci sono anche quei casi.
 *
 * Lo script vero gira contro un PostgreSQL usa e getta acceso qui (solo socket, nessuna porta,
 * mai un indirizzo remoto), un database nuovo per ogni caso. Senza PostgreSQL sulla macchina le
 * prove si saltano dicendolo nel titolo: non diventano verdi finte.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = join(process.cwd(), 'scripts/applica-migrazioni-mancanti.sh');

/** La cartella dei programmi di PostgreSQL: PG_BIN, /usr/lib/postgresql/<versione>/bin o pg_config. */
function cartellaDiPostgres(): string | null {
  const daAmbiente = process.env.PG_BIN;
  if (daAmbiente && existsSync(join(daAmbiente, 'initdb'))) return daAmbiente;
  const base = '/usr/lib/postgresql';
  if (existsSync(base)) {
    const versioni = readdirSync(base)
      .filter((v) => existsSync(join(base, v, 'bin', 'initdb')))
      .sort((a, b) => Number(b) - Number(a));
    if (versioni.length > 0) return join(base, versioni[0], 'bin');
  }
  try {
    const cartella = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (existsSync(join(cartella, 'initdb'))) return cartella;
  } catch {
    // niente pg_config: resta null, e le prove si saltano dicendolo
  }
  return null;
}

const BIN = cartellaDiPostgres();
const PSQL = BIN && existsSync(join(BIN, 'psql')) ? join(BIN, 'psql') : 'psql';

type Server = { cartella: string; ferma(): void };

/** Un cluster nuovo in una cartella temporanea, solo sul socket. Da root gira come `postgres`. */
function avviaServer(bin: string): Server {
  const daRoot = process.getuid?.() === 0;
  const cartella = mkdtempSync(join(existsSync('/tmp') ? '/tmp' : tmpdir(), 'pg-r13-'));
  chmodSync(cartella, 0o777);
  const server = (programma: string, argomenti: string[]) =>
    daRoot
      ? execFileSync('runuser', ['-u', 'postgres', '--', join(bin, programma), ...argomenti], { stdio: 'pipe' })
      : execFileSync(join(bin, programma), argomenti, { stdio: 'pipe' });
  const dati = join(cartella, 'dati');
  server('initdb', ['-D', dati, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--no-locale', '--no-sync']);
  server('pg_ctl', ['-D', dati, '-l', join(cartella, 'registro.log'), '-w', '-o', `-k ${cartella} -c listen_addresses='' -F`, 'start']);
  return {
    cartella,
    ferma: () => {
      try {
        server('pg_ctl', ['-D', dati, '-m', 'immediate', '-w', 'stop']);
      } finally {
        rmSync(cartella, { recursive: true, force: true });
      }
    },
  };
}

type Esito = { status: number | null; stdout: string; stderr: string };

const REGISTRO = `CREATE SCHEMA supabase_migrations;
CREATE TABLE supabase_migrations.schema_migrations (version text PRIMARY KEY, name text, statements text[]);`;

/** Una registrazione che cade: il registro rifiuta la riga di quella versione. */
const RIFIUTA = (versione: string) => `
  CREATE FUNCTION supabase_migrations.rifiuta() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN RAISE EXCEPTION 'la registrazione non entra proprio adesso'; END $$;
  CREATE TRIGGER rifiuta BEFORE INSERT ON supabase_migrations.schema_migrations
    FOR EACH ROW WHEN (NEW.version = '${versione}') EXECUTE FUNCTION supabase_migrations.rifiuta();`;

/** La rete che si chiude mentre si registra: la connessione muore sulla riga di quella versione. */
const RETE_CHE_CADE = (versione: string) => `
  CREATE FUNCTION supabase_migrations.cade() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN PERFORM pg_terminate_backend(pg_backend_pid()); RETURN NEW; END $$;
  CREATE TRIGGER cade BEFORE INSERT ON supabase_migrations.schema_migrations
    FOR EACH ROW WHEN (NEW.version = '${versione}') EXECUTE FUNCTION supabase_migrations.cade();`;

const TITOLO = 'R13-004 · la migrazione e la sua registrazione vanno insieme, e due lanci insieme non la applicano due volte';

// Niente salto: senza PostgreSQL la prova è rossa e lo dice (la CI lo installa, come per postgres-usa-e-getta).
describe(TITOLO, { timeout: 120_000 }, () => {
  let server: Server;
  const cartelle: string[] = [];
  beforeAll(() => {
    if (!BIN) {
      throw new Error('PostgreSQL locale non trovato (PG_BIN, /usr/lib/postgresql/*/bin, pg_config): queste prove lanciano lo script vero su un database locale');
    }
    server = avviaServer(BIN);
  });
  afterAll(() => {
    server?.ferma();
    for (const c of cartelle) rmSync(c, { recursive: true, force: true });
  });

  const indirizzo = (db: string) => `postgresql://postgres@/${db}?host=${encodeURIComponent(server.cartella)}`;
  const esegui = (url: string, testo: string) =>
    execFileSync(PSQL, ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', url], { input: testo, encoding: 'utf8' }).trim();

  /** Un database nuovo nello stesso server, col registro gia' creato, e una cartella di migrazioni. */
  function nuovoCaso(nome: string, preparazione: string, migrazioni: Record<string, string>) {
    esegui(indirizzo('postgres'), `CREATE DATABASE ${nome}`);
    const url = indirizzo(nome);
    const sql = (testo: string) => esegui(url, testo);
    sql(`${REGISTRO}\n${preparazione}`);
    const cartella = mkdtempSync(join(tmpdir(), `mig-r13-${nome}-`));
    cartelle.push(cartella);
    for (const [file, testo] of Object.entries(migrazioni)) writeFileSync(join(cartella, file), testo);
    const env = {
      ...process.env,
      PATH: `${BIN}:${process.env.PATH ?? ''}`,
      SUPABASE_DB_URL: url,
      CARTELLA_MIGRAZIONI: cartella,
      MASSIMO_MIGRAZIONI: '',
    };
    const lancia = (): Promise<Esito> =>
      new Promise((risolvi) => {
        const figlio = spawn('bash', [SCRIPT], { env });
        let stdout = '';
        let stderr = '';
        figlio.stdout.on('data', (d) => { stdout += d; });
        figlio.stderr.on('data', (d) => { stderr += d; });
        figlio.on('close', (status) => risolvi({ status, stdout, stderr }));
      });
    const registrata = (versione: string) =>
      sql(`SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version = '${versione}'`);
    const esiste = (oggetto: string) => sql(`SELECT to_regclass('${oggetto}') IS NOT NULL`) === 't';
    const inAttesa = () =>
      Number(sql(`SELECT count(*) FROM pg_stat_activity WHERE datname = '${nome}' AND wait_event_type = 'Lock'`));
    return { url, sql, lancia, registrata, esiste, inAttesa };
  }

  const aspetta = (ms: number) => new Promise((r) => setTimeout(r, ms));
  async function finche(condizione: () => boolean, cosa: string) {
    const fine = Date.now() + 30_000;
    while (!condizione()) {
      if (Date.now() > fine) throw new Error(`aspettavo ${cosa}, e non e' successo in 30 secondi`);
      await aspetta(100);
    }
  }

  /**
   * Due lanci insieme sulla stessa cartella. La migrazione aspetta davanti a una porta che la prova
   * tiene chiusa: cosi' tutti e due i lanci arrivano al passo dell'applicazione prima che uno dei
   * due finisca. Poi la porta si apre.
   */
  async function dueLanciInsieme(caso: ReturnType<typeof nuovoCaso>) {
    const porta = spawn(PSQL, ['-X', '-q', '-v', 'ON_ERROR_STOP=1', caso.url], { stdio: ['pipe', 'ignore', 'ignore'] });
    porta.stdin.write('BEGIN;\nLOCK TABLE public.porta IN ACCESS EXCLUSIVE MODE;\n');
    try {
      await finche(
        () => caso.sql("SELECT count(*) FROM pg_locks l JOIN pg_class c ON c.oid = l.relation WHERE c.relname = 'porta' AND l.granted") === '1',
        'che la prova chiudesse la porta',
      );
      const primo = caso.lancia();
      await finche(() => caso.inAttesa() >= 1, 'che il primo lancio arrivasse alla migrazione');
      const secondo = caso.lancia();
      await finche(() => caso.inAttesa() >= 2, 'che il secondo lancio arrivasse alla migrazione');
      porta.stdin.end('COMMIT;\n');
      return await Promise.all([primo, secondo]);
    } finally {
      if (porta.exitCode === null) porta.kill('SIGKILL');
    }
  }

  it('la registrazione cade: la migrazione col suo COMMIT (e solo NOTIFY dopo) non resta fatta ma non segnata', async () => {
    const caso = nuovoCaso('registrazione_cade', RIFIUTA('501'), {
      '501_con_commit.sql': "BEGIN;\nCREATE TABLE public.con_commit (id int);\nCOMMIT;\nNOTIFY pgrst, 'reload schema';\n",
    });

    const primo = await caso.lancia();
    expect(primo.status, 'la registrazione e\' caduta: lo script deve uscire rosso').not.toBe(0);
    expect(caso.registrata('501')).toBe('0');
    expect(caso.esiste('public.con_commit'), 'la migrazione e\' rimasta fatta ma non segnata: il rilascio dopo si fermerebbe').toBe(false);

    // Tornata la registrazione, il rilascio dopo la applica e la registra, con la sua impronta.
    caso.sql('DROP TRIGGER rifiuta ON supabase_migrations.schema_migrations');
    const secondo = await caso.lancia();
    expect(secondo.status, secondo.stderr).toBe(0);
    expect(caso.esiste('public.con_commit')).toBe(true);
    expect(caso.registrata('501')).toBe('1');
    expect(caso.sql("SELECT statements[1] FROM supabase_migrations.schema_migrations WHERE version = '501'")).toMatch(/^-- md5:[0-9a-f]{32}$/);
  });

  it('la rete si chiude mentre registra un file scritto in minuscolo: niente lavoro fatto e non segnato', async () => {
    const caso = nuovoCaso('rete_cade', RETE_CHE_CADE('502'), {
      '502_minuscolo.sql': "begin;\ncreate table public.minuscolo (id int);\ncommit;\nnotify pgrst, 'reload schema';\n",
    });

    const primo = await caso.lancia();
    expect(primo.status, 'la connessione e\' caduta: lo script deve uscire rosso').not.toBe(0);
    expect(caso.registrata('502')).toBe('0');
    expect(caso.esiste('public.minuscolo'), 'fatta ma non segnata dopo la rete che cade').toBe(false);

    caso.sql('DROP TRIGGER cade ON supabase_migrations.schema_migrations');
    const secondo = await caso.lancia();
    expect(secondo.status, secondo.stderr).toBe(0);
    expect(caso.esiste('public.minuscolo')).toBe(true);
    expect(caso.registrata('502')).toBe('1');
  });

  it('la registrazione cade per un file con lavoro dopo il suo COMMIT: non parte nemmeno', async () => {
    const caso = nuovoCaso('registrazione_cade_dopo', RIFIUTA('503'), {
      '503_due_pezzi.sql': 'BEGIN;\nCREATE TABLE public.due_pezzi (x int);\nCOMMIT;\nBEGIN;\nALTER TABLE public.due_pezzi ADD COLUMN y int;\nCOMMIT;\n',
    });

    const primo = await caso.lancia();
    expect(primo.status).not.toBe(0);
    expect(caso.registrata('503')).toBe('0');
    expect(caso.esiste('public.due_pezzi'), 'la prima parte e\' entrata anche se la registrazione non poteva entrare').toBe(false);

    caso.sql('DROP TRIGGER rifiuta ON supabase_migrations.schema_migrations');
    const secondo = await caso.lancia();
    expect(secondo.status, secondo.stderr).toBe(0);
    expect(caso.sql("SELECT count(*) FROM information_schema.columns WHERE table_name = 'due_pezzi' AND column_name = 'y'")).toBe('1');
    expect(caso.registrata('503')).toBe('1');
  });

  it('un file senza transazioni sue che si rompe a meta\': niente oggetti, niente riga, e il giro dopo riprova', async () => {
    const caso = nuovoCaso('normale_rotto', '', {
      '504_normale.sql': 'CREATE TABLE public.normale (x int);\nINSERT INTO public.normale VALUES (1);\nSELECT 1/0;\n',
    });

    const primo = await caso.lancia();
    expect(primo.status, 'l\'errore e\' nell\'SQL del file: uscita 3').toBe(3);
    expect(caso.registrata('504')).toBe('0');
    expect(caso.esiste('public.normale')).toBe(false);

    const secondo = await caso.lancia();
    expect(secondo.status).toBe(3);
    expect(secondo.stdout).toContain('▶ applico 504_normale.sql');
    expect(caso.registrata('504')).toBe('0');
  });

  it('due lanci insieme di un file senza transazioni sue: applicato una volta sola', async () => {
    const caso = nuovoCaso('insieme_normale', `
      CREATE TABLE public.conto (saldo int NOT NULL);
      INSERT INTO public.conto VALUES (0);
      CREATE TABLE public.porta (id int);`, {
      '505_saldo.sql': 'LOCK TABLE public.porta IN ACCESS EXCLUSIVE MODE;\nUPDATE public.conto SET saldo = saldo + 100;\n',
    });

    const esiti = await dueLanciInsieme(caso);
    expect(caso.sql('SELECT saldo FROM public.conto'), 'due lanci insieme hanno applicato due volte la stessa migrazione').toBe('100');
    expect(caso.registrata('505')).toBe('1');
    for (const e of esiti) expect(e.status, e.stderr).toBe(0);
    expect(esiti.filter((e) => e.stdout.includes('▶ applicate 1 ')), 'uno solo dei due lanci la applica').toHaveLength(1);

    const dopo = await caso.lancia();
    expect(dopo.status).toBe(0);
    expect(dopo.stdout).toContain('▶ applicate 0 ');
    expect(caso.sql('SELECT saldo FROM public.conto')).toBe('100');
  });

  it('due lanci insieme di un file col suo COMMIT e solo NOTIFY dopo: applicato una volta sola', async () => {
    const caso = nuovoCaso('insieme_solo_notify', `
      CREATE TABLE public.conto (saldo int NOT NULL);
      INSERT INTO public.conto VALUES (0);
      CREATE TABLE public.porta (id int);`, {
      '505_saldo_col_commit.sql':
        "begin;\nlock table public.porta in access exclusive mode;\nupdate public.conto set saldo = saldo + 10;\ncommit;\nnotify pgrst, 'reload schema';\n",
    });

    const esiti = await dueLanciInsieme(caso);
    expect(caso.sql('SELECT saldo FROM public.conto'), 'due lanci insieme hanno applicato due volte la stessa migrazione').toBe('10');
    expect(caso.registrata('505')).toBe('1');
    for (const e of esiti) expect(e.status, e.stderr).toBe(0);
    expect(esiti.filter((e) => e.stdout.includes('▶ applicate 1 '))).toHaveLength(1);
  });

  it('un file col suo COMMIT che si rompe prima del COMMIT: niente oggetti e niente riga', async () => {
    const caso = nuovoCaso('solo_notify_rotto', '', {
      '505_rotto_prima.sql': "BEGIN;\nCREATE TABLE public.prima (x int);\nSELECT 1/0;\nCOMMIT;\nNOTIFY pgrst, 'reload schema';\n",
    });

    const primo = await caso.lancia();
    expect(primo.status).toBe(3);
    expect(caso.registrata('505')).toBe('0');
    expect(caso.esiste('public.prima')).toBe(false);
  });

  it('due lanci insieme di un file con lavoro dopo il suo COMMIT: il lucchetto non si scioglie al primo COMMIT', async () => {
    const caso = nuovoCaso('insieme_dopo_il_commit', `
      CREATE TABLE public.conto (saldo int NOT NULL, giri int NOT NULL);
      INSERT INTO public.conto VALUES (0, 0);
      CREATE TABLE public.porta (id int);`, {
      '506_saldo_in_due_pezzi.sql':
        "BEGIN;\nLOCK TABLE public.porta IN ACCESS EXCLUSIVE MODE;\nUPDATE public.conto SET saldo = saldo + 1000;\nCOMMIT;\n" +
        "BEGIN;\nUPDATE public.conto SET giri = giri + 1;\nCOMMIT;\nNOTIFY pgrst, 'reload schema';\n",
    });

    const esiti = await dueLanciInsieme(caso);
    expect(caso.sql('SELECT saldo FROM public.conto'), 'la prima parte e\' entrata due volte').toBe('1000');
    expect(caso.sql('SELECT giri FROM public.conto')).toBe('1');
    expect(caso.registrata('506')).toBe('1');
    for (const e of esiti) expect(e.status, e.stderr).toBe(0);
    expect(esiti.filter((e) => e.stdout.includes('▶ applicate 1 '))).toHaveLength(1);
  });

  // Le forme che il collaudo ha usato: transazioni scritte in minuscolo, COMMIT WORK, END, e un
  // CREATE INDEX CONCURRENTLY dopo il COMMIT. La prima parte entra (come prima), ma la migrazione
  // non deve risultare registrata: il giro dopo resta rosso invece di dire «applicate 0».
  const CON_TRANSAZIONI_SUE: Array<[string, string, string, string]> = [
    ['k_minuscolo', '507', '507_minuscolo.sql', 'begin; create table public.e1 (x int); commit; begin; select 1/0; commit;\n'],
    ['k_commit_work', '508', '508_commit_work.sql', 'BEGIN;\nCREATE TABLE public.e2 (x int);\nCOMMIT WORK;\nBEGIN;\nSELECT 1/0;\nCOMMIT WORK;\n'],
    ['k_end', '509', '509_end.sql', 'BEGIN;\nCREATE TABLE public.e3 (x int);\nEND;\nBEGIN;\nSELECT 1/0;\nEND;\n'],
    ['k_concurrently', '510', '510_concurrently.sql', 'BEGIN;\nCREATE TABLE public.e4 (x int);\nCOMMIT;\nCREATE INDEX CONCURRENTLY e4_x ON public.e4 (x);\nSELECT 1/0;\n'],
    // Il giro di correzione: per PostgreSQL un form feed e un \r da solo sono spazi, e un \r chiude
    // un commento «--». Il primo COMMIT nascosto cosi' non deve far passare il file per «solo NOTIFY dopo».
    ['k_form_feed', '514', '514_form_feed.sql', 'BEGIN;\nCREATE TABLE public.e6(x int);\n\f\nCOMMIT;\n\f\nBEGIN;\nCREATE TABLE public.e7(x int);\nSELECT 1/0;\nCOMMIT;\nNOTIFY pgrst;\n'],
    ['k_cr_nel_commento', '515', '515_cr_nel_commento.sql', 'BEGIN;\nCREATE TABLE public.e8(x int);\n-- nota\rCOMMIT;\nBEGIN;\nCREATE TABLE public.e9(x int);\nSELECT 1/0;\nCOMMIT;\nNOTIFY pgrst;\n'],
    ['k_cr_da_solo', '516', '516_cr_da_solo.sql', 'BEGIN;\nCREATE TABLE public.e10(x int);\rCOMMIT;\nBEGIN;\nCREATE TABLE public.e11(x int);\nSELECT 1/0;\nCOMMIT;\nNOTIFY pgrst;\n'],
  ];
  for (const [nome, versione, file, testo] of CON_TRANSAZIONI_SUE) {
    it(`un file che si rompe dopo un suo COMMIT (${file}) non resta registrato a meta'`, async () => {
      const caso = nuovoCaso(nome, '', { [file]: testo });

      const primo = await caso.lancia();
      expect(primo.status, 'il file si e\' rotto: lo script deve uscire rosso').not.toBe(0);
      expect(caso.registrata(versione), 'registrata a meta\': il rilascio dopo non la riprova piu\'').toBe('0');
      expect(caso.sql("SELECT count(*) FROM pg_tables WHERE schemaname = 'public'"), 'la prima parte del file non e\' entrata: la prova non prova niente').toBe('1');
      expect(primo.stdout, 'l\'avviso forte deve nominare il file').toMatch(new RegExp(`^::warning::⚠⚠ ${file}`, 'm'));

      const secondo = await caso.lancia();
      expect(secondo.stdout, 'il giro dopo dice «applicate 0» con la migrazione a meta\'').not.toContain('▶ applicate 0 ');
      expect(secondo.status).not.toBe(0);
      expect(caso.registrata(versione)).toBe('0');
    });
  }

  it('un file col suo COMMIT che comincia con SET TRANSACTION (o BEGIN ISOLATION LEVEL) si applica come prima e si registra', async () => {
    const caso = nuovoCaso('set_transaction', '', {
      '517_set_transaction.sql': "BEGIN;\nSET TRANSACTION ISOLATION LEVEL SERIALIZABLE;\nCREATE TABLE public.s1 (x int);\nCOMMIT;\nNOTIFY pgrst, 'reload schema';\n",
      '518_begin_isolation.sql': 'begin isolation level repeatable read;\ncreate table public.s2 (x int);\ncommit;\nnotify pgrst;\n',
      '519_set_transaction_isolation.sql': "BEGIN;\nSET LOCAL transaction_isolation = 'serializable';\nCREATE TABLE public.s3 (x int);\nCOMMIT;\nNOTIFY pgrst;\n",
    });

    const primo = await caso.lancia();
    expect(primo.status, `SET TRANSACTION deve restare in testa alla transazione del file: ${primo.stderr}`).toBe(0);
    expect(primo.stdout).toContain('▶ applicate 3 ');
    for (const [v, t] of [['517', 's1'], ['518', 's2'], ['519', 's3']]) {
      expect(caso.esiste(`public.${t}`)).toBe(true);
      expect(caso.registrata(v)).toBe('1');
    }

    const secondo = await caso.lancia();
    expect(secondo.status, secondo.stderr).toBe(0);
    expect(secondo.stdout).toContain('▶ applicate 0 ');
  });

  it('un CREATE INDEX CONCURRENTLY dopo il COMMIT, quando va, entra e si registra', async () => {
    const caso = nuovoCaso('concurrently_verde', '', {
      '511_indice.sql': 'BEGIN;\nCREATE TABLE public.e5 (x int);\nCOMMIT;\nCREATE INDEX CONCURRENTLY e5_x ON public.e5 (x);\n',
    });
    const primo = await caso.lancia();
    expect(primo.status, primo.stderr).toBe(0);
    expect(caso.esiste('public.e5_x')).toBe(true);
    expect(caso.registrata('511')).toBe('1');
  });

  it('un «COMMIT;» su una riga sua dentro il corpo $$ di una procedura: la migrazione si applica e si registra, e la procedura resta sua', async () => {
    const caso = nuovoCaso('commit_nel_corpo', '', {
      '512_procedura.sql':
        'CREATE TABLE public.diario (x int);\n' +
        'CREATE PROCEDURE public.scrivi() LANGUAGE plpgsql AS $$\nBEGIN\n  INSERT INTO public.diario VALUES (1);\nCOMMIT;\nEND;\n$$;\n',
      '513_procedura_con_transazione.sql':
        'BEGIN;\nCREATE PROCEDURE public.scrivi_ancora() LANGUAGE plpgsql AS $$\nBEGIN\n  INSERT INTO public.diario VALUES (2);\nCOMMIT;\nEND;\n$$;\n' +
        "COMMIT;\nNOTIFY pgrst, 'reload schema';\n",
    });

    const primo = await caso.lancia();
    expect(primo.status, primo.stderr).toBe(0);
    expect(primo.stdout).toContain('▶ applicate 2 ');
    expect(caso.registrata('512')).toBe('1');
    expect(caso.registrata('513')).toBe('1');
    expect(caso.sql("SELECT count(*) FROM pg_proc WHERE proname IN ('scrivi', 'scrivi_ancora') AND prosrc ~* 'schema_migrations'"), 'la registrazione e\' finita dentro una procedura').toBe('0');
    caso.sql('CALL public.scrivi(); CALL public.scrivi_ancora();');
    expect(caso.sql('SELECT count(*) FROM public.diario')).toBe('2');
    expect(caso.sql('SELECT count(*) FROM supabase_migrations.schema_migrations')).toBe('2');

    const secondo = await caso.lancia();
    expect(secondo.status, secondo.stderr).toBe(0);
    expect(secondo.stdout).toContain('▶ applicate 0 ');
  });

  it('il giro normale resta com\'era: applica, registra con l\'impronta, avvisa sui COMMIT, e il giro dopo applica zero', async () => {
    const caso = nuovoCaso('giro_normale', '', {
      '520_normale.sql': 'CREATE TABLE public.n1 (x int);\n',
      '521_solo_notify.sql': "BEGIN;\nCREATE TABLE public.n2 (x int);\nCOMMIT;\n-- ricarica\nNOTIFY pgrst, 'reload schema';\n",
      '522_due_pezzi.sql': "BEGIN;\nCREATE TABLE public.n3 (x int);\nCOMMIT;\n\nBEGIN;\nALTER TABLE public.n3 ADD COLUMN y int;\nCOMMIT;\n\nNOTIFY pgrst, 'reload schema';\n",
    });

    const primo = await caso.lancia();
    expect(primo.status, primo.stderr).toBe(0);
    expect(primo.stdout).toContain('▶ applicate 3 ');
    for (const v of ['520', '521', '522']) {
      expect(caso.sql(`SELECT statements[1] FROM supabase_migrations.schema_migrations WHERE version = '${v}'`)).toMatch(/^-- md5:[0-9a-f]{32}$/);
    }
    expect(caso.sql("SELECT count(*) FROM information_schema.columns WHERE table_name = 'n3' AND column_name = 'y'")).toBe('1');
    const avvisi = primo.stdout.split('\n').filter((l) => l.startsWith('::warning::'));
    expect(avvisi.join('\n')).not.toMatch(/520_normale/);
    expect(avvisi.filter((l) => l.includes('521_solo_notify'))).toEqual([expect.stringMatching(/^::warning::⚠ 521_solo_notify\.sql/)]);
    expect(avvisi.filter((l) => l.includes('522_due_pezzi'))).toEqual([expect.stringMatching(/^::warning::⚠⚠ 522_due_pezzi\.sql/)]);

    const secondo = await caso.lancia();
    expect(secondo.status, secondo.stderr).toBe(0);
    expect(secondo.stdout).toContain('▶ applicate 0 ');
    expect(caso.sql('SELECT count(*) FROM supabase_migrations.schema_migrations')).toBe('3');
  });
});
