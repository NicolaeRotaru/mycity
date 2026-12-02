/**
 * @vitest-environment jsdom
 */
/**
 * 2/12/2026 — «SCHEDA DEL CLIENTE» NON SI LEGGEVA DI NOTTE.
 *
 * Nicola, 2/12 15:03, dal telefono, con la foto di /agente: il titolo grande era quasi bianco sul fondo
 * panna. «Quando entri in modalità notturna non si legge proprio, e anche adesso si fa fatica».
 *
 * La causa: la pagina dell'agente ha una tavolozza sua, fissa e chiara (components/agenti/scheda.module.css),
 * ma i titoli prendono il colore dalla regola generale del sito, «h1, h2, h3 { color: var(--text-heading) }»
 * (app/globals.css). Di notte --text-heading diventa chiaro, il fondo panna resta panna.
 *
 * Qui si monta la pagina VERA, le si mettono addosso i fogli VERI (globals.css, il foglio della notte
 * generato da lib/design/tema-notturno.ts, il foglio della pagina) con <html data-tema="scuro">, e si rifà
 * il conto del contrasto fra il colore che esce sul titolo e il fondo che c'è sotto. Il browser finto
 * sceglie la regola che vince; le variabili CSS (che lui non risolve) si risolvono qui, salendo gli
 * antenati come fa il browser vero.
 *
 * Controprova: tolte le due cure (la classe `tema-sempre-chiaro` sulla pagina e la regola che fa seguire ai
 * titoli il colore del riquadro), lo stesso conto deve tornare sotto 3: la prova vede il difetto.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act, type ComponentType } from 'react';
import { readFileSync } from 'node:fs';
import { monta } from './aiuti/monta-componente';
import { accendi } from './aiuti/schermo';
import { contrasto } from './aiuti/contrasto';
import { costruisciTemaNotturno, foglioDellaNotte, type Tavolozza } from '@/lib/design/tema-notturno';

const GLOBALS = readFileSync('app/globals.css', 'utf8').replace(/@tailwind[^;]*;/g, '');
const FOGLIO_AGENTE = readFileSync('components/agenti/scheda.module.css', 'utf8');

let foglioNotte = '';
let PaginaAgente: ComponentType;

/** L'oggetto che Tailwind riceve (selettore → dichiarazioni, con @media dentro) scritto come CSS. */
function comeCss(regole: Record<string, unknown>): string {
  return Object.entries(regole)
    .map(([selettore, corpo]) => {
      const voci = Object.entries(corpo as Record<string, unknown>);
      if (selettore.startsWith('@')) return `${selettore} { ${comeCss(corpo as Record<string, unknown>)} }`;
      const dichiarazioni = voci
        .map(([p, v]) => `${p.startsWith('--') ? p : p.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}: ${String(v)};`)
        .join(' ');
      return `${selettore} { ${dichiarazioni} }`;
    })
    .join('\n');
}

beforeAll(async () => {
  const config = (await monta('tailwind.config.ts')).default as { theme: { extend: { colors: Tavolozza } } };
  const serie = (await import('tailwindcss/colors')).default as unknown as Tavolozza;
  const prestiti: Tavolozza = { rose: serie.rose, amber: serie.amber, red: serie.red, emerald: serie.emerald, gray: serie.gray, green: serie.green };
  foglioNotte = comeCss(foglioDellaNotte(costruisciTemaNotturno(config.theme.extend.colors, prestiti)) as Record<string, unknown>);
  PaginaAgente = (await monta('app/agente/page.tsx')).default as ComponentType;
}, 120000);

const montate: Array<{ smonta: () => void }> = [];
afterEach(() => {
  while (montate.length) montate.pop()!.smonta();
  document.documentElement.removeAttribute('data-tema');
  document.head.innerHTML = '';
  delete (globalThis as Record<string, unknown>).__PERCORSO_FINTO__;
  vi.unstubAllGlobals();
});

/** Il valore di una variabile CSS su un elemento: la dichiarazione più vicina salendo, risolta lì. */
function variabile(el: Element, nome: string, giri = 0): string {
  for (let e: Element | null = el; e; e = e.parentElement) {
    const grezzo = getComputedStyle(e).getPropertyValue(nome).trim();
    if (grezzo) return risolvi(e, grezzo, giri + 1);
  }
  return '';
}
function risolvi(el: Element, valore: string, giri = 0): string {
  if (giri > 20) return valore;
  return valore.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (_, nome, ripiego) => variabile(el, nome, giri) || (ripiego ?? '').trim());
}
/** Il colore che esce su un elemento, in #rrggbb. */
function coloreDi(el: Element, proprieta: 'color' | 'background-color'): string {
  const stile = getComputedStyle(el);
  // Il foglio della pagina scrive il fondo con la forma corta (`background: var(--panna)`), che il browser
  // finto non scompone quando dentro c'è una variabile: lì si legge la forma corta.
  const grezzo = proprieta === 'background-color' && /var\(/.test(stile.getPropertyValue('background'))
    ? stile.getPropertyValue('background')
    : stile.getPropertyValue(proprieta);
  const v = risolvi(el, grezzo.trim());
  const esa = v.match(/#[0-9a-f]{6}\b/i);
  if (esa) return esa[0].toUpperCase();
  const m = v.match(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/);
  if (m) return '#' + [1, 2, 3].map((i) => Number(m[i]).toString(16).padStart(2, '0')).join('').toUpperCase();
  return v.toUpperCase();
}

async function montaLaPagina() {
  (globalThis as Record<string, unknown>).__PERCORSO_FINTO__ = '/agente';
  vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: { schede: [] } }) }));
  const s = accendi(PaginaAgente);
  montate.push(s);
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  const titolo = [...s.radice.querySelectorAll('h1')].find((h) => h.textContent?.includes('Scheda del cliente'));
  expect(titolo, 'la pagina dell’agente non ha più il titolo «Scheda del cliente»: la prova va riscritta').toBeTruthy();
  const radice = titolo!.closest('.radice');
  expect(radice, 'il titolo non sta più dentro la radice della pagina').toBeTruthy();
  return { titolo: titolo!, radice: radice as HTMLElement };
}

function vesti(foglioPagina: string, notte: boolean) {
  document.head.innerHTML = `<style>${GLOBALS}\n${foglioNotte}\n${foglioPagina}</style>`;
  if (notte) document.documentElement.setAttribute('data-tema', 'scuro');
  else document.documentElement.removeAttribute('data-tema');
}

describe('il titolo della pagina dell’agente si legge, di giorno e di notte', () => {
  it('IL CASO DI NICOLA — di notte «Scheda del cliente» stacca dal fondo panna', async () => {
    const { titolo, radice } = await montaLaPagina();
    vesti(FOGLIO_AGENTE, true);
    const testo = coloreDi(titolo, 'color');
    const fondo = coloreDi(radice, 'background-color');
    expect(fondo, 'il fondo della pagina non è più il panna fisso: la prova va riscritta').toBe('#FBF7F0');
    expect(contrasto(testo, fondo), `di notte il titolo esce ${testo} sul fondo ${fondo}`).toBeGreaterThanOrEqual(4.5);
  });

  it('di giorno resta com’era: scuro sul panna', async () => {
    const { titolo, radice } = await montaLaPagina();
    vesti(FOGLIO_AGENTE, false);
    expect(contrasto(coloreDi(titolo, 'color'), coloreDi(radice, 'background-color'))).toBeGreaterThanOrEqual(4.5);
  });

  it('controprova — senza le due cure lo stesso conto vede il titolo che sparisce', async () => {
    const { titolo, radice } = await montaLaPagina();
    radice.classList.remove('tema-sempre-chiaro');
    const foglioDiPrima = FOGLIO_AGENTE.replace(/\.radice :where\(h1,h2,h3\)\{color:inherit\}/, '');
    expect(foglioDiPrima, 'la regola dei titoli nel foglio della pagina non c’è più o è scritta diversa').not.toBe(FOGLIO_AGENTE);
    vesti(foglioDiPrima, true);
    expect(contrasto(coloreDi(titolo, 'color'), coloreDi(radice, 'background-color'))).toBeLessThan(3);
  });
});
