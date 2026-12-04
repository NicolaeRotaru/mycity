/**
 * @vitest-environment jsdom
 */
/**
 * Nel link del preventivo (app/preventivo/[codice]/ConfermaAbbonamento.tsx) il titolare legge come si disdice e che sul
 * venduto resta la commissione PRIMA di confermare l'abbonamento (4/12/2026).
 *
 * Prima la pagina mostrava canone e primo mese, e la spunta «Accetto le condizioni» portava a /terms, che degli
 * abbonamenti non parla: nessuna riga su disdetta e preavviso, nessuna sulla commissione. Casi (dato → atteso):
 *  · l'abbonamento lo sceglie il titolare (segnata la consigliata) → prima della spunta e del pulsante «Confermo il …»
 *    ci sono la disdetta coi giorni di preavviso del listino e la commissione col numero della costante dei conti veri;
 *    la spunta dice che accetta le condizioni dell'abbonamento scritte lì sopra;
 *  · il Business fermo del venditore, primo mese scontato → c'è anche «Il primo mese costa la metà.»;
 *  · lo stesso senza primo mese scontato → disdetta e commissione sì, il primo mese a metà no;
 *  · «Solo MyCity» del venditore → nessun abbonamento, nessuna condizione d'abbonamento (la commissione la dice già il
 *    riquadro di MyCity).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});

import ConfermaAbbonamento, { type FasciaDaConfermare } from '@/app/preventivo/[codice]/ConfermaAbbonamento';
import { CONDIZIONI } from '@/lib/agenzia/preventivo';
import { COMMISSIONE_PERCENTO } from '@/app/seller/earnings/commissione';
import type { ScelteDelVenditore } from '@/lib/agenzia/scelte-del-venditore';

const COMMISSIONE = new RegExp(`vendi tramite MyCity resta la commissione (del |dell')${COMMISSIONE_PERCENTO}%`);
const DISDETTA = `disdici quando vuoi, con ${CONDIZIONI.preavvisoGiorni} giorni di preavviso`;

const fasce = (primoMese: string | null): FasciaDaConfermare[] =>
  (['base', 'business', 'premium'] as const).map((id) => ({
    id, nome: id.charAt(0).toUpperCase() + id.slice(1), canone: '200,00 € al mese', primoMese, perChi: 'per chi', servizi: [],
  }));

let radice: Root | null = null;
let contenitore: HTMLDivElement | null = null;
afterEach(() => {
  act(() => radice?.unmount());
  contenitore?.remove();
  radice = null;
  contenitore = null;
});

async function monta(venditore: ScelteDelVenditore, primoMese: string | null = '100,00 €') {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  contenitore = document.createElement('div');
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  await act(async () => {
    radice!.render(createElement(ConfermaAbbonamento, { codice: 'c'.repeat(64), fasce: fasce(primoMese), venditore, consigliata: 'business', giorni: [] }));
  });
  return contenitore;
}

const vienePrima = (prima: Node, dopo: Node) => Boolean(prima.compareDocumentPosition(dopo) & Node.DOCUMENT_POSITION_FOLLOWING);
const riga = (r: HTMLElement, cerca: RegExp | string) =>
  [...r.querySelectorAll('li, p')].find((e) => (typeof cerca === 'string' ? (e.textContent ?? '').includes(cerca) : cerca.test(e.textContent ?? ''))) ?? null;
const spunta = (r: HTMLElement) => r.querySelector('form input[type="checkbox"]:not([name])') as HTMLInputElement;
const conferma = (r: HTMLElement) => r.querySelector('form button[type="submit"]') as HTMLButtonElement;

describe('la conferma dell’abbonamento dal link', () => {
  it('prima della spunta e del pulsante dice come si disdice e che sul venduto resta la commissione', async () => {
    const r = await monta({ mycity: null, fascia: null, servizi: null });
    expect(conferma(r).textContent).toContain('Confermo il Business');
    const disdetta = riga(r, DISDETTA);
    const commissione = riga(r, COMMISSIONE);
    expect(disdetta, 'la disdetta').not.toBeNull();
    expect(commissione, 'la commissione nelle condizioni dell’abbonamento').not.toBeNull();
    for (const [nome, el] of [['disdetta', disdetta!], ['commissione', commissione!]] as const) {
      expect(vienePrima(el, spunta(r)), `${nome} prima della spunta`).toBe(true);
      expect(vienePrima(el, conferma(r)), `${nome} prima del pulsante`).toBe(true);
    }
    expect(spunta(r).closest('label')!.textContent).toContain('condizioni del Business qui sopra');
  });

  it('col primo mese scontato lo dice, senza non lo promette', async () => {
    let r = await monta({ mycity: true, fascia: 'business', servizi: null }, '100,00 €');
    expect(riga(r, 'Il primo mese costa la metà.')).not.toBeNull();
    expect(riga(r, COMMISSIONE)).not.toBeNull();
    act(() => radice?.unmount());
    contenitore?.remove();
    r = await monta({ mycity: true, fascia: 'business', servizi: null }, null);
    expect(riga(r, DISDETTA)).not.toBeNull();
    expect(riga(r, COMMISSIONE)).not.toBeNull();
    expect(r.textContent).not.toContain('Il primo mese costa la metà.');
  });

  it('con «Solo MyCity» non mostra condizioni d’abbonamento', async () => {
    const r = await monta({ mycity: true, fascia: null, servizi: null });
    expect(r.querySelector('[data-riquadro="abbonamento"]')).toBeNull();
    expect(r.textContent).not.toContain(DISDETTA);
    expect(spunta(r).closest('label')!.textContent).not.toContain('qui sopra');
  });
});
