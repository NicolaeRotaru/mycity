import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { interpola, lavoroDiRilascio, type PassoYaml } from './_condizioni-github';

/**
 * Onda 3, R01 — attrezzi comuni alle prove del rilascio dopo la CI.
 *
 * Un passo del file vero si ESEGUE: le variabili del suo `env:` si calcolano dal contesto
 * (`secrets`, `vars`, `github`, `steps`) come fa GitHub, e il suo script gira in bash con
 * `GITHUB_OUTPUT` e `GITHUB_STEP_SUMMARY` veri. Nessuna chiamata verso fuori: i passi provati
 * qui (le chiavi, il verdetto) non ne fanno.
 */

export function passoDelRilascio(nome: string): PassoYaml {
  const p = (lavoroDiRilascio().steps ?? []).find((s) => s.name === nome);
  if (!p) throw new Error(`Nel lavoro di rilascio non c'e' il passo «${nome}»`);
  return p;
}

export type EsitoPasso = { uscita: number; output: Record<string, string>; riepilogo: string; log: string };

export function eseguiPasso(
  nome: string,
  contesto: Record<string, unknown>,
  opzioni: { cwd?: string; riepilogo?: string; ambiente?: Record<string, string> } = {},
): EsitoPasso {
  const p = passoDelRilascio(nome);
  if (!p.run) throw new Error(`Il passo «${nome}» non ha uno script`);
  const fuori = mkdtempSync(join(tmpdir(), 'onda3-r01-'));
  try {
    const output = join(fuori, 'output.txt');
    const sommario = opzioni.riepilogo ?? join(fuori, 'riepilogo.md');
    writeFileSync(output, '');
    if (!opzioni.riepilogo) writeFileSync(sommario, '');
    const daFile: Record<string, string> = {};
    for (const [k, v] of Object.entries(p.env ?? {})) daFile[k] = interpola(v, contesto);
    const r = spawnSync('bash', ['-e', '-c', p.run], {
      cwd: opzioni.cwd ?? process.cwd(),
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH ?? '',
        HOME: tmpdir(),
        ...daFile,
        ...(opzioni.ambiente ?? {}),
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: sommario,
      } as unknown as NodeJS.ProcessEnv,
    });
    const uscite: Record<string, string> = {};
    for (const riga of readFileSync(output, 'utf8').split('\n')) {
      if (riga.includes('=')) uscite[riga.slice(0, riga.indexOf('='))] = riga.slice(riga.indexOf('=') + 1);
    }
    return { uscita: r.status ?? -1, output: uscite, riepilogo: readFileSync(sommario, 'utf8'), log: `${r.stdout}\n${r.stderr}` };
  } finally {
    rmSync(fuori, { recursive: true, force: true });
  }
}

export const CHIAVI_DI_VERCEL = { VERCEL_TOKEN: 'finto-token', VERCEL_ORG_ID: 'finta-org', VERCEL_PROJECT_ID: 'finto-progetto' };
export const SENZA_CHIAVI = { VERCEL_TOKEN: '', VERCEL_ORG_ID: '', VERCEL_PROJECT_ID: '' };
