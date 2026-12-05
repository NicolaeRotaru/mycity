/**
 * @vitest-environment jsdom
 */
/**
 * R08-003 — LA SETTIMANA SCRITTA TUTTA CHIUSA VUOL DIRE «CHIUSO SEMPRE»: L'EDITOR LO DICE.
 *
 * Per il sito sette giorni scritti e tutti vuoti (lib/store-hours.ts, `orariImpostati`) sono un negozio
 * chiuso sempre: nessun ordine, a nessuna ora. L'editor scriveva solo «Chiuso» giorno per giorno, e chi
 * ci finiva senza volerlo (la X sull'ultima fascia, dati salvati prima) non sapeva di non ricevere più
 * ordini. Ora lo dice, e solo in quel caso: non a chi non ha mai impostato gli orari, non a chi ha
 * anche un solo giorno aperto.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import StoreHoursEditor from '@/components/seller/StoreHoursEditor';
import { negozioPuoServire, type StoreHours } from '@/lib/store-hours';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SETTE_VUOTI: StoreHours = { sun: [], mon: [], tue: [], wed: [], thu: [], fri: [], sat: [] };
const FORNO: StoreHours = { ...SETTE_VUOTI, mon: [['09:00', '13:00']] };

let root: Root | null = null;
let box: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  box?.remove();
  root = null;
  box = null;
});

function apri(iniziale: StoreHours) {
  function Modulo() {
    const [orari, setOrari] = useState<StoreHours>(iniziale);
    return createElement(StoreHoursEditor, { value: orari, onChange: setOrari });
  }
  box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
  act(() => root!.render(createElement(Modulo)));
  const avviso = () => /Tutti i giorni sono chiusi: il negozio non riceve ordini/.test(box!.textContent ?? '');
  const togliFascia = (giorno: string) => {
    const riga = [...box!.querySelectorAll('span')].find((s) => s.textContent === giorno)!.parentElement as HTMLElement;
    const x = riga.querySelector('button[aria-label="Rimuovi orario"]');
    expect(x, 'pulsante non trovato').toBeTruthy();
    act(() => x!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  };
  return { avviso, togliFascia };
}

describe('R08-003 — la settimana tutta chiusa', () => {
  it('per la cassa sette giorni vuoti sono «chiuso sempre» (la regola che l’editor deve dire)', () => {
    expect(negozioPuoServire(SETTE_VUOTI, null, new Date(2026, 11, 9, 10))).toBe(false);
  });

  it('sette giorni scritti tutti vuoti: l’editor dice che il negozio non riceve ordini', () => {
    expect(apri(SETTE_VUOTI).avviso(), 'la settimana chiusa sempre non è detta da nessuna parte').toBe(true);
  });

  it('anche con dei giorni chiusi per data scritti accanto', () => {
    expect(apri({ ...SETTE_VUOTI, chiusure: ['2026-12-25'] } as unknown as StoreHours).avviso()).toBe(true);
  });

  it('tolta con la X l’ultima fascia di un negozio che gli orari li aveva: l’avviso compare subito', () => {
    const e = apri(FORNO);
    expect(e.avviso()).toBe(false);
    e.togliFascia('Lunedì');
    expect(e.avviso(), 'il negozio è diventato chiuso sempre senza dirlo').toBe(true);
  });

  it.each<[string, StoreHours]>([
    ['orari mai impostati', {}],
    ['due giorni vuoti e basta (per il sito «non impostati»)', { fri: [], sat: [] }],
    ['un giorno aperto', FORNO],
  ])('controprova — %s: nessun avviso di chiusura', (_caso, orari) => {
    expect(apri(orari).avviso()).toBe(false);
  });
});
