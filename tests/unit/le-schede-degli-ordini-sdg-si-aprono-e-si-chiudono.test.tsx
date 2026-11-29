/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * 29/11/2026 — LE SCHEDE DEGLI ORDINI DI SDG SI APRONO E SI CHIUDONO.
 *
 * Nicola, sulla pagina /admin/ordini-sdg: «vedi queste finestre che fanno da scheda del cliente, fai in modo che
 * si possa aprire e chiudere distribuendole nella pagina in modo intelligente e semplice visivamente».
 *
 *  · con più ordini le schede nascono chiuse: un riquadro con canone, visita, conferma e lo stato dei lavori;
 *  · un clic sul titolo apre la scheda, che prende tutta la riga della griglia; le altre restano chiuse;
 *  · il pulsante in fondo la chiude e riporta il fuoco sul titolo;
 *  · «Apri tutte» e «Chiudi tutte» fanno quello che dicono;
 *  · con un ordine solo la scheda nasce aperta.
 */

const stato = vi.hoisted(() => ({ ordini: [] as unknown[] }));

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: stato.ordini, isLoading: false, error: null }),
  useQueryClient: () => ({ invalidateQueries: async () => undefined }),
}));

function ordine(id: string, nome: string, extra: Record<string, unknown> = {}) {
  return {
    id, seller_id: `negozio-${id}`, nome_attivita: nome,
    dati_attivita: { indirizzo: 'Via Roma 1', citta: 'Piacenza', servizi: ['social', 'sito_web'] }, fascia: 'business',
    canone_centesimi: 60000, primo_mese_centesimi: 30000, visita_il: null, agente_email: null, lavoro: null,
    accettato_il: '2026-11-28T12:17:00.000Z', piano: { contenuti: [], note: [] }, piano_origine: 'sito',
    piano_completo_stato: 'pronto', lavoro_piano: null, piano_completo_errore: null, piano_completo_il: null,
    sito_stato: 'in_corso', creato_il: '2026-11-28T12:17:00.000Z', aggiornato_il: '2026-11-28T12:17:00.000Z',
    visita: 'Visita: lunedì 30 novembre alle 14:30', ...extra,
  };
}

const { default: OrdiniSdg } = await import('@/components/sdg/OrdiniSdg');

const accesi: Root[] = [];
async function monta() {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const div = document.createElement('div');
  document.body.appendChild(div);
  const root = createRoot(div);
  accesi.push(root);
  await act(async () => { root.render(createElement(OrdiniSdg)); });
  return div;
}
const scheda = (div: Element, nome: string) => div.querySelector(`article[aria-label="${nome}"]`) as HTMLElement;
const titolo = (div: Element, nome: string) => scheda(div, nome).querySelector('h2 button') as HTMLButtonElement;
const corpo = (div: Element, nome: string) => document.getElementById(titolo(div, nome).getAttribute('aria-controls')!) as HTMLElement;
const pulsante = (div: Element, testo: string) => [...div.querySelectorAll('button')].find((b) => b.textContent?.trim() === testo) as HTMLButtonElement;
const clic = (b: HTMLElement) => act(async () => { b.click(); });

beforeEach(() => {
  stato.ordini = [ordine('1', 'Movida Cafè'), ordine('2', 'Forno San Rocco', { fascia: 'base', canone_centesimi: 30000 })];
});
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
});

describe('le schede degli ordini di SDG', () => {
  it('con più ordini nascono chiuse, e il riquadro dice l’essenziale', async () => {
    const div = await monta();
    for (const nome of ['Movida Cafè', 'Forno San Rocco']) {
      expect(titolo(div, nome).getAttribute('aria-expanded')).toBe('false');
      expect(corpo(div, nome).hidden).toBe(true);
      expect(scheda(div, nome).className).not.toContain('col-span-full');
    }
    const riquadro = scheda(div, 'Movida Cafè').querySelector('header')!.textContent!;
    expect(riquadro).toContain('600 € al mese');
    expect(riquadro).toContain('lunedì 30 novembre alle 14:30');
    expect(riquadro).toContain('Piano pronto');
    expect(riquadro).toContain('Sito in preparazione');
    expect(riquadro).toContain('Analisi non scelto');
    expect(div.textContent).toContain('2 attività');
  });

  it('un clic sul titolo apre la scheda a tutta riga, le altre restano chiuse', async () => {
    const div = await monta();
    await clic(titolo(div, 'Movida Cafè'));
    expect(titolo(div, 'Movida Cafè').getAttribute('aria-expanded')).toBe('true');
    expect(corpo(div, 'Movida Cafè').hidden).toBe(false);
    expect(scheda(div, 'Movida Cafè').className).toContain('col-span-full');
    expect(corpo(div, 'Movida Cafè').textContent).toContain('Piano editoriale');
    expect(titolo(div, 'Forno San Rocco').getAttribute('aria-expanded')).toBe('false');
    expect(corpo(div, 'Forno San Rocco').hidden).toBe(true);
    expect(div.textContent).toContain('1 scheda aperta');
  });

  it('il pulsante in fondo chiude la scheda e riporta il fuoco sul titolo', async () => {
    const div = await monta();
    await clic(titolo(div, 'Movida Cafè'));
    const chiudi = [...corpo(div, 'Movida Cafè').querySelectorAll('button')].find((b) => b.textContent?.startsWith('Chiudi la scheda'))!;
    await clic(chiudi);
    expect(titolo(div, 'Movida Cafè').getAttribute('aria-expanded')).toBe('false');
    expect(corpo(div, 'Movida Cafè').hidden).toBe(true);
    expect(document.activeElement).toBe(titolo(div, 'Movida Cafè'));
  });

  it('«Apri tutte» e «Chiudi tutte» aprono e chiudono ogni scheda', async () => {
    const div = await monta();
    expect(pulsante(div, 'Chiudi tutte').disabled).toBe(true);
    await clic(pulsante(div, 'Apri tutte'));
    for (const nome of ['Movida Cafè', 'Forno San Rocco']) expect(corpo(div, nome).hidden).toBe(false);
    expect(pulsante(div, 'Apri tutte').disabled).toBe(true);
    await clic(pulsante(div, 'Chiudi tutte'));
    for (const nome of ['Movida Cafè', 'Forno San Rocco']) expect(corpo(div, nome).hidden).toBe(true);
  });

  it('con un ordine solo la scheda nasce aperta, senza i pulsanti per tutte', async () => {
    stato.ordini = [ordine('1', 'Movida Cafè')];
    const div = await monta();
    expect(titolo(div, 'Movida Cafè').getAttribute('aria-expanded')).toBe('true');
    expect(corpo(div, 'Movida Cafè').hidden).toBe(false);
    expect(pulsante(div, 'Apri tutte')).toBeUndefined();
  });
});
