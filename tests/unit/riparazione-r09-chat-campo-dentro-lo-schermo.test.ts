// @vitest-environment jsdom
/**
 * R09-001 — SUL TELEFONO, APRENDO LA CHAT CON UN NEGOZIO, IL CAMPO PER SCRIVERE E «INVIA» STAVANO
 * SOTTO IL BORDO DELLO SCHERMO.
 *
 * Il riquadro della chat (app/messages/[id]/page.tsx) era alto `100dvh - 160px`: un conto che presume
 * 160 pixel sopra. Sul telefono sopra ce ne sono 306 — la barra in alto (189), il margine dell'area
 * account (24) e il menu che app/messages/layout.tsx mette intorno a ogni pagina dei messaggi (72 + 21)
 * — e la barra a schede qui è nascosta (components/MobileTabBar.tsx), quindi niente fa capire che sotto
 * c'è altro. A 390×844 il campo stava a y=923-990, su un iPhone SE (375×667) a 746-813, con la pagina
 * ferma in cima. Maria tocca «Contatta il negozio», legge «Scrivi il primo messaggio…» e non trova
 * dove scriverlo.
 *
 * La prima cura (il modulo appeso al fondo, `sticky bottom-0`) riportava campo e «Invia» a video, ma il
 * riquadro sforava ancora di 146 px: a pagina ferma l'ultimo messaggio restava nascosto sotto il modulo
 * (0 px su 80). Ora l'altezza toglie quello che sta davvero sopra, larghezza per larghezza, e il modulo
 * resta appeso al fondo per la tastiera e gli schermi bassi.
 *
 * ── Che prova è ───────────────────────────────────────────────────────────────────────────────────
 * Monta i pezzi VERI che stanno uno sopra l'altro sullo schermo — la barra in alto (components/Navbar.tsx),
 * il guscio dei messaggi (app/messages/layout.tsx, col menu dell'account) e la pagina della chat con
 * dodici messaggi — e compila app/globals.css col Tailwind del progetto (`tailwind.config.ts`) sulle
 * classi che quei pezzi disegnano davvero. Poi:
 *  ① nel documento finto, lo stile calcolato del modulo: appeso al fondo, sopra il filo, col margine per
 *    la barra gestuale, senza un contenitore che gli faccia da finestra;
 *  ② dal foglio compilato, l'altezza che il riquadro prende a 390, 375 e 1366 px di larghezza: deve
 *    togliere almeno quello che gli sta sopra (misurato qui sotto, in SOPRA); e sul telefono di traverso
 *    (844 px) un minimo che lascia posto al filo.
 * Le posizioni vere (riquadro e modulo dentro lo schermo, l'ultimo messaggio intero sopra il modulo)
 * sono state misurate a mano in Chromium il 4/12/2026: a 390×844 modulo a 777-844 e ultimo messaggio
 * 80 px su 80; a 375×667 modulo a 600-667; a 1366×768 uguale a prima. Qui resta la guardia sul foglio,
 * che non ha bisogno di un browser.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { monta } from './aiuti/monta-componente';
import { accendi, attendi } from './aiuti/schermo';

const richiedi = createRequire(import.meta.url);
const caricaConfig = richiedi('tailwindcss/loadConfig') as (p: string) => Record<string, unknown>;
const tailwind = richiedi('tailwindcss') as (c: Record<string, unknown>) => unknown;
type Regola = { selector: string; parent?: { type: string; name?: string; params?: string }; walkDecls: (p: string, f: (d: { value: string }) => void) => void };
const postcss = richiedi('postcss') as ((plugins: unknown[]) => { process: (css: string, o: { from: undefined }) => Promise<{ css: string }> }) & {
  parse: (css: string) => { walkRules: (f: (r: Regola) => void) => void };
};

/**
 * Quanto sta sopra il riquadro della chat, a pagina ferma in cima. Misurato il 4/12/2026 in Chromium coi
 * pezzi veri: barra in alto + margine sopra del guscio + menu dell'account e il suo margine.
 * Dal 1024 in su il menu sparisce (`lg:hidden`) e resta il conto di prima (200, con 13 px di respiro).
 */
const SOPRA = [
  { finoA: 639, px: 306, come: 'barra 189 + margine 24 + menu 72 + 21' },
  { finoA: 767, px: 318, come: 'barra 193 + margine 32 + menu 72 + 21' },
  { finoA: 1023, px: 280, come: 'barra del computer 155 + margine 32 + menu 72 + 21' },
  { finoA: Infinity, px: 187, come: 'barra del computer 155 + margine 32' },
];
const sopraA = (larghezza: number) => SOPRA.find((s) => larghezza <= s.finoA)!;

const globali = globalThis as Record<string, unknown>;
const CONVERSAZIONE = {
  id: 'c1', buyer_id: 'u1', seller_id: 'v1',
  buyer: { full_name: 'Maria Rossi', store_name: null },
  seller: { full_name: null, store_name: 'Forno Bianchi' },
};
const MESSAGGI = Array.from({ length: 12 }, (_, i) => ({
  id: `m${i}`, conversation_id: 'c1', sender_id: i % 2 ? 'v1' : 'u1',
  body: `Messaggio ${i}: l'ordine da 24,50 € arriva entro le 13?`,
  created_at: `2026-11-12T08:${String(10 + i).padStart(2, '0')}:00Z`,
}));
const datiDellaChat = (o: { queryKey: unknown[] }) =>
  o.queryKey[0] === 'messages' && o.queryKey.length === 2 ? MESSAGGI : o.queryKey[0] === 'conversation' ? CONVERSAZIONE : undefined;

/**
 * Il Tailwind del progetto sulle sole classi che la pagina disegna. Per leggere le regole tutto
 * app/globals.css (il reset, le variabili, le classi scritte a mano); per jsdom, che sul foglio intero si
 * perde, le utilità.
 */
async function foglioPer(html: string, sorgente: string): Promise<string> {
  const config = caricaConfig(path.resolve(process.cwd(), 'tailwind.config.ts'));
  const esito = await postcss([tailwind({ ...config, content: [{ raw: html, extension: 'html' }], safelist: [] })])
    .process(sorgente, { from: undefined });
  return esito.css;
}

let schermo: ReturnType<typeof accendi>;
let modulo: HTMLFormElement;
let riquadro: HTMLElement;
let foglio: HTMLStyleElement;
let css = '';

beforeAll(async () => {
  globali.__UTENTE__ = { id: 'u1' };
  globali.__PROFILO__ = { isAuthenticated: true, isBuyer: true };
  globali.__PERCORSO_FINTO__ = '/messages/c1';
  globali.__DATI_QUERY__ = datiDellaChat;
  const [barra, guscio, chat] = await Promise.all([
    monta('components/Navbar.tsx'),
    monta('app/messages/layout.tsx'),
    monta('app/messages/[id]/page.tsx'),
  ]);
  // Come in app/layout.tsx: la barra, poi il <main> col guscio dei messaggi e la chat dentro.
  const Schermata = () =>
    createElement('div', null,
      createElement(barra.default as never),
      createElement('main', { id: 'main-content', className: 'contenuto-almeno-una-schermata' },
        createElement(guscio.default as never, null, createElement(chat.default as never, { params: { id: 'c1' } }))));
  schermo = accendi(Schermata);
  await attendi();
  const campo = schermo.radice.querySelector('input[aria-label="Scrivi un messaggio"]');
  expect(campo, 'la chat non si è disegnata: la prova non guarda niente').not.toBeNull();
  expect(schermo.radice.querySelector('header'), 'la barra in alto non si è disegnata').not.toBeNull();
  expect(schermo.radice.querySelector('main button[aria-haspopup="dialog"]'), 'il menu dell’account non si è disegnato').not.toBeNull();
  modulo = campo!.closest('form')!;
  riquadro = modulo.parentElement!;
  const html = schermo.radice.innerHTML;
  css = await foglioPer(html, readFileSync(path.resolve(process.cwd(), 'app/globals.css'), 'utf8'));
  foglio = document.createElement('style');
  foglio.textContent = await foglioPer(html, '@tailwind utilities;');
  document.head.appendChild(foglio);
}, 60000);

afterAll(() => {
  foglio?.remove();
  schermo?.smonta();
  globali.__UTENTE__ = undefined; globali.__DATI_QUERY__ = undefined;
  globali.__PROFILO__ = undefined; globali.__PERCORSO_FINTO__ = undefined;
});

describe('R09-001 · sul telefono il campo per scrivere e «Invia» restano dentro lo schermo', () => {
  it('il campo e «Invia» stanno nel modulo in fondo alla chat', () => {
    expect(modulo, 'il campo non sta più in un modulo').toBeTruthy();
    expect(modulo.querySelector('button[type="submit"][aria-label="Invia"]'), '«Invia» non sta nel modulo del campo').not.toBeNull();
    expect(riquadro.querySelector('[role="log"]'), 'il modulo non chiude più il riquadro del filo').not.toBeNull();
  });

  it('il modulo resta appeso al fondo dello schermo anche se sopra la chat c’è più di quanto il riquadro presume', () => {
    const stile = getComputedStyle(modulo);
    expect(
      stile.position,
      'il modulo segue il riquadro: con la tastiera aperta, su uno schermo basso o col testo ingrandito il ' +
        'campo e «Invia» finiscono sotto il bordo dello schermo e la pagina non scorre da sola',
    ).toBe('sticky');
    expect(stile.bottom, 'il modulo non si appoggia al fondo dello schermo').toBe('0px');
  });

  it('passa sopra il filo che gli scorre sotto', () => {
    const z = Number(getComputedStyle(modulo).zIndex);
    const zFilo = Number(getComputedStyle(riquadro.querySelector('[role="log"]')!).zIndex) || 0;
    expect(Number.isFinite(z) && z > zFilo, `il modulo (z-index «${getComputedStyle(modulo).zIndex}») resta sotto i messaggi`).toBe(true);
  });

  it('nessun contenitore della chat gli fa da finestra (lo incollerebbe a sé invece che allo schermo)', () => {
    for (let el = modulo.parentElement; el && el !== schermo.radice; el = el.parentElement) {
      const s = getComputedStyle(el);
      for (const v of [s.overflow, s.overflowY]) {
        expect(['', 'visible'], `«${el.className}» ha overflow «${v}»: il modulo non segue più lo schermo`).toContain(v);
      }
    }
  });

  it('tiene il margine per la barra gestuale dell’iPhone', () => {
    // jsdom riscrive a modo suo il `calc(… + env(…))`, ma il nome della misura resta: basta quello.
    const sotto = getComputedStyle(modulo).paddingBottom;
    expect(
      sotto.includes('safe-area-inset-bottom'),
      `appoggiato al fondo, sotto la barra gestuale il campo resta coperto (padding-bottom «${sotto}»)`,
    ).toBe(true);
  });
});

describe('R09-001 · il riquadro della chat sta dentro lo schermo: niente filo nascosto sotto il modulo', () => {
  /** Il valore che il foglio compilato dà al riquadro a una larghezza: l'ultima regola che vale vince. */
  function altezzaDelRiquadro(larghezza: number, proprieta = 'height'): string | null {
    let valore: string | null = null;
    postcss.parse(css).walkRules((regola) => {
      const padre = regola.parent;
      if (padre?.type === 'atrule') {
        const min = /\(min-width:\s*(\d+)px\)/.exec(padre.params ?? '');
        if (padre.name !== 'media' || !min || /\b(max-width|print|prefers|hover|orientation)\b/.test(padre.params ?? '')) return;
        const vale = /^not all and/.test(padre.params ?? '') ? larghezza < Number(min[1]) : larghezza >= Number(min[1]);
        if (!vale) return;
      } else if (padre?.type !== 'root') return;
      let tocca = false;
      try { tocca = riquadro.matches(regola.selector); } catch { /* un selettore che jsdom non legge */ }
      if (tocca) regola.walkDecls(proprieta, (d) => { valore = d.value; });
    });
    return valore;
  }

  it.each([390, 375])('a %i px di larghezza l’altezza toglie almeno quello che sta sopra (306 px)', (larghezza) => {
    const valore = altezzaDelRiquadro(larghezza);
    const tolto = /^calc\(100dvh\s*-\s*(\d+(?:\.\d+)?)px\)$/.exec(valore ?? '');
    expect(tolto, `il riquadro non è più alto «100dvh meno qualcosa» (height: «${valore}»)`).not.toBeNull();
    const sopra = sopraA(larghezza);
    expect(
      Number(tolto![1]),
      `il riquadro è alto «${valore}», ma sopra ci sono ${sopra.px} px (${sopra.come}): sfora lo schermo di ` +
        `${sopra.px - Number(tolto![1])} px e a pagina ferma l’ultimo messaggio resta sotto il modulo`,
    ).toBeGreaterThanOrEqual(sopra.px);
  });

  it('sul computer (1366 px) il riquadro resta quello di prima', () => {
    expect(altezzaDelRiquadro(1366)).toBe('calc(100dvh - 200px)');
  });

  it('sul telefono di traverso (844 px) il riquadro tiene un minimo per leggere il filo', () => {
    // Con 280 px sopra, «100dvh − 280px» su uno schermo alto 390 darebbe 110 px: meno della testata e del
    // modulo, e il filo a zero. Misurato a mano: col minimo il filo resta alto 116 px (48 sulla base).
    expect(
      altezzaDelRiquadro(844, 'min-height'),
      'sul telefono di traverso il riquadro non ha più il minimo di 16rem: il filo sparisce fra testata e modulo',
    ).toBe('16rem');
  });
});
