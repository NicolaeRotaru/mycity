/**
 * 1/12/2026 — FRA LA BARRA «VAI ALLA CASSA» E IL MENU IN BASSO RESTAVA UNA STRISCIA.
 *
 * Nicola, dal telefono, sul carrello: «guarda in basso, c'è quel piccolo spazio?». Fra la barra
 * del totale e la barra a schede si vedeva passare la pagina («Lo sapevi?»), una fascia di circa
 * 14 pixel.
 *
 * La causa: le barre che si appoggiano sulla barra a schede — il totale del carrello, «Aggiungi al
 * carrello» sulla scheda prodotto, il banner dei cookie — sommavano `--tabbar-height`, che vale
 * 72 pixel, mentre la barra a schede vera è alta 57,5 (il conto è in app/globals.css e in
 * tests/unit/riparazione-r12-barre.test.ts). Il 72 era tenuto alto apposta per i pulsanti che
 * galleggiano; adesso il loro pavimento si applica una volta sola alla base della pila
 * (`fondoDiChiGalleggia` in lib/ui/barra-in-fondo.ts) e le barre possono poggiare sull'altezza vera.
 *
 * Cosa fa questa prova: prende il `bottom` che le barre costruiscono davvero con il registro delle
 * corsie, lo risolve in pixel con i valori dichiarati su `:root` in app/globals.css, e lo confronta
 * con l'altezza della barra a schede contata dalle sue classi. Col 72 di prima è rossa (72 contro
 * 57,5); diventa verde solo se le barre poggiano sulla barra a schede.
 *
 * ⚠️ Cosa NON prova: qui non c'è un motore di layout. Che a schermo la striscia sia sparita si vede
 * su un telefono vero.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fondoDellaBarra, corsieSotto } from '@/lib/ui/barra-in-fondo';

const CSS = readFileSync('app/globals.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const BARRA = readFileSync('components/MobileTabBar.tsx', 'utf8');
const RADICE = 16;

/** Una misura semplice o un `calc` con + e *, in pixel; `var(...)` si risolve col foglio di stile. */
function inPixel(valore: string, safe: number): number {
  const espressione = valore
    .trim()
    .replace(/env\([^)]*\)/g, String(safe))
    .replace(/var\(\s*(--[\w-]+)\s*(?:,\s*[^)]+)?\)/g, (_, nome: string) => `(${valoreSuRoot(nome, safe)})`)
    .replace(/calc\(/g, '(')
    .replace(/(\d*\.?\d+)rem/g, `($1*${RADICE})`)
    .replace(/(\d*\.?\d+)px/g, '$1');
  expect(/^[\d.\s+*()]+$/.test(espressione), `non so risolvere «${valore}» in pixel`).toBe(true);
  return Number(new Function(`return (${espressione});`)());
}

/** Il valore di una variabile nella sua prima dichiarazione (quella su `:root`, per il telefono). */
function valoreSuRoot(nome: string, safe: number): number {
  const m = CSS.match(new RegExp(`${nome}:\\s*([^;}]+)`));
  expect(m, `in app/globals.css non c'è ${nome}`).toBeTruthy();
  return inPixel(m![1], safe);
}

/** L'altezza della barra a schede contata dalle sue classi (lo stesso conto di riparazione-r12). */
function altezzaDellaBarraSchede(): number {
  const classi = BARRA.match(/const tabClass = [^`]*`([^`$]*)/)?.[1] ?? '';
  const passo = (nome: string) => Number(classi.match(new RegExp(`(?:^|\\s)${nome}-(\\d+(?:\\.\\d+)?)(?:\\s|$)`))?.[1]) * 0.25;
  const icona = Number(BARRA.match(/<Icon size=\{(\d+)\}/)?.[1]);
  const etichetta = Number(BARRA.match(/text-\[(\d+)px\] font-medium/)?.[1]);
  const bordo = /border-t /.test(BARRA) ? 1 : 0;
  const altezza = bordo + 2 * passo('py') * RADICE + icona + passo('gap') * RADICE + etichetta * 1.5;
  expect(Number.isFinite(altezza), 'le classi della barra a schede non si leggono più: la prova va rifatta').toBe(true);
  return altezza;
}

describe('le barre che poggiano sul menu in basso non lasciano una striscia', () => {
  const barraSchede = altezzaDellaBarraSchede();

  it('controprova: la barra a schede si conta davvero (57,5 pixel col testo normale)', () => {
    expect(barraSchede).toBe(57.5);
  });

  const chiPoggia = [
    { nome: 'il totale del carrello e «Aggiungi al carrello»', corsia: '--altezza-barra-acquisto' },
    { nome: 'il banner dei cookie', corsia: '--altezza-banner-cookie' },
  ];

  for (const { nome, corsia } of chiPoggia) {
    it(`${nome}: parte esattamente dal tetto della barra a schede`, () => {
      for (const safe of [0, 34]) {
        const bottom = inPixel(fondoDellaBarra(corsieSotto(corsia)), safe);
        const tetto = safe + barraSchede;
        expect(
          Math.abs(bottom - tetto),
          `barra gestuale ${safe}px: ${nome} parte a ${bottom}px dal fondo, la barra a schede finisce a ` +
            `${tetto}px — in mezzo resta una striscia di ${Math.round((bottom - tetto) * 10) / 10}px`,
        ).toBeLessThanOrEqual(1);
      }
    });
  }

  it('il carrello costruisce il suo fondo con il registro delle corsie, non con un numero suo', () => {
    const carrello = readFileSync('app/cart/page.tsx', 'utf8');
    expect(carrello).toMatch(/const CORSIA_DELLA_BARRA = '--altezza-barra-acquisto'/);
    expect(carrello).toMatch(/bottom: fondoDellaBarra\(corsieSotto\(CORSIA_DELLA_BARRA\)\)/);
  });
});
