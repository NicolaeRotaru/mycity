import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * R11-011 — Il commento di sendEmail dice quali righe di log sorvegliare per accorgersi della posta
 * spenta. Ogni frase nominata lì (fra apici inversi, che comincia con «[email]») deve essere una riga
 * che sul sito vero esce davvero, cioè il testo di un `logger.error(...)`: non l'avviso che esce solo
 * in anteprima e in locale.
 */
const sorgente = readFileSync(join(process.cwd(), 'lib', 'email', 'client.ts'), 'utf8');

describe('R11-011 · il commento di sendEmail nomina righe di log che sul sito vero escono', () => {
  const commento = sorgente.slice(sorgente.lastIndexOf('/**', sorgente.indexOf('export async function sendEmail')), sorgente.indexOf('export async function sendEmail'));
  const nominate = [...commento.matchAll(/`(\[email\][^`]*)`/g)].map((m) => m[1]);
  const errori = [...sorgente.matchAll(/logger\.error\(\s*'([^']*)'/g)].map((m) => m[1]);

  it('il commento nomina almeno una frase', () => {
    expect(nominate.length).toBeGreaterThan(0);
  });

  it.each(nominate.length ? nominate : ['(nessuna)'])('«%s» è l\'inizio di un logger.error', (frase) => {
    // «esce solo in anteprima e in locale» spiega l'unica frase che NON è un errore: non la si sorveglia.
    const fraseDi = commento.slice(commento.indexOf(frase), commento.indexOf(frase) + frase.length + 80);
    if (/solo in anteprima/.test(fraseDi)) return;
    expect(errori.some((e) => e.startsWith(frase))).toBe(true);
  });

});
