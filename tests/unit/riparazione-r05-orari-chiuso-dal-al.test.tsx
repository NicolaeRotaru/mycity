/**
 * R05 — Con «chiuso fino al…» la scheda Orari non elenca un giorno alla volta: i giorni di fila diventano «Chiuso dal … al …».
 *
 * Casi (dato → atteso), con l'orologio al 10/12/2026:
 *  · tre giorni di fila → una sola frase «dal … al …»;
 *  · un giorno isolato → «Chiuso il …»;
 *  · due serie separate → due frasi;
 *  · giorni fuori ordine → la stessa serie;
 *  · 31/12 e 01/01 → una serie, con l'anno sul solo estremo dell'anno nuovo.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import HoursSection from '@/components/store-sections/HoursSection';
import type { SectionContext } from '@/components/store-sections/SectionContext';

const FORNO = { mon: [['08:00', '13:00']] };
const mostra = (chiusure: string[]) =>
  renderToStaticMarkup(createElement(HoursSection, { ctx: { store: { store_hours: { ...FORNO, chiusure } } } as unknown as SectionContext }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-10T09:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('la scheda Orari raggruppa i giorni chiusi di fila', () => {
  it('tre giorni di fila: una frase sola', () => {
    const html = mostra(['2026-12-21', '2026-12-22', '2026-12-23']);
    expect(html).toContain('Chiuso dal 21/12 al 23/12');
    expect(html).not.toContain('Chiuso il 22/12');
    expect(html).not.toContain('Chiuso il 21/12');
  });

  it('un giorno isolato resta «Chiuso il»', () => {
    const html = mostra(['2026-12-25']);
    expect(html).toContain('Chiuso il 25/12');
    expect(html).not.toContain('Chiuso dal');
  });

  it('due serie separate: due frasi, e il giorno isolato accanto', () => {
    const html = mostra(['2026-12-14', '2026-12-15', '2026-12-24', '2026-12-25', '2026-12-28']);
    expect(html).toContain('Chiuso dal 14/12 al 15/12 · Chiuso dal 24/12 al 25/12 · Chiuso il 28/12');
  });

  it('giorni fuori ordine: la serie si riconosce lo stesso', () => {
    const html = mostra(['2026-12-23', '2026-12-21', '2026-12-22']);
    expect(html).toContain('Chiuso dal 21/12 al 23/12');
  });

  it('il passaggio d\'anno è una serie, e l\'anno si scrive dove serve', () => {
    const html = mostra(['2026-12-31', '2027-01-01', '2027-01-02']);
    expect(html).toContain('Chiuso dal 31/12 al 02/01/2027');
    expect(html).not.toContain('Chiuso il 31/12');
  });
});
