/**
 * @vitest-environment jsdom
 */
// @ts-nocheck — dati finti senza tipi, come le altre prove della pagina dell'agente.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * IL PULSANTE «AGGIUNGI ATTIVITÀ» SUBITO — 2/12/2026.
 * Nicola: «nel momento in cui c'è il pulsante per attivare l'attività, quel pulsante deve essere velocissimo, tipo meno
 * di 10 secondi, perché non abbiamo tempo di analizzare». Prima il pulsante compariva solo a scheda finita, dopo circa
 * un minuto. Queste prove:
 *  · il pulsante c'è appena arriva la prima scheda, mentre l'AD sta ancora lavorando;
 *  · sta sopra la scheda: l'agente non deve scorrere tutta la scheda per trovarlo.
 */

vi.mock('next/link', () => ({
  default: ({ href, children, ...resto }: { href: string; children: unknown }) => createElement('a', { href, ...resto }, children as never),
}));

const { primaScheda } = await import('@/lib/agenti/scheda');
const { default: PaginaAgente } = await import('@/app/agente/page');

const LAVORO = '11111111-2222-4333-8444-555555555555';
const prima = primaScheda({
  letto: { nome: 'Ora del Gusto', indirizzo: "Viale Sant'Ambrogio 6/B, 29121 Piacenza", lat: null, lon: null, idLuogo: null, link: null },
  osm: null, misura: null, citta: 'Piacenza', data: '2026-12-02 15:30',
});

let root: Root | null = null;
let div: HTMLDivElement;
const chiamate: string[] = [];

beforeEach(() => {
  chiamate.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (u: string) => {
    const url = String(u);
    chiamate.push(url);
    if (url.includes('/api/agente/analizza')) return new Response(JSON.stringify({ ok: true, data: { lavoro: LAVORO, scheda: prima } }), { status: 200 });
    // L'AD non ha ancora finito: la scheda resta «in corso».
    if (url.includes('/api/agente/stato')) return new Response(JSON.stringify({ ok: true, data: { stato: 'in_corso', scheda: prima } }), { status: 200 });
    return new Response(JSON.stringify({ ok: true, data: { email: 'agente@esempio.it', schede: [], confermate: [] } }), { status: 200 });
  }));
  history.replaceState(null, '', '/agente');
  div = document.createElement('div');
  document.body.appendChild(div);
});
afterEach(() => { act(() => root?.unmount()); root = null; div.remove(); vi.unstubAllGlobals(); });

const scrivi = (id: string, valore: string) => {
  const el = div.querySelector<HTMLInputElement>(`#${id}`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, valore);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
const bottone = (testo: string) => [...div.querySelectorAll('button')].find((b) => b.textContent === testo);

describe('il pulsante «Aggiungi attività»', () => {
  it('c è appena arriva la prima scheda, con l AD ancora al lavoro, e sta sopra la scheda', async () => {
    await act(async () => { root = createRoot(div); root.render(createElement(PaginaAgente)); });
    await act(async () => { scrivi('nome', 'Ora del Gusto, Piacenza'); });
    await act(async () => { bottone('Analizza')!.click(); });
    // La pagina sta ancora aspettando l'AD…
    expect(div.textContent).toContain('L’AD cerca social, recensioni e giornali');
    expect(chiamate.some((u) => u.includes('/api/agente/stato'))).toBe(false);
    // …e il pulsante c'è già.
    const pulsante = bottone('Aggiungi attività');
    expect(pulsante).toBeTruthy();
    expect(pulsante!.disabled).toBe(false);
    const scheda = div.querySelector('#scheda')!;
    expect(scheda.textContent).toContain('Ora del Gusto');
    expect(pulsante!.compareDocumentPosition(scheda) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
