/**
 * R04-001 — I Termini dicono quello che il calcolo del recesso fa già: se l'ultimo giorno cade di
 * sabato, di domenica o in un giorno festivo, la scadenza slitta al primo giorno lavorativo dopo.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ultimoGiornoDelRecesso } from '@/lib/ordini/termine-del-recesso';

const pagina = readFileSync(join(process.cwd(), 'app', 'terms', 'page.tsx'), 'utf8')
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, ' ')
  .replace(/&apos;/g, "'")
  .replace(/<[^>]+>/g, ' ')
  .replace(/\s+/g, ' ');

describe('R04-001 i Termini dicono lo slittamento del termine di recesso', () => {
  it('il testo della pagina dice sabato, domenica, festivo e il primo giorno lavorativo successivo', () => {
    expect(pagina).toMatch(/cade di sabato, di domenica o in un giorno festivo/);
    expect(pagina).toMatch(/il termine finisce con la fine del primo giorno lavorativo successivo/);
  });

  it('il testo nomina le stesse feste del calcolo: nazionali, lunedì dell\'Angelo, 4 luglio', () => {
    expect(pagina).toMatch(/feste nazionali, il lunedì dell'Angelo e il 4 luglio/);
  });

  it('il calcolo dà la data slittata: quattordicesimo giorno di sabato, domenica e festivo', () => {
    expect(ultimoGiornoDelRecesso('2026-11-07T10:00:00Z')).toBe('2026-11-23'); // sabato -> lunedì
    expect(ultimoGiornoDelRecesso('2026-03-01T09:00:00Z')).toBe('2026-03-16'); // domenica -> lunedì
    expect(ultimoGiornoDelRecesso('2027-03-15T10:00:00Z')).toBe('2027-03-30'); // lunedì dell'Angelo -> martedì
    expect(ultimoGiornoDelRecesso('2026-06-20T10:00:00Z')).toBe('2026-07-06'); // 4 luglio sabato -> lunedì
    expect(ultimoGiornoDelRecesso('2026-10-20T08:00:00Z')).toBe('2026-11-03'); // feriale: non slitta
  });
});
