// @vitest-environment jsdom
/**
 * R09-006 — IL PULSANTE TONDO «TU» DELL'AMMINISTRATORE COPRIVA LA PARTE DESTRA DI «VAI ALLA CASSA» E
 * «AGGIUNGI AL CARRELLO».
 *
 * Il cerchio «Tu» (components/MobileTabBar.tsx) galleggia in basso a destra per chi non ha la scheda
 * dell'account nella barra: l'amministratore e il venditore al lavoro. Stava a `bottom-24` — 96 pixel
 * scritti a mano, fuori dal registro delle corsie in fondo allo schermo (lib/ui/barra-in-fondo.ts) —
 * mentre la barra «Vai alla cassa» del carrello e quella «Aggiungi al carrello» della scheda prodotto
 * poggiano sulla barra a schede (57,5 pixel) e sono alte una settantina: il cerchio finiva sopra il
 * loro lato destro, dove arriva il pollice, e il tocco apriva il menu dell'account invece della cassa.
 * Il «Tu» del venditore (`bottom-44`) e la cuffietta dell'assistenza, che lui vedeva, si sovrapponevano
 * fra loro con la barra gestuale dell'iPhone.
 *
 * ── Che prova è ───────────────────────────────────────────────────────────────────────────────────
 * Monta la barra vera come la vede l'amministratore (e il venditore) sul carrello, compila con il
 * Tailwind del progetto le classi che disegna, prende il `bottom` che il cerchio ha DAVVERO (la classe
 * o lo stile scritto) e rifà il conto in pixel su una gamma di altezze delle corsie e della barra
 * gestuale: il cerchio deve partire da sopra il tetto della barra che fa comprare, e quello del
 * venditore da sopra il posto dell'assistenza.
 *
 * ⚠️ jsdom non impagina: le altezze delle corsie le dà la prova, come le dichiarano i componenti nelle
 * loro variabili. Che il pollice arrivi alla cassa resta da vedere su un telefono vero.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ComponentType } from 'react';
import { monta } from './aiuti/monta-componente';
import { accendi } from './aiuti/schermo';
import { fondoDiChiGalleggia, tutteLeCorsie } from '@/lib/ui/barra-in-fondo';

const richiedi = createRequire(import.meta.url);
const caricaConfig = richiedi('tailwindcss/loadConfig') as (p: string) => Record<string, unknown>;
const tailwind = richiedi('tailwindcss') as (c: Record<string, unknown>) => unknown;
const postcss = richiedi('postcss') as (plugins: unknown[]) => { process: (css: string, o: { from: undefined }) => Promise<{ css: string }> };

const globali = globalThis as Record<string, unknown>;
const GLOBALS = readFileSync('app/globals.css', 'utf8');
/** Il cerchio è alto 56 pixel (w-14 h-14), come la cuffietta dell'assistenza. */
const CERCHIO = 56;

/**
 * Una misura CSS in pixel: px, rem, `calc` con + e *, `max`/`min`, `var(--x, ripiego)` e la barra
 * gestuale `env(safe-area-inset-bottom…)`. Lancia se resta qualcosa che non sa leggere: meglio rossa
 * che finta.
 */
function inPixel(misura: string, valori: Record<string, number>, barraGestuale: number): number {
  let js = misura.replace(/env\(\s*safe-area-inset-bottom\s*(?:,[^()]*)?\)/g, `${barraGestuale}px`);
  for (let prima = ''; prima !== js; ) {
    prima = js;
    js = js.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*?))?\s*\)/g, (_, nome: string, ripiego?: string) =>
      nome in valori ? `${valori[nome]}px` : (ripiego ?? '0px'));
  }
  js = js
    .replace(/(\d*\.?\d+)rem/g, '($1*16)')
    .replace(/(\d*\.?\d+)px/g, '$1')
    .replace(/\bcalc\(/g, '(')
    .replace(/\bmax\(/g, 'M(')
    .replace(/\bmin\(/g, 'm(');
  if (!/^[\d.\s+*\-/(),Mm]+$/.test(js)) throw new Error(`non so quanto vale «${misura}» in pixel`);
  return Number(new Function('M', 'm', `return (${js});`)(Math.max, Math.min));
}

/** Il valore di una variabile del foglio di stile, sul telefono (la prima dichiarazione, in :root). */
function variabile(nome: string): number {
  const m = GLOBALS.match(new RegExp(`${nome}:\\s*([^;]+);`));
  expect(m, `in app/globals.css non c'è più ${nome}: la prova va riscritta`).toBeTruthy();
  return inPixel(m![1], {}, 0);
}

/** Le regole che il Tailwind del progetto scrive per le classi di questo pezzo di pagina. */
async function foglioPer(html: string): Promise<string> {
  const config = caricaConfig(path.resolve(process.cwd(), 'tailwind.config.ts'));
  const esito = await postcss([
    tailwind({ ...config, content: [{ raw: html, extension: 'html' }], safelist: [] }),
  ]).process('@tailwind utilities;', { from: undefined });
  return esito.css;
}

let Barra: ComponentType<Record<string, unknown>>;
const accesi: Array<ReturnType<typeof accendi>> = [];
const fogli: HTMLStyleElement[] = [];

/** Il `bottom` del cerchio «Tu» come lo vede il browser: lo stile scritto, se no la sua classe. */
async function fondoDelTu(profilo: Record<string, unknown>): Promise<string> {
  globali.__PROFILO__ = profilo;
  globali.__PERCORSO_FINTO__ = '/cart';
  const s = accendi(Barra);
  accesi.push(s);
  const tu = s.radice.querySelector<HTMLElement>('button.fixed[aria-haspopup="dialog"]');
  expect(tu, 'il cerchio «Tu» non c’è: la prova non guarda niente').not.toBeNull();
  const foglio = document.createElement('style');
  foglio.textContent = await foglioPer(s.radice.outerHTML);
  document.head.appendChild(foglio);
  fogli.push(foglio);
  const bottom = tu!.style.bottom || getComputedStyle(tu!).bottom;
  expect(bottom, 'il cerchio «Tu» non dice più a che altezza sta').toBeTruthy();
  return bottom;
}

beforeAll(async () => {
  Barra = (await monta('components/MobileTabBar.tsx')).default as ComponentType<Record<string, unknown>>;
}, 60000);

afterAll(() => {
  accesi.forEach((s) => s.smonta());
  fogli.forEach((f) => f.remove());
  delete globali.__PROFILO__;
  delete globali.__PERCORSO_FINTO__;
});

/** Le situazioni in fondo allo schermo del telefono: banner dei cookie, barra d'acquisto, banner «Installa». */
function situazioni() {
  const fisse = { '--fondo-minimo': variabile('--fondo-minimo'), '--tabbar-altezza-vera': variabile('--tabbar-altezza-vera') };
  const tutte: Array<{ valori: Record<string, number>; gesto: number; nome: string }> = [];
  for (const cookie of [0, 130])
    for (const acquisto of [73, 120, 400])
      for (const installa of [0, 96])
        for (const gesto of [0, 34])
          tutte.push({
            valori: { ...fisse, '--altezza-banner-cookie': cookie, '--altezza-barra-acquisto': acquisto, '--altezza-banner-installa': installa },
            gesto,
            nome: `cookie ${cookie}, barra d'acquisto ${acquisto}, installa ${installa}, barra gestuale ${gesto}`,
          });
  return tutte;
}

/** Il tetto di «Vai alla cassa» / «Aggiungi al carrello»: poggiano sulla barra a schede e sui cookie. */
const tettoDellaBarraCheFaComprare = (v: Record<string, number>, gesto: number) =>
  gesto + v['--tabbar-altezza-vera'] + v['--altezza-banner-cookie'] + v['--altezza-barra-acquisto'];

describe('R09-006 · il cerchio «Tu» non copre «Vai alla cassa» né «Aggiungi al carrello»', () => {
  it('quello dell’amministratore parte da sopra la barra che fa comprare', async () => {
    const bottom = await fondoDelTu({ isAuthenticated: true, isAdmin: true });
    for (const { valori, gesto, nome } of situazioni()) {
      const tu = inPixel(bottom, valori, gesto);
      const tetto = tettoDellaBarraCheFaComprare(valori, gesto);
      expect(
        tu,
        `(${nome}) il «Tu» parte a ${tu}px dal fondo e «Vai alla cassa» arriva a ${tetto}px: il cerchio ` +
          'copre il lato destro del pulsante, e il tocco apre il menu dell’account invece della cassa',
      ).toBeGreaterThanOrEqual(tetto);
    }
  }, 60000);

  it('quello del venditore sta sopra il posto dell’assistenza, e quindi anche sopra la barra', async () => {
    const bottom = await fondoDelTu({ isAuthenticated: true, isSeller: true });
    // La cuffietta dell'assistenza (components/SupportChatButton.tsx) si mette qui: oggi è spenta, ma
    // rimetterla costa una riga, e il venditore è l'unico che ha tutti e due i cerchi.
    const assistenza = fondoDiChiGalleggia(tutteLeCorsie(), '1.5rem');
    for (const { valori, gesto, nome } of situazioni()) {
      const tu = inPixel(bottom, valori, gesto);
      const tettoAssistenza = inPixel(assistenza, valori, gesto) + CERCHIO;
      expect(
        tu,
        `(${nome}) il «Tu» del venditore parte a ${tu}px, la cuffietta dell’assistenza arriva a ` +
          `${tettoAssistenza}px: i due cerchi si coprono`,
      ).toBeGreaterThanOrEqual(tettoAssistenza);
      expect(tu, `(${nome}) il «Tu» del venditore copre la barra che fa comprare`).toBeGreaterThanOrEqual(
        tettoDellaBarraCheFaComprare(valori, gesto),
      );
    }
  }, 60000);

  it('sul telefono senza barre sotto, i cerchi restano dove erano (96 e 176 pixel)', async () => {
    const valori = {
      '--fondo-minimo': variabile('--fondo-minimo'),
      '--tabbar-altezza-vera': variabile('--tabbar-altezza-vera'),
    };
    expect(inPixel(await fondoDelTu({ isAuthenticated: true, isAdmin: true }), valori, 0)).toBe(96);
    expect(inPixel(await fondoDelTu({ isAuthenticated: true, isSeller: true }), valori, 0)).toBe(176);
  }, 60000);
});
