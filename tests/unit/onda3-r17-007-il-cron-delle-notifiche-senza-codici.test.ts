/**
 * onda3 R17-007 — NEL CRON DELLE NOTIFICHE NON RESTANO CODICI DI SESSIONE NEI COMMENTI.
 *
 * Una riparazione precedente aveva tolto il codice di sessione dalla nota in cima a
 * app/api/cron/send-push/route.ts (la prova riparazione-r02-commento-senza-id guarda solo quella
 * nota), e nello stesso file ne restavano altri: «R28-006», «R26-003», «R03-016 · R03-015 · R08-009»,
 * «R076», «R009», «#245», «🟠-10». Un codice di voce o di sessione non dice niente a chi legge il
 * codice, e fa scattare i controlli dei rami. Qui si guarda tutto il file.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const sorgente = readFileSync(join(process.cwd(), 'app', 'api', 'cron', 'send-push', 'route.ts'), 'utf8');

const CODICI: Array<[string, RegExp]> = [
  ['codice di voce (R28-006, S03-012…)', /\b[A-Z]\d{2,3}-\d{3}\b/],
  ['codice di sessione (R26, R076…)', /\bR\d{2,3}\b/],
  ['numero di scheda (#245)', /#\d+/],
  ['segno di gravità dell’audit (🟠-10)', /[🔴🟠🟡🟢]-\d+/u],
];

describe('onda3 R17-007 · il cron delle notifiche non porta codici di sessione', () => {
  for (const [cosa, modello] of CODICI) {
    it(`nessun ${cosa}`, () => {
      const righe = sorgente
        .split('\n')
        .map((r, i) => `${i + 1}: ${r.trim()}`)
        .filter((r) => modello.test(r));
      expect(righe).toEqual([]);
    });
  }

  it('le spiegazioni restano: la presa atomica, il tetto dei gruppi, il segno solo se la push è arrivata', () => {
    expect(sorgente).toMatch(/LA PRESA IN CARICO È ATOMICA/);
    expect(sorgente).toMatch(/QUESTE ANDAVANO A GRUPPI DI CENTO/);
    expect(sorgente).toMatch(/Si segna SOLO se almeno una push e' arrivata/);
  });
});
