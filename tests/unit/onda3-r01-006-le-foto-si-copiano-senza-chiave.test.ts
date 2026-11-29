/**
 * Onda 3 · R01-006 — «Le foto dei negozi non sono ancora in nessuna copia di sicurezza: manca una chiave
 * nei segreti».
 *
 * scripts/copia-foto.mjs copiava i secchi PUBBLICI delle immagini solo con la chiave di servizio
 * (segreto SUPABASE_SERVICE_ROLE_KEY), che in GitHub non c'e': ogni notte «non-configurato», uscita 3.
 * Per un secchio pubblico la chiave non serve: i file si scaricano dal loro indirizzo pubblico, e
 * l'elenco sta in storage.objects, che la copia notturna legge gia' con SUPABASE_DB_URL.
 *
 * Qui:
 *  ① l'elenco dal database su un PostgreSQL VERO (storage.buckets / storage.objects come su Supabase):
 *    nomi con spazi, accenti e cartelle, il segnaposto saltato, il secchio privato o assente fermato;
 *  ② lo script vero da riga di comando, senza chiave e con la riga del database, contro un fornitore
 *    finto che serve i file SOLO dall'indirizzo pubblico e rifiuta chi manda una chiave: copia tutto;
 *  ③ senza chiave e senza riga resta «non-configurato» (uscita 3), come prima.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { avviaPostgresConIndirizzo, type PostgresConIndirizzo } from './riparazione-r01-pg';
import { copiaFoto, elencaDalDatabase, indirizzoDalDb } from '../../scripts/copia-foto.mjs';

const FILE: Record<string, string> = {
  'negozio-1/pane caldo.jpg': 'pane',
  'negozio-1/sotto/caffè è buono.png': 'caffe',
  'negozio-2/olio.webp': 'olio',
};

let pg: PostgresConIndirizzo;
let server: Server;
let base = '';
const richieste: Array<{ url: string; chiave: boolean }> = [];
const cartelle: string[] = [];

beforeAll(async () => {
  pg = avviaPostgresConIndirizzo();
  const righe = Object.keys(FILE).map((n) => `('products', '${n.replace(/'/g, "''")}')`).join(', ');
  pg.psql(`
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets (id text PRIMARY KEY, public boolean NOT NULL DEFAULT false);
    CREATE TABLE storage.objects (id uuid DEFAULT gen_random_uuid(), bucket_id text, name text);
    INSERT INTO storage.buckets VALUES ('products', true), ('reviews', false);
    INSERT INTO storage.objects (bucket_id, name) VALUES ${righe},
      ('products', 'negozio-3/.emptyFolderPlaceholder'),
      ('reviews', 'privata.jpg');
  `);
  // Il fornitore finto: SOLO l'indirizzo pubblico, e chi manda una chiave e' respinto (la strada
  // senza chiave non deve mandarne nessuna).
  server = createServer((req, res) => {
    const chiave = Boolean(req.headers.authorization || req.headers.apikey);
    richieste.push({ url: req.url ?? '', chiave });
    const m = /^\/storage\/v1\/object\/public\/products\/(.+)$/.exec(req.url ?? '');
    const nome = m ? m[1].split('/').map(decodeURIComponent).join('/') : '';
    if (chiave || req.method !== 'GET' || !(nome in FILE)) {
      res.writeHead(chiave ? 401 : 404);
      res.end();
      return;
    }
    res.writeHead(200);
    res.end(FILE[nome]);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const indirizzo = server.address();
  base = `http://127.0.0.1:${typeof indirizzo === 'object' && indirizzo ? indirizzo.port : 0}`;
});

afterAll(() => {
  server?.close();
  pg?.ferma();
  for (const c of cartelle) rmSync(c, { recursive: true, force: true });
});

function cartella(): string {
  const c = mkdtempSync(join(tmpdir(), 'onda3-r01-foto-'));
  cartelle.push(c);
  return c;
}

function tuttiIFile(radice: string, dentro = ''): string[] {
  const out: string[] = [];
  for (const n of readdirSync(join(radice, dentro))) {
    const rel = dentro ? `${dentro}/${n}` : n;
    if (statSync(join(radice, rel)).isDirectory()) out.push(...tuttiIFile(radice, rel));
    else out.push(rel);
  }
  return out.sort();
}

describe('R01-006 · ① l’elenco delle foto dal database, senza chiave', () => {
  it('legge i nomi veri (spazi, accenti, cartelle) e salta il segnaposto delle cartelle vuote', () => {
    expect(elencaDalDatabase({ dbUrl: pg.url, secchio: 'products' }).sort()).toEqual(Object.keys(FILE).sort());
  });

  it('un secchio PRIVATO nel database si ferma con un errore che dice cosa serve', () => {
    expect(() => elencaDalDatabase({ dbUrl: pg.url, secchio: 'reviews' })).toThrow(/NON e' pubblico.*SUPABASE_SERVICE_ROLE_KEY/);
  });

  it('un secchio che nel database non esiste si ferma, non diventa una copia vuota', () => {
    expect(() => elencaDalDatabase({ dbUrl: pg.url, secchio: 'stories' })).toThrow(/non esiste nel database/);
  });

  it('l’indirizzo del progetto si ricava anche dalla connessione diretta', () => {
    expect(indirizzoDalDb('postgresql://postgres:pw@db.abcd1234.supabase.co:5432/postgres')).toBe('https://abcd1234.supabase.co');
    expect(indirizzoDalDb('postgresql://postgres.abcd1234:pw@aws-0-eu-central-1.pooler.supabase.com:5432/postgres')).toBe('https://abcd1234.supabase.co');
    expect(indirizzoDalDb('postgresql://postgres@/postgres?host=/tmp/x')).toBeNull();
  });

  it('copiaFoto senza chiave scarica dagli indirizzi pubblici e non manda nessuna chiave', async () => {
    richieste.length = 0;
    const dove = cartella();
    // Nelle prove dentro il processo la rete e' chiusa (tests/setup): il fornitore finto risponde
    // da qui con le stesse regole del server HTTP, che serve solo lo script lanciato da riga di comando.
    const fetchFn = (async (url: string, init?: { headers?: Record<string, string> }) => {
      const u = new URL(url);
      const chiave = Boolean(init?.headers?.Authorization || init?.headers?.apikey);
      richieste.push({ url: u.pathname, chiave });
      const m = /^\/storage\/v1\/object\/public\/products\/(.+)$/.exec(u.pathname);
      const nome = m ? m[1].split('/').map(decodeURIComponent).join('/') : '';
      if (chiave || !(nome in FILE)) return new Response(null, { status: chiave ? 401 : 404 });
      return new Response(FILE[nome], { status: 200 });
    }) as unknown as typeof fetch;
    const esito = await copiaFoto({ base, dbUrl: pg.url, secchi: ['products'], cartella: dove, scrivi: () => {}, fetchFn });
    expect(esito.file).toBe(3);
    expect(esito.spariti).toEqual([]);
    expect(tuttiIFile(dove)).toEqual(Object.keys(FILE).map((n) => `products/${n}`).sort());
    expect(readFileSync(join(dove, 'products', 'negozio-1', 'sotto', 'caffè è buono.png'), 'utf8')).toBe('caffe');
    expect(richieste.length).toBe(3);
    expect(richieste.every((r) => !r.chiave && r.url.startsWith('/storage/v1/object/public/products/'))).toBe(true);
  });
});

function lancia(env: Record<string, string>, dove: string) {
  return new Promise<{ uscita: number | null; testo: string }>((ok) => {
    const figlio = spawn('node', ['scripts/copia-foto.mjs', dove], {
      env: { PATH: process.env.PATH ?? '', HOME: tmpdir(), ...env } as unknown as NodeJS.ProcessEnv,
    });
    let testo = '';
    figlio.stdout.on('data', (d) => (testo += d));
    figlio.stderr.on('data', (d) => (testo += d));
    figlio.on('close', (uscita) => ok({ uscita, testo }));
  });
}

describe('R01-006 · ② lo script vero, come lo lancia la copia notturna', () => {
  it('senza la chiave di servizio ma con SUPABASE_DB_URL: copia le foto e lo dice', async () => {
    const dove = cartella();
    const r = await lancia({ FOTO_CHIAVE_SERVIZIO: '', SUPABASE_DB_URL: pg.url, SUPABASE_URL: base, FOTO_SECCHI: 'products' }, dove);
    expect(r.uscita, r.testo).toBe(0);
    expect(r.testo).toMatch(/strada: senza chiave/);
    expect(r.testo).toMatch(/esito-file-foto: copiati 3 file/);
    expect(tuttiIFile(dove)).toHaveLength(3);
  });

  it('con un secchio privato nell’elenco, senza chiave: rosso (uscita 1) e il motivo, mai un verde a meta’', async () => {
    const dove = cartella();
    // «reviews» e' pubblico per le regole del codice ma privato nel database finto: e' il caso
    // in cui la strada senza chiave deve fermarsi.
    const r = await lancia({ FOTO_CHIAVE_SERVIZIO: '', SUPABASE_DB_URL: pg.url, SUPABASE_URL: base, FOTO_SECCHI: 'products reviews' }, dove);
    expect(r.uscita, r.testo).toBe(1);
    expect(r.testo).toMatch(/esito-file-foto: fallita — il secchio reviews nel database NON e' pubblico/);
  });
});

describe('R01-006 · ③ senza chiave e senza riga del database resta «non configurata»', () => {
  it('uscita 3 e il messaggio dice che mancano tutte e due', async () => {
    const r = await lancia({ FOTO_CHIAVE_SERVIZIO: '', SUPABASE_URL: base }, cartella());
    expect(r.uscita, r.testo).toBe(3);
    expect(r.testo).toMatch(/esito-file-foto: non-configurato — manca la chiave di servizio .* e manca anche la riga del database/);
  });
});
