import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

/**
 * LE DUE PROVE DEL BANCO SQL DEL PULSANTE «GENERA IL MIO SITO» GIRANO NELLA CI — settimo collaudo (A-m3), 10/12/2026.
 *
 * Il sesto giro ha scritto due prove che nessuno lanciava:
 *  · la 999zt si riapplica sopra la sua prima versione di prova (la colonna `nome_richiesto` che mancava);
 *  · in CI la prova dei due clic insieme, senza dblink, è rossa invece di dire «SALTATA» ed essere verde.
 * Un controllo che nessuno lancia non è una rete. Qui: il lavoro dei controlli sul database della CI le lancia, dopo
 * la ricostruzione e i controlli dei permessi (run.sh), col Postgres del lavoro, e non si spengono da sole.
 *
 * Ottavo collaudo (A7b, A7c): la versione di prima guardava solo che la riga «contenesse» il comando. Restavano verdi
 * `… || true` (il passo non fallisce mai), `echo bash …` (il comando si stampa e non gira) e un `if:` che salta il
 * passo. Adesso la riga è esattamente il comando, il passo non ha altre chiavi, e né il lavoro né il file intero
 * hanno un modo per saltarlo o per non fallire.
 */

const yaml = createRequire(import.meta.url)('js-yaml') as { load: (testo: string) => unknown };
type Passo = { name?: string; run?: unknown } & Record<string, unknown>;
type Lavoro = { steps?: Passo[] } & Record<string, unknown>;
type Flusso = { on?: unknown; defaults?: unknown; jobs: Record<string, Lavoro> } & Record<string, unknown>;

/** Ogni prova e il suo comando, parola per parola: un database suo, per non pestare mycity_ci degli altri passi. */
const PROVE: Array<[string, string]> = [
  ['tests/sql/harness/999zt-si-riapplica-sopra-la-prima-prova.sh', 'bash tests/sql/harness/999zt-si-riapplica-sopra-la-prima-prova.sh mycity_999zt_ci'],
  ['tests/sql/harness/la-prova-dei-due-clic-non-si-salta-in-ci.sh', 'bash tests/sql/harness/la-prova-dei-due-clic-non-si-salta-in-ci.sh postgres'],
];

/** Le controprove della regola qui sotto: ogni modo di spegnere il passo deve farla fallire. */
function passoGiusto(passo: Passo | undefined, comando: string): string | null {
  if (!passo) return 'nessun passo';
  const chiavi = Object.keys(passo).sort();
  if (chiavi.join(',') !== 'name,run') return `il passo ha chiavi in più: ${chiavi.join(', ')}`;
  if (typeof passo.run !== 'string' || passo.run.trim() !== comando) return `la riga è «${String(passo.run).trim()}», non il comando`;
  return null;
}

describe('settimo collaudo (A-m3): le prove del pulsante nel lavoro dei controlli sul database', () => {
  const ci = yaml.load(readFileSync('.github/workflows/ci.yml', 'utf8')) as Flusso;
  const lavoro = ci.jobs['rls-locale'];
  const passi = lavoro?.steps ?? [];
  const dopoRun = passi.findIndex((p) => typeof p.run === 'string' && p.run.trim() === 'bash tests/sql/harness/run.sh mycity_ci');

  it('il lavoro rls-locale gira sempre: nessun if, nessun continue-on-error, nessuna shell cambiata', () => {
    expect(lavoro, 'il lavoro rls-locale non c’è più').toBeDefined();
    expect(lavoro.if, 'un if sul lavoro può saltarlo').toBeUndefined();
    expect(lavoro['continue-on-error'], 'continue-on-error sul lavoro lo lascia verde anche rosso').toBeUndefined();
    expect(lavoro.defaults, 'una shell cambiata per il lavoro può non lanciare niente').toBeUndefined();
    expect(ci.defaults, 'una shell cambiata per tutto il file può non lanciare niente').toBeUndefined();
    // Il lavoro parte a ogni push e a ogni richiesta di unione.
    expect(Object.keys((ci.on ?? ci[true as unknown as string]) as Record<string, unknown>)).toEqual(expect.arrayContaining(['push', 'pull_request']));
    expect(dopoRun, 'controprova: run.sh è nel lavoro').toBeGreaterThanOrEqual(0);
  });

  it.each(PROVE)('%s esiste e gira dopo run.sh, col comando esatto, senza modi di saltarlo o di non fallire', (script, comando) => {
    expect(existsSync(script)).toBe(true);
    const tutti = passi.map((p, i) => [p, i] as const).filter(([p]) => typeof p.run === 'string' && p.run.includes(script));
    expect(tutti.length, `${script} compare in ${tutti.length} passi`).toBe(1);
    const [passo, i] = tutti[0];
    expect(i, 'gira dopo run.sh').toBeGreaterThan(dopoRun);
    expect(passoGiusto(passo, comando)).toBeNull();
    // In nessun altro lavoro: una copia altrove potrebbe far credere che giri qui.
    const altrove = Object.entries(ci.jobs).filter(([nome, l]) => nome !== 'rls-locale' && (l.steps ?? []).some((p) => typeof p.run === 'string' && p.run.includes(script)));
    expect(altrove.map(([nome]) => nome)).toEqual([]);
  });

  it('controprova: la regola boccia ogni modo di spegnere il passo', () => {
    const [, comando] = PROVE[1];
    const giusto = { name: 'La prova', run: comando };
    expect(passoGiusto(giusto, comando)).toBeNull();
    expect(passoGiusto({ ...giusto, run: `${comando} || true` }, comando)).not.toBeNull();
    expect(passoGiusto({ ...giusto, run: `echo ${comando}` }, comando)).not.toBeNull();
    expect(passoGiusto({ ...giusto, run: `${comando}; exit 0` }, comando)).not.toBeNull();
    expect(passoGiusto({ ...giusto, if: 'false' }, comando)).not.toBeNull();
    expect(passoGiusto({ ...giusto, 'continue-on-error': true }, comando)).not.toBeNull();
    expect(passoGiusto({ ...giusto, env: { PGHOST: 'altrove' } }, comando)).not.toBeNull();
    expect(passoGiusto({ ...giusto, shell: 'true {0}' }, comando)).not.toBeNull();
    expect(passoGiusto({ ...giusto, 'working-directory': 'altrove' }, comando)).not.toBeNull();
  });
});
