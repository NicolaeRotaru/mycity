/**
 * @vitest-environment jsdom
 */
/**
 * R09-004 — «Finito per oggi» e «Chiuso da oggi fino a…» usavano il giorno in cui la pagina era stata
 * disegnata. Con la pagina lasciata aperta oltre la mezzanotte, il clic chiudeva ieri. Ora il giorno
 * si legge al momento del clic. Orologio finto: l'11/12 al disegno, il 12/12 al clic.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import StoreHoursEditor from '@/components/seller/StoreHoursEditor';
import type { StoreHours } from '@/lib/store-hours';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let div: HTMLDivElement;
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
afterEach(async () => {
  await act(async () => root.unmount());
  div.remove();
  vi.useRealTimers();
});

const SETTIMANA: StoreHours = { mon: [['09:00', '18:00']], tue: [['09:00', '18:00']], wed: [['09:00', '18:00']] } as StoreHours;

async function disegna() {
  vi.setSystemTime(new Date('2026-12-11T10:00:00Z'));
  const onChange = vi.fn();
  div = document.createElement('div');
  document.body.appendChild(div);
  root = createRoot(div);
  await act(async () => { root.render(createElement(StoreHoursEditor, { value: SETTIMANA, onChange })); });
  return onChange;
}
const bottone = (testo: RegExp) => [...div.querySelectorAll('button')].find((b) => testo.test(b.textContent ?? ''))!;
const chiusure = (onChange: ReturnType<typeof vi.fn>) =>
  ((onChange.mock.calls.at(-1)?.[0] as { chiusure?: string[] } | undefined)?.chiusure) ?? [];

describe('R09-004 · il giorno si legge al clic, non al disegno', () => {
  it('«Finito per oggi» dopo la mezzanotte chiude il giorno nuovo', async () => {
    const onChange = await disegna();
    vi.setSystemTime(new Date('2026-12-12T10:00:00Z'));
    await act(async () => { bottone(/^Finito per oggi$/).click(); });
    expect(onChange, 'controprova: il clic scrive').toHaveBeenCalledTimes(1);
    expect(chiusure(onChange)).toEqual(['2026-12-12']);
  });

  it('«Chiuso da oggi fino a questo giorno» parte dal giorno del clic', async () => {
    const onChange = await disegna();
    const campo = div.querySelector('#giorno-di-chiusura') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(campo, '2026-12-14');
      campo.dispatchEvent(new Event('input', { bubbles: true }));
    });
    vi.setSystemTime(new Date('2026-12-12T10:00:00Z'));
    await act(async () => { bottone(/Chiuso da oggi fino a questo giorno/).click(); });
    expect(onChange, 'controprova: il clic scrive').toHaveBeenCalledTimes(1);
    expect(chiusure(onChange)).toEqual(['2026-12-12', '2026-12-13', '2026-12-14']);
  });
});
