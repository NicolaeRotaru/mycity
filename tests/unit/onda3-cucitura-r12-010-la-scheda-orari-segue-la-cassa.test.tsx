import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import HoursSection from '@/components/store-sections/HoursSection';
import { negozioPuoServire, orariImpostati } from '@/lib/store-hours';
import type { SectionContext } from '@/components/store-sections/SectionContext';

/**
 * 28/11/2026 (onda3, cucitura B) — R12-010: LA SCHEDA «ORARI DI APERTURA» SEGUE LA REGOLA DELLA CASSA.
 *
 * Un negozio che ha scritto solo uno o due giorni, vuoti («Chiudi» su lunedì e martedì) e nient'altro:
 * per la cassa e per l'editor è «senza orari» (`orariImpostati` = null: ordini a qualunque ora). La
 * scheda pubblica del negozio guardava invece «c'è almeno un giorno scritto?» e gli scriveva «Chiuso»
 * tutti e sette i giorni, mentre la cassa vendeva. Quale soglia sia giusta lo decide Nicola (R12-004):
 * qui la scheda dice la stessa cosa della cassa, qualunque essa sia.
 */

const ctx = (store_hours: unknown) => ({ store: { store_hours } }) as unknown as SectionContext;
const mostra = (store_hours: unknown) => renderToStaticMarkup(createElement(HoursSection, { ctx: ctx(store_hours) }));

describe('onda3 cucitura R12-010 · la scheda degli orari e la cassa dicono la stessa cosa', () => {
  it('due giorni scritti vuoti: la cassa vende a qualunque ora, la scheda non scrive «Chiuso» tutta la settimana', () => {
    const dueGiorniChiusi = { mon: [], tue: [] };
    expect(orariImpostati(dueGiorniChiusi)).toBeNull();
    expect(negozioPuoServire(dueGiorniChiusi, undefined, new Date(2026, 11, 2, 10, 0))).toBe(true);
    expect(mostra(dueGiorniChiusi)).toBe('');
  });

  it('una settimana scritta tutta chiusa (le ferie): la cassa non vende e la scheda dice «Chiuso»', () => {
    const ferie = { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [] };
    expect(orariImpostati(ferie)).not.toBeNull();
    const html = mostra(ferie);
    expect(html).toContain('Orari di apertura');
    expect(html).toContain('Chiuso');
  });

  it('orari veri: la scheda c’è, con le ore', () => {
    const html = mostra({ mon: [['09:00', '13:00']], sat: [['09:00', '12:30']] });
    expect(html).toContain('Orari di apertura');
    expect(html).toContain('09:00 – 13:00');
  });
});
