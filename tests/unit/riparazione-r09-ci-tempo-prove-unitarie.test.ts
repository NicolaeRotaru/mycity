/**
 * «Le prove unitarie della CI superano il limite di 15 minuti e rendono rosso il controllo «Main» su
 * main».
 *
 * Tempi letti l'11/12/2026 sulle ultime 34 corse di CI su main (dal 2 all'11/12, con
 * `gh api repos/…/actions/runs/<id>/jobs`): il lavoro «Unit tests» dura da 8,8 a 16,1 minuti secondo
 * la macchina, e due corse sono state annullate a 15 minuti senza nessuna prova rossa. Il cancello
 * «Main» le contava come lavoro annullato, quindi rosso.
 *
 * La prova legge ci.yml come YAML: il tetto del lavoro deve stare sopra la corsa piu' lenta vista con
 * un margine di almeno meta' (una macchina lenta non lo deve toccare), ma restare un tetto (una prova
 * appesa si ferma comunque); e il lavoro resta fra quelli che il cancello aspetta.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

type Passo = { name?: string; run?: string; 'timeout-minutes'?: number };
type Lavoro = { name?: string; needs?: string[] | string; 'timeout-minutes'?: number; strategy?: unknown; steps?: Passo[] };

const yaml = createRequire(import.meta.url)('js-yaml') as { load: (t: string) => unknown };
const lavori = (yaml.load(readFileSync('.github/workflows/ci.yml', 'utf8')) as { jobs: Record<string, Lavoro> }).jobs;

/** La corsa piu' lenta vista del lavoro «Unit tests» su main (minuti, dall'inizio alla fine del lavoro). */
const PIU_LENTA_VISTA = 16.1;

describe('il lavoro «Unit tests» non viene annullato per lentezza', () => {
  const unit = lavori['unit-tests'];

  it('il tetto del lavoro sta sopra la corsa piu’ lenta vista, con almeno meta’ di margine', () => {
    const tetto = Number(unit?.['timeout-minutes']);
    expect(tetto).toBeGreaterThanOrEqual(PIU_LENTA_VISTA * 1.5);
  });

  it('ma resta un tetto: una prova appesa si ferma entro mezz’ora', () => {
    expect(Number(unit?.['timeout-minutes'])).toBeLessThanOrEqual(30);
  });

  it('nessun passo ha un tetto suo piu’ basso, e la batteria gira tutta nel passo «Test»', () => {
    const passi = unit?.steps ?? [];
    const test = passi.find((p) => /npm run test\b/.test(p.run ?? ''));
    expect(test?.name).toBe('Test');
    for (const p of passi) expect(p['timeout-minutes'] ?? Infinity).toBeGreaterThanOrEqual(PIU_LENTA_VISTA * 1.5);
  });

  it('il cancello «Main» aspetta ancora il lavoro: il rosso non si toglie togliendolo', () => {
    const main = Object.values(lavori).find((l) => l.name === 'Main');
    const needs = Array.isArray(main?.needs) ? main!.needs : [String(main?.needs)];
    expect(needs).toContain('unit-tests');
  });
});
