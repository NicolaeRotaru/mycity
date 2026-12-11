/**
 * @vitest-environment jsdom
 */
/**
 * 28/11/2026 (onda3, cucitura B) — R12-009: I GIORNI CHIUSI PER DATA SI SCRIVONO E SI VEDONO.
 *
 * R12 ha insegnato alla cassa i giorni chiusi per data (`store_hours.chiusure`, «AAAA-MM-GG»): a
 * Natale il forno non vende consegne. Ma nessuno poteva scriverli, e nessuno li mostrava:
 *  · l'editor degli orari del negozio non aveva il campo («Chiuso il…»);
 *  · la scheda «Orari di apertura» della vetrina diceva l'orario del venerdì anche il 25/12;
 *  · la scheda prodotto diceva «aperto» (promessaDiConsegna guardava solo la settimana), e «riapre
 *    alle 16:30» per un giorno in cui il negozio non apre.
 * Qui i tre pezzi. Quali festivi chiudano da soli resta una scelta di Nicola: qui c'è solo «il
 * negozio ha detto chiuso quel giorno».
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import StoreHoursEditor from '@/components/seller/StoreHoursEditor';
import HoursSection from '@/components/store-sections/HoursSection';
import type { SectionContext } from '@/components/store-sections/SectionContext';
import { promessaDiConsegna, quandoRiapre, rigaConsegnaDellaScheda } from '@/lib/promessa-consegna';
import { giorniDiChiusura, type StoreHours } from '@/lib/store-hours';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Il forno: dal lunedì al sabato 9-13 e 16:30-19:30. */
const FORNO: StoreHours = {
  mon: [['09:00', '13:00'], ['16:30', '19:30']],
  tue: [['09:00', '13:00'], ['16:30', '19:30']],
  wed: [['09:00', '13:00'], ['16:30', '19:30']],
  thu: [['09:00', '13:00'], ['16:30', '19:30']],
  fri: [['09:00', '13:00'], ['16:30', '19:30']],
  sat: [['09:00', '13:00'], ['16:30', '19:30']],
  sun: [],
};
const NATALE = { ...FORNO, chiusure: ['2026-12-25'] } as unknown as StoreHours;
/** Orologio da parete di Piacenza (come romeNow). Il 25/12/2026 è un venerdì. */
const ora = (mm: number, gg: number, h: number, m = 0) => new Date(2026, mm - 1, gg, h, m);

describe('la scheda prodotto e il giorno chiuso per data', () => {
  it('a Natale alle 10:00 il forno è chiuso, e riapre il 26 (non «alle 16:30»)', () => {
    expect(promessaDiConsegna({ idoneoExpress: true, disponibile: true, orari: FORNO, adesso: ora(12, 25, 10) }).tipo).not.toBe('chiuso');
    const p = promessaDiConsegna({ idoneoExpress: true, disponibile: true, orari: NATALE, adesso: ora(12, 25, 10) });
    expect(p).toEqual({ tipo: 'chiuso', riapre: 'domani alle 09:00' });
    expect(quandoRiapre(NATALE, ora(12, 25, 12, 30))).toBe('domani alle 09:00');
    expect(rigaConsegnaDellaScheda({ esaurito: false, orari: NATALE, adesso: ora(12, 25, 10), veloce: null })).toMatch(
      /^Il negozio è chiuso ora, riapre domani alle 09:00/,
    );
  });

  it('la vigilia alle 20:00 «riapre» salta Natale: sabato, non venerdì', () => {
    expect(quandoRiapre(FORNO, ora(12, 24, 20))).toBe('domani alle 09:00');
    expect(quandoRiapre(NATALE, ora(12, 24, 20))).toBe('sabato alle 09:00');
  });

  it('un negozio senza orari settimanali che ha scritto solo il giorno chiuso, quel giorno è chiuso', () => {
    const soloChiusura = { chiusure: ['2026-12-25'] };
    expect(promessaDiConsegna({ idoneoExpress: false, disponibile: true, orari: soloChiusura, adesso: ora(12, 25, 10) }).tipo).toBe('chiuso');
    expect(promessaDiConsegna({ idoneoExpress: false, disponibile: true, orari: soloChiusura, adesso: ora(12, 24, 10) }).tipo).toBe('standard');
  });
});

describe('la scheda «Orari di apertura» della vetrina', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-25T09:00:00Z')); // le 10:00 di Natale a Piacenza
  });
  afterEach(() => vi.useRealTimers());

  const mostra = (store_hours: unknown) =>
    renderToStaticMarkup(createElement(HoursSection, { ctx: { store: { store_hours } } as unknown as SectionContext }));

  it('il giorno chiuso dice «Chiuso oggi», non «Aperto ora», e mostra i prossimi giorni chiusi', () => {
    expect(mostra(FORNO)).toContain('Aperto ora');
    const html = mostra({ ...FORNO, chiusure: ['2026-11-01', '2026-12-25', '2026-12-26', '2027-01-06'] });
    expect(html).toContain('Chiuso oggi');
    expect(html).not.toContain('Aperto ora');
    expect(html).toContain('Chiuso dal 25/12 al 26/12');
    expect(html, 'i giorni di fila non si scrivono più uno per uno').not.toContain('Chiuso il 25/12');
    expect(html).toContain('Chiuso il 06/01/2027');
    expect(html, 'un giorno già passato non si mostra').not.toContain('01/11');
  });

  it('anche senza orari settimanali, un giorno chiuso scritto si vede', () => {
    const html = mostra({ chiusure: ['2026-12-31'] });
    expect(html).toContain('Chiuso il 31/12');
    expect(html).not.toContain('Lunedì');
    expect(mostra({})).toBe('');
  });
});

describe('l’editor degli orari del negozio scrive i giorni chiusi', () => {
  let root: Root | null = null;
  let box: HTMLDivElement | null = null;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T09:00:00Z'));
  });
  afterEach(() => {
    if (root) act(() => root!.unmount());
    box?.remove();
    root = null;
    box = null;
    vi.useRealTimers();
  });

  function apri(iniziale: StoreHours) {
    let ultimo: StoreHours = iniziale;
    function Modulo() {
      const [orari, setOrari] = useState<StoreHours>(iniziale);
      return createElement(StoreHoursEditor, { value: orari, onChange: (n: StoreHours) => { ultimo = n; setOrari(n); } });
    }
    box = document.createElement('div');
    document.body.appendChild(box);
    root = createRoot(box);
    act(() => root!.render(createElement(Modulo)));
    const data = () => box!.querySelector('input[type="date"]') as HTMLInputElement;
    const scrivi = (valore: string) => {
      const imposta = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      act(() => {
        imposta.call(data(), valore);
        data().dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    const premi = (b: Element | null | undefined) => {
      expect(b, 'pulsante non trovato').toBeTruthy();
      act(() => b!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    };
    const aggiungi = () => [...box!.querySelectorAll('button')].find((b) => b.textContent?.includes('Chiuso questo giorno')) as HTMLButtonElement;
    return { ultimo: () => ultimo, data, scrivi, premi, aggiungi, box: () => box! };
  }

  it('si sceglie Natale, compare nell’elenco, si toglie con la X', () => {
    const e = apri(FORNO);
    expect(e.data(), 'l’editor non ha il campo del giorno chiuso').not.toBeNull();
    expect(e.data().min).toBe('2026-12-10');
    e.scrivi('2026-12-25');
    e.premi(e.aggiungi());
    expect(giorniDiChiusura(e.ultimo())).toEqual(['2026-12-25']);
    expect(e.ultimo().mon, 'gli orari della settimana non si toccano').toEqual(FORNO.mon);
    expect(e.box().textContent).toContain('Chiuso il 25/12/2026');

    e.scrivi('2026-12-26');
    e.premi(e.aggiungi());
    expect(giorniDiChiusura(e.ultimo())).toEqual(['2026-12-25', '2026-12-26']);

    e.premi(e.box().querySelector('button[aria-label="Togli la chiusura del 25/12/2026"]'));
    expect(giorniDiChiusura(e.ultimo())).toEqual(['2026-12-26']);
    e.premi(e.box().querySelector('button[aria-label="Togli la chiusura del 26/12/2026"]'));
    expect(e.ultimo()).not.toHaveProperty('chiusure');
  });

  it('un giorno già passato non si aggiunge', () => {
    const e = apri(FORNO);
    e.scrivi('2026-12-01');
    expect(e.aggiungi().disabled).toBe(true);
    e.premi(e.aggiungi());
    expect(giorniDiChiusura(e.ultimo())).toEqual([]);
  });

  it('cambiare gli orari di un giorno tiene i giorni chiusi', () => {
    const e = apri({ ...FORNO, chiusure: ['2026-12-25'] } as unknown as StoreHours);
    const lunedi = [...e.box().querySelectorAll('span')].find((s) => s.textContent === 'Lunedì')!.parentElement!;
    e.premi([...lunedi.querySelectorAll('button')].find((b) => b.textContent === 'Chiudi'));
    expect(e.ultimo().mon).toEqual([]);
    expect(giorniDiChiusura(e.ultimo())).toEqual(['2026-12-25']);
  });
});
