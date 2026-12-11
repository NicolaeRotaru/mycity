// Il commento sulla memoria della campanella dice ogni quanto corre il giro degli allarmi: deve essere la
// cadenza vera, quella di vercel.json → crons, e il conto degli avvisi al giorno deve tornare con quella.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const route = readFileSync(join(ROOT, 'app', 'api', 'cron', 'operational-alerts', 'route.ts'), 'utf8');
const vercel = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8')) as { crons: { path: string; schedule: string }[] };

// Il commento, riunito su una riga (toglie gli a-capo e gli asterischi del blocco).
const commento = route.replace(/\n\s*\*\s?/g, ' ').replace(/\s+/g, ' ');

describe('la cadenza del giro degli allarmi scritta nel commento', () => {
  const cron = vercel.crons.find((c) => c.path === '/api/cron/operational-alerts');
  const minuti = Number(/^\*\/(\d+) \* \* \* \*$/.exec(cron?.schedule ?? '')?.[1]);

  it('vercel.json pianifica il giro ogni N minuti', () => {
    expect(Number.isInteger(minuti) && minuti > 0).toBe(true);
  });

  it('il commento della campanella dice la cadenza vera', () => {
    const m = /il giro corre ogni (\d+) minuti/.exec(commento);
    expect(m, 'il commento «il giro corre ogni N minuti» non si trova').not.toBeNull();
    expect(Number(m![1])).toBe(minuti);
  });

  it('gli avvisi al giorno dichiarati tornano con la cadenza', () => {
    const m = /(\d+) avvisi al giorno per amministratore/.exec(commento);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBe((24 * 60) / minuti);
  });
});
