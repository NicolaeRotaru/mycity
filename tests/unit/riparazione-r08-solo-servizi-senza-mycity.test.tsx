/**
 * @vitest-environment jsdom
 */
/**
 * Chi ha scelto solo i servizi (MyCity «no») non deve leggere «entri gratis» né «vendere da subito»:
 *  · sotto «Su MyCity» la frase dice che il negozio non va sul marketplace;
 *  · la scheda del Base non promette la vendita;
 *  · dopo la conferma la pagina non dice «poi va online».
 * Con MyCity sì restano i testi di prima.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('next/link', () => ({ default: ({ href, children, ...resto }: { href: string; children: React.ReactNode }) => <a href={href} {...resto}>{children}</a> }));

import ConfermaAbbonamento, { type FasciaDaConfermare } from '@/app/preventivo/[codice]/ConfermaAbbonamento';
import type { ScelteDelVenditore } from '@/lib/agenzia/scelte-del-venditore';

const fasce: FasciaDaConfermare[] = (['base', 'business', 'premium'] as const).map((id) => ({
  id,
  nome: id.charAt(0).toUpperCase() + id.slice(1),
  canone: '100,00 € al mese',
  primoMese: null,
  perChi: id === 'base' ? 'Per essere online e vendere da subito, con un aiuto costante ma leggero.' : 'per chi',
  servizi: [],
}));

let radice: Root | null = null;
let contenitore: HTMLDivElement | null = null;
afterEach(() => {
  act(() => radice?.unmount());
  contenitore?.remove();
  radice = null;
  contenitore = null;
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

describe('solo i servizi: i testi non si contraddicono', () => {
  it('MyCity «no» dal venditore: niente «entri gratis», una frase che dice che il negozio non va sul marketplace', async () => {
    const c = await monta({ mycity: false, fascia: 'base', servizi: ['sito_web'] });
    const riquadro = c.querySelector('[data-riquadro="mycity"]')!.textContent ?? '';
    expect(riquadro).not.toContain('entri gratis');
    expect(riquadro).toContain('Hai scelto solo i servizi: il negozio non va sul marketplace.');
  });

  it('MyCity «no»: la scheda del Base non promette di vendere', async () => {
    const c = await monta({ mycity: false, fascia: 'base', servizi: ['sito_web'] });
    const base = c.querySelector('[data-fascia="base"]')!.textContent ?? '';
    expect(base).not.toMatch(/vendere|vendita/i);
    // al posto della promessa di vendere, una frase che dice cosa c'è davvero (foto, sito, social)
    expect(base).toContain('foto, sito e social');
  });

  it('MyCity «sì»: restano la frase «entri gratis» e il Base che vende', async () => {
    const c = await monta({ mycity: true, fascia: 'base', servizi: ['sito_web'] });
    expect(c.querySelector('[data-riquadro="mycity"]')!.textContent).toContain('Su MyCity entri gratis. L’abbonamento ai servizi è a parte');
    expect(c.querySelector('[data-fascia="base"]')!.textContent).toContain('vendere da subito');
  });

  it('la pagina dopo la conferma dice «poi va online» solo a chi sta su MyCity', () => {
    const src = readFileSync('app/preventivo/[codice]/(demo)/abbonamento/page.tsx', 'utf8');
    const i = src.indexOf('poi va online');
    expect(i).toBeGreaterThan(-1);
    // la frase sta dentro una scelta legata a MyCity, non scritta per tutti
    const prima = src.slice(Math.max(0, i - 250), i);
    expect(prima).toMatch(/mycity/i);
  });
});
