/**
 * Onda 3 · R01-004 — «Le tre prove automatiche dell'acquisto vero sono vuote: passano in tre millesimi
 * senza aprire niente».
 *
 * I corpi vuoti non ci sono piu' (le prove chiamano le rotte vere e rileggono l'ordine; la guardia e'
 * tests/unit/le-prove-della-cassa-non-passano-senza-aver-guardato.test.ts). Restava il verde a vuoto un
 * piano sopra: con E2E_DATI_DI_PROVA = 1 e senza le chiavi Stripe di prova le tre prove dei soldi si
 * saltano, Playwright esce 0, il lavoro «La cassa vera» e' verde e il cancello «Main» lo contava ✅
 * come un acquisto visto. Mai rosso per una chiave che manca (e' giusto): ma va detto, e un verde che
 * non ha girato niente non si conta.
 *
 * Qui si ESEGUONO gli script veri di ci.yml:
 *  ① il passo «Dichiara cosa ha visto la cassa vera», su un JSON di Playwright finto: conta `viste` e
 *    `acquisti` e lo scrive nel riepilogo;
 *  ② il cancello «Main», con ESITI scritto come `toJSON(needs)`: zero viste non conta, zero acquisti e'
 *    un avviso, il lavoro spento e' una nota col motivo; il rosso resta rosso.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type Passo = { name?: string; id?: string; if?: unknown; run?: string; env?: Record<string, unknown> };
type Lavoro = { name?: string; if?: unknown; needs?: string[] | string; outputs?: Record<string, string>; steps?: Passo[] };

const yaml = createRequire(import.meta.url)('js-yaml') as { load: (t: string) => unknown };
const lavori = () => (yaml.load(readFileSync('.github/workflows/ci.yml', 'utf8')) as { jobs: Record<string, Lavoro> }).jobs;

const cartelle: string[] = [];
afterAll(() => {
  for (const c of cartelle) rmSync(c, { recursive: true, force: true });
});
function cartella(): string {
  const c = mkdtempSync(join(tmpdir(), 'onda3-r01-cassa-'));
  cartelle.push(c);
  return c;
}

const CASSA_DISEGNATA = 'la cassa disegna il modulo con la merce riletta dal database';
const CONTRASSEGNO = "contrassegno: l'ordine nasce e il negozio lo vede";
const RIMBORSO = 'rifiuto del negozio su un ordine pagato: il rimborso esiste';
const BONIFICO = 'consegna completata: il bonifico al negozio parte';

/** Il JSON di Playwright come lo scrive il reporter `json`: suite annidate, una spec per prova. */
function rapporto(esiti: Record<string, 'expected' | 'unexpected' | 'flaky' | 'skipped'>): string {
  const specs = Object.entries(esiti).map(([title, status]) => ({
    title,
    tests: [{ status, annotations: status === 'skipped' ? [{ type: 'skip', description: 'manca la chiave Stripe di prova' }] : [] }],
  }));
  return JSON.stringify({ suites: [{ title: '12-la-cassa.spec.ts', specs: [], suites: [{ title: "l'ordine che nasce davvero", specs }] }] });
}

function dichiara(json: string | null) {
  const passo = (lavori()['e2e-cassa-vera'].steps ?? []).find((p) => p.name === 'Dichiara cosa ha visto la cassa vera');
  if (!passo?.run) throw new Error('manca il passo «Dichiara cosa ha visto la cassa vera»');
  const dove = cartella();
  if (json !== null) writeFileSync(join(dove, 'risultati-cassa-vera.json'), json);
  writeFileSync(join(dove, 'riepilogo.md'), '');
  writeFileSync(join(dove, 'output.txt'), '');
  const r = spawnSync('bash', ['-e', '-c', passo.run], {
    cwd: dove,
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '', GITHUB_STEP_SUMMARY: join(dove, 'riepilogo.md'), GITHUB_OUTPUT: join(dove, 'output.txt') } as unknown as NodeJS.ProcessEnv,
  });
  const output: Record<string, string> = {};
  for (const riga of readFileSync(join(dove, 'output.txt'), 'utf8').split('\n')) if (riga.includes('=')) output[riga.split('=')[0]] = riga.slice(riga.indexOf('=') + 1);
  return { uscita: r.status ?? -1, output, riepilogo: readFileSync(join(dove, 'riepilogo.md'), 'utf8'), log: `${r.stdout}\n${r.stderr}` };
}

describe('R01-004 · ① la cassa vera dichiara quante prove ha girato davvero', () => {
  it('il lavoro espone `viste` e `acquisti` dal passo del riepilogo, che gira sempre', () => {
    const l = lavori()['e2e-cassa-vera'];
    expect(l.outputs).toEqual({ viste: '${{ steps.visto.outputs.viste }}', acquisti: '${{ steps.visto.outputs.acquisti }}' });
    const passo = (l.steps ?? []).find((p) => p.id === 'visto');
    expect(passo?.name).toBe('Dichiara cosa ha visto la cassa vera');
    expect(String(passo?.if)).toMatch(/always\(\)/);
  });

  it('variabile accesa ma senza chiavi Stripe: la cassa disegnata gira, le tre dei soldi no → viste 1, acquisti 0, e lo dice', () => {
    const r = dichiara(rapporto({ [CASSA_DISEGNATA]: 'expected', [CONTRASSEGNO]: 'skipped', [RIMBORSO]: 'skipped', [BONIFICO]: 'skipped' }));
    expect(r.uscita, r.log).toBe(0);
    expect(r.output).toEqual({ viste: '1', acquisti: '0' });
    expect(r.riepilogo).toMatch(/In questo giro l'acquisto vero non e' provato/);
    expect(r.riepilogo).toMatch(/⏭️ saltata: manca la chiave Stripe di prova/);
  });

  it('tutto saltato → viste 0', () => {
    const r = dichiara(rapporto({ [CASSA_DISEGNATA]: 'skipped', [CONTRASSEGNO]: 'skipped', [RIMBORSO]: 'skipped', [BONIFICO]: 'skipped' }));
    expect(r.output).toEqual({ viste: '0', acquisti: '0' });
  });

  it('tutte girate (anche una caduta conta come girata) → acquisti 3, e niente avviso', () => {
    const r = dichiara(rapporto({ [CASSA_DISEGNATA]: 'expected', [CONTRASSEGNO]: 'expected', [RIMBORSO]: 'unexpected', [BONIFICO]: 'flaky' }));
    expect(r.output).toEqual({ viste: '4', acquisti: '3' });
    expect(r.riepilogo).not.toMatch(/acquisto vero non e' provato/);
  });

  it('nessun risultato di Playwright → zero e zero, mai un numero inventato', () => {
    const r = dichiara(null);
    expect(r.uscita, r.log).toBe(0);
    expect(r.output).toEqual({ viste: '0', acquisti: '0' });
    expect(r.riepilogo).toMatch(/NON girate/);
  });
});

/** Lo script vero del cancello «Main». */
function cancello(esiti: Record<string, { result: string; outputs?: Record<string, string> }>) {
  const main = Object.values(lavori()).find((l) => l.name === 'Main');
  const passo = (main?.steps ?? []).find((p) => typeof p.run === 'string');
  if (!passo?.run) throw new Error('manca lo script del cancello «Main»');
  const dove = cartella();
  writeFileSync(join(dove, 'riepilogo.md'), '');
  const ESITI = JSON.stringify(Object.fromEntries(Object.entries(esiti).map(([k, v]) => [k, { result: v.result, outputs: v.outputs ?? {} }])));
  const r = spawnSync('bash', ['-e', '-c', passo.run], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '', ESITI, GITHUB_STEP_SUMMARY: join(dove, 'riepilogo.md') } as unknown as NodeJS.ProcessEnv,
  });
  return { uscita: r.status ?? -1, log: `${r.stdout}\n${r.stderr}`, riepilogo: readFileSync(join(dove, 'riepilogo.md'), 'utf8') };
}

function tuttiVerdi(cassa: { result: string; outputs?: Record<string, string> }) {
  const main = Object.entries(lavori()).find(([, l]) => l.name === 'Main')![1];
  const aspettati = Array.isArray(main.needs) ? main.needs : [String(main.needs)];
  const esiti: Record<string, { result: string; outputs?: Record<string, string> }> = {};
  for (const id of aspettati) esiti[id] = { result: 'success' };
  esiti['e2e-cassa-vera'] = cassa;
  return esiti;
}

describe('R01-004 · ② il cancello «Main» non conta un acquisto che nessuno ha visto', () => {
  it('cassa vera verde con zero prove girate: non conta, avviso che l’acquisto non e’ provato, ma non rosso', () => {
    const r = cancello(tuttiVerdi({ result: 'success', outputs: { viste: '0', acquisti: '0' } }));
    expect(r.uscita, r.log).toBe(0);
    expect(r.log).toMatch(/⏭️ {2}e2e-cassa-vera: verde ma nessuna prova girata, non conta/);
    expect(r.log).not.toMatch(/✅ e2e-cassa-vera/);
    expect(r.log).toMatch(/::warning::La cassa vera e' verde, ma nessuna delle tre prove dell'acquisto vero e' girata/);
    expect(r.riepilogo).toMatch(/l'acquisto non e' provato/);
  });

  it('cassa vera verde con la sola cassa disegnata: conta (ha guardato qualcosa), ma l’avviso sull’acquisto resta', () => {
    const r = cancello(tuttiVerdi({ result: 'success', outputs: { viste: '1', acquisti: '0' } }));
    expect(r.uscita, r.log).toBe(0);
    expect(r.log).toMatch(/✅ e2e-cassa-vera/);
    expect(r.log).toMatch(/::warning::La cassa vera e' verde, ma nessuna delle tre prove dell'acquisto vero e' girata/);
  });

  it('cassa vera con le tre prove girate: lo dice, senza avviso', () => {
    const r = cancello(tuttiVerdi({ result: 'success', outputs: { viste: '4', acquisti: '3' } }));
    expect(r.uscita, r.log).toBe(0);
    expect(r.log).toMatch(/✅ La cassa vera: 3 prove dell'acquisto vero su 3 girate davvero/);
    expect(r.log).not.toMatch(/::warning::La cassa vera/);
  });

  it('cassa vera spenta (variabile mancante): non blocca, e lo dice col motivo', () => {
    const r = cancello(tuttiVerdi({ result: 'skipped' }));
    expect(r.uscita, r.log).toBe(0);
    expect(r.log).toMatch(/::notice::La cassa vera e' spenta \(manca la variabile del repository E2E_DATI_DI_PROVA = 1\)/);
    expect(r.riepilogo).toMatch(/La cassa vera e' spenta/);
  });

  it('cassa vera caduta: il cancello resta chiuso, come prima', () => {
    const r = cancello(tuttiVerdi({ result: 'failure', outputs: { viste: '4', acquisti: '3' } }));
    expect(r.uscita).not.toBe(0);
    expect(r.log).toContain('e2e-cassa-vera (failure)');
  });

  it('se l’unico verde e’ la cassa vera a vuoto, nessuno ha guardato niente: niente via libera', () => {
    const esiti = tuttiVerdi({ result: 'success', outputs: { viste: '0', acquisti: '0' } });
    for (const id of Object.keys(esiti)) if (id !== 'e2e-cassa-vera') esiti[id] = { result: 'skipped' };
    const r = cancello(esiti);
    expect(r.uscita, r.log).not.toBe(0);
  });

  it('un lavoro che non dichiara `viste` si conta come prima', () => {
    const r = cancello(tuttiVerdi({ result: 'success' }));
    expect(r.uscita, r.log).toBe(0);
    expect(r.log).toMatch(/✅ e2e-cassa-vera/);
    expect(r.log).toMatch(/✅ unit-tests/);
  });
});
