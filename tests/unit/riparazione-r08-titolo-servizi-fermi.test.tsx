/**
 * @vitest-environment jsdom
 */
/**
 * Il riquadro dei servizi fermi (scelti dal venditore) non fa una domanda a cui non si può rispondere.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('next/link', () => ({ default: ({ href, children, ...resto }: { href: string; children: React.ReactNode }) => <a href={href} {...resto}>{children}</a> }));

import ConfermaAbbonamento, { type FasciaDaConfermare } from '@/app/preventivo/[codice]/ConfermaAbbonamento';
import type { ScelteDelVenditore } from '@/lib/agenzia/scelte-del-venditore';

const fasce: FasciaDaConfermare[] = (['base', 'business', 'premium'] as const).map((id) => ({
  id, nome: id.charAt(0).toUpperCase() + id.slice(1), canone: '200,00 € al mese', primoMese: null, perChi: 'per chi', servizi: [],
}));

let radice: Root | null = null;
let contenitore: HTMLDivElement | null = null;
afterEach(() => {
  act(() => radice?.unmount());
  contenitore?.remove();
  radice = null;
  contenitore = null;
  vi.unstubAllGlobals();
});

async function monta(venditore: ScelteDelVenditore) {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  contenitore = document.createElement('div');
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  await act(async () => {
    radice!.render(<ConfermaAbbonamento codice={'c'.repeat(64)} fasce={fasce} venditore={venditore} consigliata="business" giorni={[]} />);
  });
  return contenitore;
}

describe('il riquadro dei servizi', () => {
  it('servizi fermi del venditore: titolo affermativo, non una domanda', async () => {
    const c = await monta({ mycity: true, fascia: 'business', servizi: ['sito_web'] });
    expect(c.querySelector('[data-riquadro="servizi"] legend')!.textContent).toBe('I servizi che prepariamo');
  });

  it('servizi da scegliere: resta la domanda', async () => {
    const c = await monta({ mycity: true, fascia: 'business', servizi: null });
    expect(c.querySelector('[data-riquadro="servizi"] legend')!.textContent).toBe('Di quali servizi hai bisogno?');
  });
});
