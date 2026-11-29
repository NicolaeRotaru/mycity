// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { contrasto } from '@/lib/design/contrasto';
import { TAVOLOZZA } from './aiuti/tavolozza-del-sito';

/**
 * 29/11/2026 — LA MODALITÀ NOTTURNA (lib/design/tema-notturno.ts).
 *
 * Nicola: «aggiungi a mycity la funzionalità di cambia lo schermo in modalità notturna».
 * I colori del sito diventano variabili; la notte cambia il valore delle variabili. Qui si prova, sul
 * `tailwind.config.ts` vero caricato come lo carica Tailwind:
 *  · di giorno ogni variabile vale l'esadecimale della tavolozza: il sito chiaro non cambia di un pixel;
 *  · di notte il testo si legge (4,5 a 1, WCAG 1.4.3) sul fondo della pagina, delle schede e delle pastiglie;
 *  · i fondi pieni (pulsanti, barra scura, pastiglie gialle) sono isole che tengono i colori del giorno;
 *  · la notte vale solo sullo schermo: in stampa una ricevuta resta nera su bianco;
 *  · l'interruttore accende e spegne, e ricorda la scelta nel cookie che legge il server.
 */

const richiedi = createRequire(import.meta.url);
const caricaConfig = richiedi('tailwindcss/loadConfig') as (p: string) => {
  theme: { extend: Record<string, Record<string, unknown>> & { colors: Record<string, Record<string, string>> } };
  plugins: Array<{ handler?: (api: { addBase: (b: unknown) => void }) => void }>;
};
const config = caricaConfig(path.resolve(process.cwd(), 'tailwind.config.ts'));

type Blocco = Record<string, string>;
type Foglio = { ':root': Blocco; '@media screen': Record<string, Blocco> };
const foglio = (() => {
  for (const p of config.plugins) {
    let base: unknown;
    try { p.handler?.({ addBase: (b) => { base = b; } }); } catch { /* un altro plugin */ }
    if (base && typeof base === 'object' && ':root' in (base as object)) return base as Foglio;
  }
  throw new Error('nessun plugin di tailwind.config.ts scrive le variabili dei colori');
})();
const SCHERMO = foglio['@media screen'];
const HTML = "html[data-tema='scuro']";
/** La regola della notte: su <html> e su ogni fondo chiaro (anche dentro un'isola). */
const chiaveNotte = Object.keys(SCHERMO).find((k) => k.startsWith(`${HTML}, ${HTML} :is(`))!;
const NOTTE = SCHERMO[chiaveNotte];
/** La regola delle isole e del sito di un cliente: dentro, i colori del giorno. */
const chiaveIsole = Object.keys(SCHERMO).find((k) => k.startsWith(`${HTML} :is(`) && k.endsWith(`, ${HTML} .tema-sempre-chiaro`))!;
const ISOLE = SCHERMO[chiaveIsole];
const classe = (nome: string) => `[class~="${nome}"]`;

const hex = (canali: string) => `#${canali.split(' ').map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
/** Il valore di una variabile di notte: se la notte non la cambia, è quello del giorno. */
const diNotte = (nome: string) => hex(NOTTE[nome] ?? foglio[':root'][nome]);
const PAGINA = diNotte('--fondo-cream-100');
const SCHEDA = diNotte('--fondo-white');

describe('il giorno resta com’era', () => {
  it('ogni tono della tavolozza, di giorno, vale il suo esadecimale (fondo e tinta)', () => {
    expect(TAVOLOZZA.size).toBeGreaterThan(40);
    for (const [nome, esadecimale] of TAVOLOZZA) {
      expect(hex(foglio[':root'][`--fondo-${nome}`]), `--fondo-${nome}`).toBe(esadecimale);
      expect(hex(foglio[':root'][`--tinta-${nome}`]), `--tinta-${nome}`).toBe(esadecimale);
    }
    expect(hex(foglio[':root']['--fondo-white'])).toBe('#FFFFFF');
  });

  it('le classi di Tailwind leggono le variabili; la tavolozza (`colors`) resta in esadecimale', () => {
    const e = config.theme.extend as Record<string, Record<string, Record<string, string> | string>>;
    expect((e.textColor.ink as Record<string, string>)['800']).toBe('rgb(var(--tinta-ink-800) / <alpha-value>)');
    expect((e.borderColor.cream as Record<string, string>)['300']).toBe('rgb(var(--tinta-cream-300) / <alpha-value>)');
    expect(e.borderColor.DEFAULT).toBe('rgb(var(--tinta-gray-200) / <alpha-value>)');
    expect((e.ringColor.primary as Record<string, string>)['700']).toBe('rgb(var(--tinta-primary-700) / <alpha-value>)');
    expect((e.fill.secondary as Record<string, string>)['500']).toBe('rgb(var(--tinta-secondary-500) / <alpha-value>)');
    expect((e.gradientColorStops.primary as Record<string, string>)['600']).toBe('rgb(var(--fondo-primary-600) / <alpha-value>)');
    expect(e.backgroundColor.white).toEqual({ DEFAULT: 'rgb(var(--fondo-white) / <alpha-value>)' });
    expect(config.theme.extend.colors.primary['700']).toBe('#A03B25');
  });
});

describe('la notte si legge', () => {
  it('le pagine e le schede diventano scure', () => {
    expect(contrasto(PAGINA, '#000000')).toBeLessThan(1.3);
    expect(contrasto(SCHEDA, '#000000')).toBeLessThan(1.5);
  });

  it('il testo dell’inchiostro si legge sulla pagina e sulle schede', () => {
    for (const tono of ['900', '800', '700', '600', '500', '400']) {
      const testo = diNotte(`--tinta-ink-${tono}`);
      expect(contrasto(PAGINA, testo), `text-ink-${tono} sulla pagina`).toBeGreaterThanOrEqual(4.5);
      expect(contrasto(SCHEDA, testo), `text-ink-${tono} su una scheda`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('il testo a colori si legge sulle schede e sulle sue pastiglie (bg-…-50 / bg-…-100)', () => {
    for (const fam of ['primary', 'secondary', 'olive', 'accent', 'rose', 'amber', 'red', 'emerald']) {
      for (const tono of ['600', '700', '800']) {
        const testo = diNotte(`--tinta-${fam}-${tono}`);
        expect(contrasto(SCHEDA, testo), `text-${fam}-${tono} su una scheda`).toBeGreaterThanOrEqual(4.5);
        for (const fondo of ['50', '100']) {
          expect(contrasto(diNotte(`--fondo-${fam}-${fondo}`), testo), `text-${fam}-${tono} su bg-${fam}-${fondo}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('i fondi pieni sono isole: dentro tornano i colori del giorno', () => {
    expect(chiaveIsole, 'manca la regola delle isole').toBeTruthy();
    for (const nome of ['bg-primary-700', 'bg-ink-900', 'bg-accent-400', 'bg-secondary-600', 'from-primary-600']) {
      expect(chiaveIsole, `${nome} non è un'isola`).toContain(classe(nome));
    }
    for (const nome of ['bg-white', 'bg-cream-100', 'bg-surface-0', 'bg-ink-100']) {
      expect(chiaveIsole, `${nome} è un fondo chiaro, non un'isola`).not.toContain(classe(nome));
    }
    // Il testo scuro sulla pastiglia gialla resta scuro: dentro l'isola la tinta torna quella del giorno.
    expect(hex(ISOLE['--tinta-ink-900'])).toBe(TAVOLOZZA.get('ink-900'));
    expect(contrasto(TAVOLOZZA.get('accent-400')!, hex(ISOLE['--tinta-ink-900']))).toBeGreaterThanOrEqual(4.5);
  });

  it('un fondo chiaro torna alla notte anche dentro un’isola (il menu bianco sopra la barra scura)', () => {
    expect(chiaveNotte, 'manca la regola della notte').toBeTruthy();
    for (const nome of ['bg-white', 'bg-surface-0', 'bg-cream-50', 'bg-primary-50']) {
      expect(chiaveNotte, `${nome} non torna alla notte`).toContain(classe(nome));
    }
    expect(chiaveNotte, 'un fondo pieno non deve tornare alla notte').not.toContain(classe('bg-primary-700'));
    // …ma non dentro il sito di un cliente, contenitore compreso (l'anteprima porta insieme le due classi).
    expect(chiaveNotte).toContain(':not(.tema-sempre-chiaro, .tema-sempre-chiaro *)');
    expect(NOTTE['--tinta-ink-900']).not.toBe(ISOLE['--tinta-ink-900']);
  });

  it('il sito di un cliente mostrato dentro MyCity resta chiaro', () => {
    expect(chiaveIsole).toContain(`${HTML} .tema-sempre-chiaro`);
    expect(SCHERMO[`${HTML} .tema-sempre-chiaro`]).toEqual({ colorScheme: 'light' });
    // Il testo senza classe dentro l'anteprima eredita: deve ereditare il colore del giorno, non quello della notte.
    expect(SCHERMO[`:where(${HTML} .tema-sempre-chiaro)`]).toEqual({ color: 'rgb(var(--tinta-ink-800))' });
    expect(hex(ISOLE['--fondo-white'])).toBe('#FFFFFF');
    expect(hex(ISOLE['--tinta-ink-800'])).toBe(TAVOLOZZA.get('ink-800'));
  });

  it('i link senza un colore proprio si leggono, e pesano più di `a {…}` di app/globals.css', () => {
    const link = SCHERMO[`:where(${HTML}) body a`];
    expect(link, 'manca il colore dei link di notte (con `body`, se no app/globals.css vince)').toBeTruthy();
    expect(contrasto(PAGINA, link.color), 'un link sulla pagina').toBeGreaterThanOrEqual(4.5);
    expect(contrasto(SCHEDA, link.color), 'un link su una scheda').toBeGreaterThanOrEqual(4.5);
    const sopra = SCHERMO[`:where(${HTML}) body a:hover`];
    expect(contrasto(SCHEDA, sopra.color), 'un link sotto il puntatore').toBeGreaterThanOrEqual(4.5);
    const selezione = SCHERMO[`:where(${HTML}) body ::selection`];
    expect(contrasto(selezione.backgroundColor, selezione.color), 'il testo selezionato').toBeGreaterThanOrEqual(4.5);
    // `body a` pesa (0,0,2): vince solo finché app/globals.css colora i link con un `a` nudo, a peso (0,0,1).
    // Se un giorno quella regola si alza (`main a {…}`), questa prova lo deve dire.
    const globali = readFileSync(path.resolve(process.cwd(), 'app/globals.css'), 'utf8');
    const regoleDeiLink = [...globali.matchAll(/^([^{}\n]*\ba(?::hover)?)\s*\{\s*color:/gm)].map((m) => m[1].trim());
    expect(regoleDeiLink, 'app/globals.css non colora più i link come prima: ricontrolla il peso della notte').toEqual(['a', 'a:hover']);
    // Un link in un fondo chiaro dentro un'isola (il menu bianco sopra la barra scura) è di nuovo notte.
    const dentro = Object.entries(SCHERMO).find(([k]) => k.includes(`:where(${HTML}) body :where(:is(`) && k.includes(') :where(:is(') && k.endsWith(' a'));
    expect(dentro, 'un link nel menu bianco sopra la barra scura resta scuro su scuro').toBeTruthy();
    expect(contrasto(SCHEDA, dentro![1].color)).toBeGreaterThanOrEqual(4.5);
  });

  it('il foglio compilato non ricopia le regole della notte per ogni variante (hover:, disabled:…)', async () => {
    // Collaudo del 29/11: con `.bg-white` nei selettori Tailwind ricopiava il blocco 93 volte (1,3 MB di CSS
    // per tutti) e di notte una pagina si disegnava da 11 a 15 volte più lenta. Qui si compila davvero.
    const postcss = richiedi('postcss');
    const tailwind = richiedi('tailwindcss');
    const sorgente = readFileSync(path.resolve(process.cwd(), 'app/globals.css'), 'utf8');
    const { css } = await postcss([tailwind(path.resolve(process.cwd(), 'tailwind.config.ts'))]).process(sorgente, { from: undefined });
    const regole = (css as string).split('}').filter((r) => r.includes('data-tema'));
    expect(regole.length, 'le regole della notte sono state ricopiate').toBeLessThanOrEqual(Object.keys(SCHERMO).length + 2);
    expect(regole.some((r) => r.includes('\\:')), 'una regola della notte ha preso una variante (es. hover\\:)').toBe(false);
    expect((css as string).length, 'il CSS di tutti è cresciuto troppo').toBeLessThan(400_000);
  }, 60000);

  it('la notte vale solo sullo schermo: in stampa niente cambia', () => {
    const fuori = Object.keys(foglio).filter((k) => k.includes('data-tema'));
    expect(fuori, 'una regola della notte vale anche in stampa').toEqual([]);
  });
});

describe('l’interruttore', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let root: Root | null = null;
  afterEach(async () => {
    if (root) await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('data-tema');
    document.cookie = 'mc_tema=; Max-Age=0; Path=/';
  });

  it('accende e spegne la notte, e la ricorda nel cookie che legge il server', async () => {
    const { default: InterruttoreNotturno } = await import('@/components/account/InterruttoreNotturno');
    const c = document.createElement('div');
    document.body.appendChild(c);
    root = createRoot(c);
    await act(async () => root!.render(createElement('div', null, createElement(InterruttoreNotturno), createElement(InterruttoreNotturno, { tono: 'piede' }))));
    const [menu, piede] = [...c.querySelectorAll('[role="switch"]')] as HTMLButtonElement[];
    expect(menu.getAttribute('aria-checked')).toBe('false');
    expect(menu.textContent).toContain('Modalità notturna');

    await act(async () => { menu.click(); });
    expect(document.documentElement.getAttribute('data-tema')).toBe('scuro');
    expect(document.cookie).toContain('mc_tema=scuro');
    expect(menu.getAttribute('aria-checked')).toBe('true');
    // Gli altri interruttori aperti si allineano da soli.
    expect(piede.getAttribute('aria-checked')).toBe('true');
    expect(piede.textContent).toContain('accesa');

    await act(async () => { piede.click(); });
    expect(document.documentElement.hasAttribute('data-tema')).toBe(false);
    expect(document.cookie).toContain('mc_tema=chiaro');
    expect(menu.getAttribute('aria-checked')).toBe('false');
  });
});
