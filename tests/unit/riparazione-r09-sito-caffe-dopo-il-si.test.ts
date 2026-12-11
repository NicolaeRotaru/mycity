import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Dopo il sì i «prossimi passi» del sito del Caffè non promettono più un'anteprima da approvare. */
const sito = JSON.parse(readFileSync(join(process.cwd(), 'lib/agenzia/lavoro-consegnato/caffe-di-piacenza/sito.json'), 'utf8')) as {
  prossimi_passi: { cosa: string }[];
};

describe('sito di esempio del Caffè: i prossimi passi dopo il sì', () => {
  it('non nominano la scritta «Anteprima» né un secondo «quando dici sì»', () => {
    const testo = sito.prossimi_passi.map((p) => p.cosa).join(' | ');
    expect(testo).not.toMatch(/anteprima/i);
    expect(testo).not.toMatch(/quando dici s[ìi]/i);
  });
  it('il passo di controllo di testi, orari e menu c’è ancora', () => {
    expect(sito.prossimi_passi.some((p) => /testi, orari e menu/.test(p.cosa))).toBe(true);
  });
});
