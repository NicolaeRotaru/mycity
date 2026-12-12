/**
 * «Il cancello di main conta come passate le prove nel browser col database di prova anche quando non
 * ne ha girata nessuna».
 *
 * Il lavoro «E2E smoke (Playwright)» (e2e-tests), quando mancano SUPABASE_TEST_URL e
 * SUPABASE_TEST_ANON_KEY, salta build e prove ed esce verde. Non dichiarava `viste`, e il cancello
 * «Main» lo contava ✅ fra i passati.
 *
 * Qui si leggono e si ESEGUONO i passi veri di ci.yml, come farebbe GitHub:
 *  ① il passo «Check E2E secrets» senza segreti, poi le uscite che il lavoro dichiara (ogni
 *    `${{ steps.<id>.outputs.<nome> }}` risolto eseguendo il passo <id> con il suo env);
 *  ② il cancello «Main» con quelle uscite: il lavoro verde a vuoto non conta fra i passati;
 *  ③ con i segreti e un JSON di Playwright, le prove girate si contano e il lavoro conta.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type Passo = { name?: string; id?: string; if?: unknown; run?: string; env?: Record<string, unknown> };
type Lavoro = { name?: string; needs?: string[] | string; outputs?: Record<string, string>; steps?: Passo[] };

const yaml = createRequire(import.meta.url)('js-yaml') as { load: (t: string) => unknown };
const lavori = () => (yaml.load(readFileSync('.github/workflows/ci.yml', 'utf8')) as { jobs: Record<string, Lavoro> }).jobs;

const cartelle: string[] = [];
afterAll(() => {
  for (const c of cartelle) rmSync(c, { recursive: true, force: true });
});
function cartella(): string {
  const c = mkdtempSync(join(tmpdir(), 'r09-e2e-viste-'));
  cartelle.push(c);
  return c;
}

/** Le uscite di un passo, lette dal file GITHUB_OUTPUT che il passo ha scritto. */
function leggiUscite(file: string): Record<string, string> {
  const uscite: Record<string, string> = {};
  if (!existsSync(file)) return uscite;
  for (const riga of readFileSync(file, 'utf8').split('\n')) {
    if (riga.includes('=')) uscite[riga.slice(0, riga.indexOf('='))] = riga.slice(riga.indexOf('=') + 1);
  }
  return uscite;
}

/** Sostituisce le espressioni che il test conosce: segreti, e uscite dei passi gia' eseguiti. */
function espandi(valore: unknown, segreti: Record<string, string>, passi: Record<string, Record<string, string>>): string {
  return String(valore ?? '').replace(/\$\{\{\s*([^}]+?)\s*\}\}/g, (_, e: string) => {
    const s = e.match(/^secrets\.(\w+)$/);
    if (s) return segreti[s[1]] ?? '';
    const p = e.match(/^steps\.([\w-]+)\.outputs\.([\w-]+)$/);
    if (p) return passi[p[1]]?.[p[2]] ?? '';
    return '';
  });
}

/**
 * Esegue il lavoro e2e-tests come lo vede il cancello: il passo dei segreti, poi i passi che
 * producono le uscite dichiarate dal lavoro. Restituisce l'oggetto `outputs` che GitHub passa a `needs`.
 */
function usciteDelLavoro(segreti: Record<string, string>, jsonPlaywright: string | null) {
  const lavoro = lavori()['e2e-tests'];
  const dove = cartella();
  if (jsonPlaywright !== null) writeFileSync(join(dove, 'risultati-e2e.json'), jsonPlaywright);
  const passi: Record<string, Record<string, string>> = {};
  const esegui = (passo: Passo) => {
    const out = join(dove, `uscite-${passo.id}.txt`);
    writeFileSync(out, '');
    const env: Record<string, string> = { PATH: process.env.PATH ?? '', GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: join(dove, 'riepilogo.md') };
    for (const [k, v] of Object.entries(passo.env ?? {})) env[k] = espandi(v, segreti, passi);
    const r = spawnSync('bash', ['-e', '-c', passo.run ?? ''], { cwd: dove, encoding: 'utf8', env: env as unknown as NodeJS.ProcessEnv });
    passi[String(passo.id)] = leggiUscite(out);
    return r.status ?? -1;
  };
  const segretiPasso = (lavoro.steps ?? []).find((p) => p.id === 'e2e');
  const uscitaSegreti = segretiPasso ? esegui(segretiPasso) : -1;
  const outputs: Record<string, string> = {};
  for (const [nome, espr] of Object.entries(lavoro.outputs ?? {})) {
    const m = String(espr).match(/steps\.([\w-]+)\.outputs\.([\w-]+)/);
    const passo = m ? (lavoro.steps ?? []).find((p) => p.id === m[1]) : undefined;
    if (passo && !(passo.id! in passi)) esegui(passo);
    outputs[nome] = espandi(espr, segreti, passi);
  }
  return { uscitaSegreti, abilitate: passi.e2e?.enabled, outputs };
}

/** Lo script vero del cancello «Main», con ESITI scritto come `toJSON(needs)`. */
function cancello(esiti: Record<string, { result: string; outputs?: Record<string, string> }>) {
  const main = Object.values(lavori()).find((l) => l.name === 'Main');
  const passo = (main?.steps ?? []).find((p) => typeof p.run === 'string');
  const dove = cartella();
  writeFileSync(join(dove, 'riepilogo.md'), '');
  const ESITI = JSON.stringify(Object.fromEntries(Object.entries(esiti).map(([k, v]) => [k, { result: v.result, outputs: v.outputs ?? {} }])));
  const r = spawnSync('bash', ['-e', '-c', passo?.run ?? 'exit 99'], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '', ESITI, GITHUB_STEP_SUMMARY: join(dove, 'riepilogo.md') } as unknown as NodeJS.ProcessEnv,
  });
  return { uscita: r.status ?? -1, log: `${r.stdout}\n${r.stderr}` };
}

function tuttiVerdiCon(e2e: { result: string; outputs?: Record<string, string> }) {
  const main = Object.values(lavori()).find((l) => l.name === 'Main')!;
  const aspettati = Array.isArray(main.needs) ? main.needs : [String(main.needs)];
  const esiti: Record<string, { result: string; outputs?: Record<string, string> }> = {};
  for (const id of aspettati) esiti[id] = { result: 'success' };
  esiti['e2e-tests'] = e2e;
  return esiti;
}

const SEGRETI_DI_PROVA = { SUPABASE_TEST_URL: 'https://progettoprova.supabase.co', SUPABASE_TEST_ANON_KEY: 'chiave-finta' };

function rapporto(stati: string[]): string {
  const specs = stati.map((status, i) => ({ title: `prova ${i}`, tests: [{ status }] }));
  return JSON.stringify({ suites: [{ title: '01-home.spec.ts', specs: [], suites: [{ title: 'la home', specs }] }] });
}

describe('e2e-tests senza i segreti di prova: verde, ma il cancello non lo conta', () => {
  it('senza segreti il lavoro dichiara zero prove girate', () => {
    const r = usciteDelLavoro({}, null);
    expect(r.uscitaSegreti).toBe(0);
    expect(r.abilitate).toBe('false');
    expect(r.outputs.viste).toBe('0');
  });

  it('il cancello «Main» lo scrive «verde ma nessuna prova girata» e non lo mette fra i passati', () => {
    const { outputs } = usciteDelLavoro({}, null);
    const r = cancello(tuttiVerdiCon({ result: 'success', outputs }));
    expect(r.uscita, r.log).toBe(0);
    expect(r.log).toMatch(/⏭️ {2}e2e-tests: verde ma nessuna prova girata, non conta/);
    expect(r.log).not.toMatch(/✅ e2e-tests/);
    const totale = Object.keys(tuttiVerdiCon({ result: 'success' })).length;
    expect(r.log).toContain(`Via libera: ${totale - 1} controlli passati.`);
  });
});

describe('e2e-tests con i segreti di prova: le prove girate si contano', () => {
  it('passate, cadute e instabili contano; le saltate no', () => {
    const r = usciteDelLavoro(SEGRETI_DI_PROVA, rapporto(['expected', 'expected', 'skipped', 'flaky', 'unexpected']));
    expect(r.abilitate).toBe('true');
    expect(r.outputs.viste).toBe('4');
    const g = cancello(tuttiVerdiCon({ result: 'success', outputs: r.outputs }));
    expect(g.uscita, g.log).toBe(0);
    expect(g.log).toMatch(/✅ e2e-tests/);
  });

  it('tutto saltato, o nessun JSON di Playwright: zero, mai un numero inventato', () => {
    expect(usciteDelLavoro(SEGRETI_DI_PROVA, rapporto(['skipped', 'skipped'])).outputs.viste).toBe('0');
    expect(usciteDelLavoro(SEGRETI_DI_PROVA, null).outputs.viste).toBe('0');
    expect(usciteDelLavoro(SEGRETI_DI_PROVA, '{non è json').outputs.viste).toBe('0');
  });

  it('il passo che conta gira sempre, e le prove scrivono il JSON che lui legge', () => {
    const passi = lavori()['e2e-tests'].steps ?? [];
    expect(String(passi.find((p) => p.id === 'viste')?.if)).toMatch(/always\(\)/);
    const prove = passi.find((p) => /npm run test:e2e/.test(p.run ?? ''));
    expect(prove?.env?.PLAYWRIGHT_JSON_OUTPUT_NAME).toBe('risultati-e2e.json');
    expect(prove?.run).toMatch(/--reporter=[\w,]*\bjson\b/);
  });
});

describe('il cancello è prudente: «viste» di e2e-tests che manca, vuota o non numerica vale zero', () => {
  for (const outputs of [{}, { viste: '' }, { viste: 'tante' }, { viste: '-' }] as Record<string, string>[]) {
    it(`con outputs ${JSON.stringify(outputs)} il lavoro verde non conta fra i passati`, () => {
      const r = cancello(tuttiVerdiCon({ result: 'success', outputs }));
      expect(r.uscita, r.log).toBe(0);
      expect(r.log).toMatch(/⏭️ {2}e2e-tests: verde ma nessuna prova girata, non conta/);
      expect(r.log).not.toMatch(/✅ e2e-tests/);
      const totale = Object.keys(tuttiVerdiCon({ result: 'success' })).length;
      expect(r.log).toContain(`Via libera: ${totale - 1} controlli passati.`);
    });
  }
});
