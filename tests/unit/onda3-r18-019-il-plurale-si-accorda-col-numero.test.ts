import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { giorniFa, pluralize } from '@/lib/format';

/**
 * 28/11/2026 (onda 3, R18-019) — CON UN SOLO ELEMENTO NON SI SCRIVE «1 RECENSIONI», «1 CLIENTI», «1 GIORNI FA».
 *
 * Il plurale era fisso davanti al numero: il negoziante con una recensione leggeva «1 recensioni», con
 * un cliente «1 clienti totali», e un ordine di ieri diceva «1 giorni fa»; il cliente con un punto
 * mancante al livello dopo leggeva «1 punti». `pluralize` c'era (lib/format.ts) e ora la usano anche
 * queste pagine; per i giorni c'è `giorniFa` («oggi», «ieri», «N giorni fa»). Le frasi dei file di
 * altre sessioni sono nel referto (serve_file_altrui).
 */

const leggi = (f: string) => readFileSync(f, 'utf8');

describe('R18-019 · le parole che servono', () => {
  it('giorniFa: oggi, ieri, poi i giorni', () => {
    expect(giorniFa(0)).toBe('oggi');
    expect(giorniFa(0.7)).toBe('oggi');
    expect(giorniFa(1)).toBe('ieri');
    expect(giorniFa(1.9)).toBe('ieri');
    expect(giorniFa(2)).toBe('2 giorni fa');
    expect(giorniFa(-3)).toBe('oggi');
  });

  it('pluralize accorda il numero e lo scrive come si chiede (il punto delle migliaia)', () => {
    const migliaia = (n: number) => new Intl.NumberFormat('it-IT').format(n);
    expect(pluralize(1, 'punto', 'punti', migliaia)).toBe('1 punto');
    expect(pluralize(12000, 'punto', 'punti', migliaia)).toBe('12.000 punti');
    expect(pluralize(1, 'recensione', 'recensioni')).toBe('1 recensione');
  });
});

describe('R18-019 · le pagine non scrivono più il plurale fisso', () => {
  it.each([
    ['app/seller/reviews/page.tsx', /\{stats\.count\} recensioni/],
    ['app/seller/customers/page.tsx', /\$\{customers\.length\} clienti/],
    ['app/seller/customers/page.tsx', /\{daysAgo\} giorni fa/],
    ['app/profile/loyalty/page.tsx', /\{NUMERO_IT\.format\(next\.remaining\)\} punti/],
    ['app/profile/loyalty/page.tsx', /\{NUMERO_IT\.format\(convertiblePoints\)\} punti/],
  ])('%s non ha più %s', (file, vecchio) => {
    expect(leggi(file)).not.toMatch(vecchio);
  });

  it('e usano le parole accordate', () => {
    expect(leggi('app/seller/reviews/page.tsx')).toContain("pluralize(stats.count, 'recensione', 'recensioni')");
    expect(leggi('app/seller/customers/page.tsx')).toContain('giorniFa(daysAgo)');
    expect(leggi('app/profile/loyalty/page.tsx')).toContain("pluralize(next.remaining, 'punto', 'punti'");
  });
});
