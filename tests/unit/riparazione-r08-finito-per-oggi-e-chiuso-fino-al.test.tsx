/**
 * @vitest-environment jsdom
 */
/**
 * R08-012 — «FINITO PER OGGI» E «CHIUSO FINO AL…» NELL'EDITOR DEGLI ORARI.
 *
 * Promessi ai negozi della prima ondata (registro dei fatti, negozi.prima-ondata): il forno finisce il
 * pane alle 11 e con un tocco non riceve più ordini per oggi, e domani riparte da solo; per le ferie
 * «chiuso fino al…». Prima c'erano solo gli orari della settimana e un giorno chiuso alla volta.
 * Tutti e due scrivono nei giorni chiusi per data (`store_hours.chiusure`), che la cassa legge già.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import StoreHoursEditor from '@/components/seller/StoreHoursEditor';
import { giorniDiChiusura, negozioPuoServire, type StoreHours } from '@/lib/store-hours';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Il forno: tutti i giorni 7-13. */
const MATTINA: [string, string][] = [['07:00', '13:00']];
const FORNO: StoreHours = { sun: MATTINA, mon: MATTINA, tue: MATTINA, wed: MATTINA, thu: MATTINA, fri: MATTINA, sat: MATTINA };
/** Orologio da parete di Piacenza (come romeNow). */
const ora = (mm: number, gg: number, h: number, m = 0) => new Date(2026, mm - 1, gg, h, m);

let root: Root | null = null;
let box: HTMLDivElement | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-10T10:00:00Z')); // giovedì 10/12, le 11:00 a Piacenza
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
  const pulsante = (testo: string) => [...box!.querySelectorAll('button')].find((b) => b.textContent?.trim().endsWith(testo)) as HTMLButtonElement | undefined;
  const premi = (testo: string) => {
    const b = pulsante(testo);
    expect(b, `manca il pulsante «${testo}»`).toBeTruthy();
    act(() => b!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  };
  const scriviData = (valore: string) => {
    const campo = box!.querySelector('input[type="date"]') as HTMLInputElement;
    const imposta = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      imposta.call(campo, valore);
      campo.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  return { ultimo: () => ultimo, pulsante, premi, scriviData, testo: () => box!.textContent ?? '' };
}

describe('R08-012 — «Finito per oggi»', () => {
  it('il forno finisce il pane alle 11: un tocco, e per oggi la cassa non vende più; domani riparte da solo', () => {
    const e = apri(FORNO);
    expect(negozioPuoServire(FORNO, null, ora(12, 10, 11)), 'controprova: alle 11 il forno è aperto').toBe(true);
    e.premi('Finito per oggi');
    const dopo = e.ultimo();
    expect(giorniDiChiusura(dopo)).toEqual(['2026-12-10']);
    expect(dopo.mon, 'gli orari della settimana non si toccano').toEqual(MATTINA);
    expect(negozioPuoServire(dopo, null, ora(12, 10, 11, 5)), 'dopo «finito per oggi» la veloce passa ancora').toBe(false);
    expect(negozioPuoServire(dopo, 'Domani · 9:00–11:00', ora(12, 10, 11, 5)), 'l’ordine per domani si prende').toBe(true);
    expect(negozioPuoServire(dopo, null, ora(12, 11, 8)), 'la mattina dopo il negozio non è ripartito').toBe(true);
    expect(e.testo()).toContain('Domani il negozio riparte da solo');
  });
});

describe('R08-012 — «Chiuso fino al…»', () => {
  it('chiuso da oggi fino a lunedì 14/12 compreso, con un tocco', () => {
    const e = apri(FORNO);
    e.scriviData('2026-12-14');
    e.premi('Chiuso da oggi fino a questo giorno');
    const dopo = e.ultimo();
    expect(giorniDiChiusura(dopo)).toEqual(['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14']);
    expect(dopo.tue).toEqual(MATTINA);
    expect(negozioPuoServire(dopo, null, ora(12, 14, 10))).toBe(false);
    expect(negozioPuoServire(dopo, null, ora(12, 15, 10)), 'il 15 il negozio riapre').toBe(true);
  });

  it('i giorni chiusi già scritti restano, senza doppioni', () => {
    const e = apri({ ...FORNO, chiusure: ['2026-12-12', '2026-12-25'] } as unknown as StoreHours);
    e.scriviData('2026-12-13');
    e.premi('Chiuso da oggi fino a questo giorno');
    expect(giorniDiChiusura(e.ultimo())).toEqual(['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-25']);
  });

  it('un anno sbagliato nel campo non scrive centinaia di giorni: il pulsante resta spento e dice perché', () => {
    const e = apri(FORNO);
    e.scriviData('2027-12-14');
    expect(e.pulsante('Chiuso da oggi fino a questo giorno')?.disabled).toBe(true);
    expect(e.testo()).toMatch(/al massimo 62 giorni di fila/);
    e.scriviData('2027-02-09'); // 62 giorni compreso oggi
    expect(e.pulsante('Chiuso da oggi fino a questo giorno')?.disabled).toBe(false);
  });
});
