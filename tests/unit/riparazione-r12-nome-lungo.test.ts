/**
 * R12 — UN NOME DI NEGOZIO LUNGO NON ALLARGA LA PAGINA SUL TELEFONO.
 *
 * Il titolo della scheda (home, elenco negozi) e della riga («Vicino a te») era un `inline-flex`
 * senza tetto di larghezza: una scatola così è larga quanto il suo contenuto, e un nome lungo senza
 * spazi la portava oltre la scheda. Misurato in Chromium a 320 px con un nome di 70 lettere: la
 * pagina larga 590 px (home ed elenco) e 690 px («Vicino a te») invece di 320. Con `max-w-full` il
 * titolo resta nella scheda e il nome, che ha già `truncate`, si taglia coi puntini.
 *
 * Il tetto dei caratteri del nome c'è già nella rotta della domanda (80, con la sua prova): qui si
 * guarda il disegno, che deve reggere anche ottanta lettere attaccate.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const titoloDelNome = (file: string) => {
  const src = readFileSync(file, 'utf8');
  const m = src.match(/<h3 className="([^"]*)"[^>]*>\s*<span className="([^"]*)">\{store\.store_name\}<\/span>/);
  expect(m, `${file}: il titolo col nome del negozio non si trova`).toBeTruthy();
  return { titolo: m![1].split(/\s+/), nome: m![2].split(/\s+/) };
};

describe('R12-009 — il titolo col nome del negozio resta dentro la scheda', () => {
  for (const file of ['components/StorePreviewCard.tsx', 'components/StoreListRow.tsx']) {
    it(file, () => {
      const { titolo, nome } = titoloDelNome(file);
      // 29/11/2026 — Nella scheda della vetrina il nome non si taglia più: va a capo su due righe al massimo e una
      // parola lunghissima si spezza (Nicola, «Pane Quoti…» dal telefono). Nella riga dell'elenco resta il taglio.
      if (file === 'components/StorePreviewCard.tsx') {
        expect(nome, 'controprova: il nome va a capo su due righe al massimo').toContain('line-clamp-2');
        expect(nome, 'controprova: una parola lunghissima si spezza').toContain('[overflow-wrap:anywhere]');
      } else {
        expect(nome, 'controprova: il nome si taglia coi puntini').toContain('truncate');
      }
      // Una scatola in linea (inline-flex) è larga quanto il suo contenuto: senza un tetto il nome lungo la allarga.
      const inLinea = titolo.includes('inline-flex') || titolo.includes('inline-block');
      const conTetto = titolo.includes('max-w-full') || titolo.includes('w-full');
      expect(!inLinea || conTetto, `${file}: il titolo è in linea senza max-w-full, un nome lungo allarga la pagina`).toBe(true);
    });
  }
});

describe('R12-009 (giro 2) — a 280 px col testo al 200% la colonna del nome ha una larghezza vera', () => {
  const src = readFileSync('components/StoreListRow.tsx', 'utf8');
  it('la riga va a capo: avatar, nome e distanza non stanno più per forza sulla stessa riga', () => {
    const riga = src.match(/<Link\s+href=\{href\}\s+className="([^"]*)"/)![1].split(/\s+/);
    expect(riga).toContain('flex-wrap');
  });
  it('la colonna del nome ha una larghezza di partenza (basis-24) oltre a min-w-0', () => {
    const colonna = src.match(/<div className="(min-w-0 flex-1[^"]*)">\s*\{\/\* R12-009/)![1].split(/\s+/);
    expect(colonna).toContain('min-w-0');
    expect(colonna).toContain('basis-24');
  });
  it('«Nuovo · Chiuso» va a capo e la colonna della distanza non supera la riga', () => {
    expect(src).toMatch(/mt-1 flex flex-wrap items-center/);
    expect(src).toMatch(/flex max-w-full shrink-0 flex-col items-end/);
  });
});
