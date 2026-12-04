// @vitest-environment jsdom
/**
 * R09-001 — SUL TELEFONO, APRENDO LA CHAT CON UN NEGOZIO, IL CAMPO PER SCRIVERE E «INVIA» STAVANO
 * SOTTO IL BORDO DELLO SCHERMO.
 *
 * Il riquadro della chat (app/messages/[id]/page.tsx) è alto `100dvh - 160px`: un conto che presume
 * 160 pixel sopra. Sul telefono sopra ce ne sono circa 306 — la barra in alto e il menu dell'area
 * account che app/messages/layout.tsx mette intorno a ogni pagina dei messaggi — e la barra a schede
 * qui è nascosta (components/MobileTabBar.tsx), quindi niente fa capire che sotto c'è altro. Misurato
 * dalla radiografia: a 390×844 il campo stava a y=936-978, su un iPhone SE (375×667) a 759-801, con la
 * pagina ferma in cima. Maria tocca «Contatta il negozio», legge «Scrivi il primo messaggio…» e non
 * trova dove scriverlo.
 *
 * ── Che prova è ───────────────────────────────────────────────────────────────────────────────────
 * Monta la pagina vera con una conversazione e i suoi messaggi, compila con il Tailwind del progetto
 * (la stessa configurazione, `tailwind.config.ts`) le classi che la pagina disegna davvero, e chiede al
 * documento lo stile calcolato del modulo in fondo: deve restare APPESO al fondo dello schermo
 * (`position: sticky; bottom: 0`), sopra il filo dei messaggi che gli scorre sotto, senza un
 * contenitore in mezzo che gli faccia da finestra (un `overflow` diverso da `visible` lo incollerebbe a
 * quel contenitore invece che allo schermo), e con il margine per la barra gestuale dell'iPhone.
 * Così il campo sta dentro lo schermo qualunque cosa ci sia sopra la chat, senza un altro numero
 * scritto a mano al posto del 160.
 *
 * ⚠️ Cosa NON prova: jsdom non impagina, quindi qui non si misurano i pixel. La misura in un browser
 * vero (Chromium a 390×844 e 375×667, con i 306 pixel sopra) sta nel referto della riparazione.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { monta } from './aiuti/monta-componente';
import { accendi, attendi } from './aiuti/schermo';

const richiedi = createRequire(import.meta.url);
const caricaConfig = richiedi('tailwindcss/loadConfig') as (p: string) => Record<string, unknown>;
const tailwind = richiedi('tailwindcss') as (c: Record<string, unknown>) => unknown;
const postcss = richiedi('postcss') as (plugins: unknown[]) => { process: (css: string, o: { from: undefined }) => Promise<{ css: string }> };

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
const eMessaggi = (o: { queryKey: unknown[] }) => o.queryKey.length === 2 && o.queryKey[0] === 'messages';

/** Le regole che il Tailwind del progetto scrive per le classi di questo pezzo di pagina. */
async function foglioPer(html: string): Promise<string> {
  const config = caricaConfig(path.resolve(process.cwd(), 'tailwind.config.ts'));
  const esito = await postcss([
    tailwind({ ...config, content: [{ raw: html, extension: 'html' }], safelist: [] }),
  ]).process('@tailwind utilities;', { from: undefined });
  return esito.css;
}

let schermo: ReturnType<typeof accendi>;
let modulo: HTMLFormElement;
let foglio: HTMLStyleElement;

beforeAll(async () => {
  globali.__UTENTE__ = { id: 'u1' };
  globali.__DATI_QUERY__ = (o: { queryKey: unknown[] }) => (eMessaggi(o) ? MESSAGGI : CONVERSAZIONE);
  const mod = await monta('app/messages/[id]/page.tsx');
  schermo = accendi(mod.default, { params: { id: 'c1' } });
  await attendi();
  const campo = schermo.radice.querySelector('input[aria-label="Scrivi un messaggio"]');
  expect(campo, 'la chat non si è disegnata: la prova non guarda niente').not.toBeNull();
  modulo = campo!.closest('form')!;
  foglio = document.createElement('style');
  foglio.textContent = await foglioPer(schermo.radice.outerHTML);
  document.head.appendChild(foglio);
}, 60000);

afterAll(() => {
  foglio?.remove();
  schermo?.smonta();
  globali.__UTENTE__ = undefined; globali.__DATI_QUERY__ = undefined;
});

describe('R09-001 · sul telefono il campo per scrivere e «Invia» restano dentro lo schermo', () => {
  it('il campo e «Invia» stanno nel modulo in fondo alla chat', () => {
    expect(modulo, 'il campo non sta più in un modulo').toBeTruthy();
    expect(modulo.querySelector('button[type="submit"][aria-label="Invia"]'), '«Invia» non sta nel modulo del campo').not.toBeNull();
    expect(modulo.parentElement?.querySelector('[role="log"]'), 'il modulo non chiude più il riquadro del filo').not.toBeNull();
  });

  it('il modulo resta appeso al fondo dello schermo anche se sopra la chat c’è più di quanto il riquadro presume', () => {
    const stile = getComputedStyle(modulo);
    expect(
      stile.position,
      'il modulo segue il riquadro: con la barra in alto e il menu dell’account sopra, su un telefono il ' +
        'campo e «Invia» finiscono sotto il bordo dello schermo e la pagina non scorre da sola',
    ).toBe('sticky');
    expect(stile.bottom, 'il modulo non si appoggia al fondo dello schermo').toBe('0px');
  });

  it('passa sopra il filo che gli scorre sotto', () => {
    const z = Number(getComputedStyle(modulo).zIndex);
    const zFilo = Number(getComputedStyle(modulo.parentElement!.querySelector('[role="log"]')!).zIndex) || 0;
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
