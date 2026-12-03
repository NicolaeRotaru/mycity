/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

/**
 * 6. IL NOME NEL FUMETTO DEL SEGNAPOSTO — 3/12/2026 (collaudo del terzo giro di mycity#399). `bindTooltip(testo)` di
 * Leaflet 1.9.4 scrive il testo come HTML, e adesso il nome può essere lo store_name scelto da chiunque si iscrive da
 * /sell. Il nome deve arrivare al fumetto già ripulito. Qui gira il Leaflet vero (in jsdom crea la mappa senza
 * disegnarla) e si guarda cosa arriva a `bindTooltip` e `bindPopup`, e cosa finisce nel fumetto.
 */
vi.mock('leaflet/dist/leaflet.css', () => ({}));
const L = (await import('leaflet')).default;
const fumetti: unknown[] = [];
const tooltip = L.Layer.prototype.bindTooltip;
const popup = L.Layer.prototype.bindPopup;
vi.spyOn(L.Layer.prototype, 'bindTooltip').mockImplementation(function (this: InstanceType<typeof L.Layer>, ...a: Parameters<typeof tooltip>) { fumetti.push(a[0]); return tooltip.apply(this, a); });
vi.spyOn(L.Layer.prototype, 'bindPopup').mockImplementation(function (this: InstanceType<typeof L.Layer>, ...a: Parameters<typeof popup>) { fumetti.push(a[0]); return popup.apply(this, a); });

const { default: MappaClienti } = await import('@/components/agenti/MappaClienti');

describe('il nome nel fumetto della mappa', () => {
  it('un nome con HTML arriva al fumetto come testo, non come HTML', async () => {
    const div = document.createElement('div');
    document.body.appendChild(div);
    const root = createRoot(div);
    const cattivo = '<img src=x onerror="alert(1)">Bar';
    const c = { osm: 'mycity/x', nome: cattivo, tipo: 'bar', segmento: null, indirizzo: null, telefono: null, sito: null, lat: 45.05, lon: 9.69, distanzaM: null, punteggio: null, perche: null, offerta: null, mappa: null, dossier: null, settimana: null, inFila: true, stato: 'iscritta', presa: 'libera', suMyCity: true };
    await act(async () => { root.render(createElement(MappaClienti, { clienti: [c as never], scelto: null, onScegli: () => undefined })); });
    for (let i = 0; i < 40 && !fumetti.length; i++) await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(fumetti.length).toBeGreaterThan(0);
    for (const f of fumetti) expect(typeof f === 'string' ? f : (f as HTMLElement).outerHTML).not.toContain('<img');
    // Quello che si legge nel fumetto è il nome intero, come testo.
    const s = document.createElement('span');
    if (typeof fumetti[0] === 'string') s.innerHTML = fumetti[0]; else s.appendChild((fumetti[0] as HTMLElement).cloneNode(true));
    expect(s.textContent).toBe(cattivo);
    expect(s.querySelector('img')).toBeNull();
    act(() => root.unmount());
    div.remove();
  });
});
