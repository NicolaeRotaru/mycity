import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * 28/11/2026 (R13-025, onda 3) — FACCINE NEI TITOLI DELLE NOTIFICHE SCRITTE DAL CODICE DEL SITO.
 *
 * La regola è scelta (migrazione 215 per il database, R31-024 per le rotte d'ordine, R06-010 per i
 * lavori a orario): niente faccine nei titoli della campanella. Nelle rotte d'ordine restava
 * «📭 Ordine senza email: la posta del sito è spenta» (contanti). Qui si leggono i titoli delle tre
 * rotte della scheda: `title:` / `titolo:` e il primo argomento di ogni `notifyAdmins(`.
 */
const FACCINA = /[\p{Extended_Pictographic}✀-➿️]/u;
const ROTTE = [
  'app/api/orders/[id]/cancel/route.ts',
  'app/api/seller/orders/[id]/reject/route.ts',
  'app/api/orders/cod/route.ts',
];

function titoli(testo: string): string[] {
  const trovati: string[] = [];
  for (const m of testo.matchAll(/\b(?:title|titolo):\s*(['`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) trovati.push(m[2]);
  for (const m of testo.matchAll(/notifyAdmins\(\s*(?:\/\/[^\n]*\n\s*)*(['`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) trovati.push(m[2]);
  return trovati;
}

describe('R13-025 — i titoli delle notifiche delle rotte d ordine non hanno faccine', () => {
  it.each(ROTTE)('%s', (file) => {
    const elenco = titoli(readFileSync(file, 'utf8'));
    expect(elenco.length, `${file}: nessun titolo trovato, la prova guarderebbe il vuoto`).toBeGreaterThan(0);
    expect(elenco.filter((t) => FACCINA.test(t)), `${file}: titoli con la faccina`).toEqual([]);
  });

  it('la regola riconosce la faccina che c era', () => {
    expect(FACCINA.test('📭 Ordine senza email: la posta del sito è spenta')).toBe(true);
  });
});
