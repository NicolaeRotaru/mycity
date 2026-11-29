import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

/**
 * 28/11/2026 (onda3, cucitura B) — R07-012: LA PROVA DEL PROGETTO NUOVO GIRA NELLA CI.
 *
 * Su un progetto Supabase nuovo le migrazioni girano ma i visitatori non leggono quasi niente se
 * i permessi non sono scritti nelle migrazioni (la 425 li ha scritti). L'impalcatura delle prove
 * riproduce il permesso di partenza di una volta, quindi `tests/sql/harness/run.sh` non se ne
 * accorgerebbe se una migrazione nuova dimenticasse i suoi GRANT. R07 ha scritto lo script che lo
 * vede (database come un progetto nuovo contro quello di sempre), ma nessuno lo lanciava: un
 * controllo che nessuno lancia non è una rete. Qui: il lavoro dei controlli sul database della CI
 * lo lancia, dopo la ricostruzione e i controlli dei permessi, con le stesse variabili di Postgres.
 */

const yaml = createRequire(import.meta.url)('js-yaml') as { load: (testo: string) => unknown };
const SCRIPT = 'tests/sql/harness/onda3-r07-su-un-progetto-nuovo-il-catalogo-si-legge.sh';

type Passo = { name?: string; run?: string; env?: Record<string, string> };
type Lavoro = { env?: Record<string, string>; steps?: Passo[]; services?: Record<string, unknown> };

describe('onda3 cucitura R07-012 · la prova del progetto nuovo è nella CI', () => {
  const ci = yaml.load(readFileSync('.github/workflows/ci.yml', 'utf8')) as { jobs: Record<string, Lavoro> };
  const lavoro = ci.jobs['rls-locale'];

  it('lo script esiste', () => {
    expect(existsSync(SCRIPT)).toBe(true);
  });

  it('il lavoro dei controlli sul database lo lancia, dopo run.sh, col Postgres del lavoro', () => {
    expect(lavoro, 'il lavoro rls-locale non c’è più').toBeDefined();
    const passi = lavoro.steps ?? [];
    const i = passi.findIndex((p) => typeof p.run === 'string' && p.run.includes(`bash ${SCRIPT}`));
    expect(i, 'nessun passo lancia lo script del progetto nuovo').toBeGreaterThanOrEqual(0);
    const dopo = passi.findIndex((p) => typeof p.run === 'string' && /bash tests\/sql\/harness\/run\.sh\b/.test(p.run));
    expect(dopo).toBeGreaterThanOrEqual(0);
    expect(i, 'lo script deve girare dopo la ricostruzione e i controlli dei permessi').toBeGreaterThan(dopo);
    // Le variabili di Postgres sono quelle del lavoro (il servizio postgres), non tolte dal passo.
    expect(lavoro.env?.PGHOST).toBe('localhost');
    expect(lavoro.env?.PGUSER).toBe('postgres');
    expect(passi[i].env?.PGHOST).toBeUndefined();
    // Un nome di database suo, per non pestare mycity_ci degli altri passi.
    expect(passi[i].run).toMatch(new RegExp(`${SCRIPT.replace(/\./g, '\\.')} \\w+`));
    expect(passi[i].run).not.toMatch(/mycity_ci\b/);
    // Non si spegne da sola: niente continue-on-error.
    expect((passi[i] as Record<string, unknown>)['continue-on-error']).toBeUndefined();
  });
});
