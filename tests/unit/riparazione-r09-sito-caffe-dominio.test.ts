import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Nessun codice compra o collega un dominio: il sito del Caffè non lo promette. */
const testo = readFileSync(join(process.cwd(), 'lib/agenzia/lavoro-consegnato/caffe-di-piacenza/sito.json'), 'utf8');
const sito = JSON.parse(testo) as { da_confermare: { voce: string; perche: string }[]; prossimi_passi: { cosa: string }[] };

describe('sito di esempio del Caffè: niente promessa di un dominio', () => {
  it('«da confermare» non ha la voce Dominio e nessuna frase dice «da scegliere insieme»', () => {
    expect(sito.da_confermare.some((d) => /dominio/i.test(d.voce))).toBe(false);
    expect(testo).not.toMatch(/si sceglie insieme/i);
  });
  it('i prossimi passi non propongono di scegliere un dominio', () => {
    expect(sito.prossimi_passi.some((p) => /dominio/i.test(p.cosa))).toBe(false);
  });
  it('restano le altre voci da confermare e gli altri passi', () => {
    expect(sito.da_confermare.length).toBeGreaterThan(0);
    expect(sito.prossimi_passi.length).toBeGreaterThan(0);
  });
});
