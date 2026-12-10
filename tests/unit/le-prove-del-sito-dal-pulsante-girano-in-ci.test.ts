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
 */

const yaml = createRequire(import.meta.url)('js-yaml') as { load: (testo: string) => unknown };
type Passo = { name?: string; run?: string; env?: Record<string, string> } & Record<string, unknown>;
type Lavoro = { env?: Record<string, string>; steps?: Passo[] };

const PROVE = [
  'tests/sql/harness/999zt-si-riapplica-sopra-la-prima-prova.sh',
  'tests/sql/harness/la-prova-dei-due-clic-non-si-salta-in-ci.sh',
];

describe('settimo collaudo (A-m3): le prove del pulsante nel lavoro dei controlli sul database', () => {
  const ci = yaml.load(readFileSync('.github/workflows/ci.yml', 'utf8')) as { jobs: Record<string, Lavoro> };
  const lavoro = ci.jobs['rls-locale'];
  const passi = lavoro?.steps ?? [];
  const dopoRun = passi.findIndex((p) => typeof p.run === 'string' && /bash tests\/sql\/harness\/run\.sh\b/.test(p.run));

  it.each(PROVE)('%s esiste, gira dopo run.sh, col Postgres del lavoro, e non si spegne da sola', (script) => {
    expect(existsSync(script)).toBe(true);
    expect(lavoro, 'il lavoro rls-locale non c’è più').toBeDefined();
    expect(dopoRun, 'controprova: run.sh è nel lavoro').toBeGreaterThanOrEqual(0);
    const i = passi.findIndex((p) => typeof p.run === 'string' && p.run.includes(`bash ${script}`));
    expect(i, `nessun passo lancia ${script}`).toBeGreaterThan(dopoRun);
    expect(passi[i].env?.PGHOST).toBeUndefined();
    expect(passi[i]['continue-on-error']).toBeUndefined();
    // Un database suo, per non pestare mycity_ci degli altri passi.
    expect(passi[i].run).not.toMatch(/mycity_ci\b/);
  });
});
