/**
 * @vitest-environment jsdom
 */
/**
 * Al passo del codice il riepilogo ricorda anche il negozio su MyCity, lo chiama come il primo passo
 * («il tuo negozio su MyCity», mai «Solo MyCity») e il link dice «Cambia email o appuntamento» quando le scelte
 * le ha fissate il venditore. E il riquadro dei servizi fermi non fa una domanda a cui non si può rispondere.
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
const scrivi = async (campo: HTMLInputElement, valore: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(campo, valore);
    campo.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

/** Compila il primo passo e manda: il codice (finto) parte e si arriva al passo del codice. */
async function finoAlCodice(venditore: ScelteDelVenditore) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { gettone: 'g'.repeat(20) } }))));
  const c = await monta(venditore);
  await scrivi(c.querySelector('#email-titolare') as HTMLInputElement, 'titolare@esempio.it');
  await scrivi(c.querySelector('#password-titolare') as HTMLInputElement, 'una-password-lunga');
  const accetto = [...c.querySelectorAll('input[type="checkbox"]')].find((x) => x.closest('label')?.textContent?.includes('Accetto'));
  await act(async () => { (accetto as HTMLElement).click(); });
  // dove i servizi li sceglie il titolare ne serve almeno uno
  const servizio = c.querySelector('input[name="servizi"]') as HTMLElement | null;
  if (servizio) await act(async () => { servizio.click(); });
  await act(async () => { c.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(c.querySelector('#codice-email'), 'non si è arrivati al passo del codice').not.toBeNull();
  return c;
}
const riepilogo = (c: HTMLElement) => c.querySelector('form[aria-label="Scrivi il codice"] p')!.textContent ?? '';
const linkCambia = (c: HTMLElement) => (c.querySelector('form[aria-label="Scrivi il codice"] p button') as HTMLElement).textContent;

describe('il riepilogo del passo del codice', () => {
  it('Business più MyCity: dice tutti e due, e il negozio ha il nome del primo passo', async () => {
    const c = await finoAlCodice({ mycity: true, fascia: 'business', servizi: ['sito_web'] });
    expect(riepilogo(c)).toContain('Business');
    expect(riepilogo(c)).toContain('il tuo negozio su MyCity');
  });

  it('solo MyCity gratis: niente «Solo MyCity», lo stesso nome del primo passo', async () => {
    const c = await finoAlCodice({ mycity: true, fascia: null, servizi: null });
    expect(riepilogo(c)).not.toContain('Solo MyCity');
    expect(riepilogo(c)).toContain('il tuo negozio su MyCity');
  });

  it('scelte fissate dal venditore: il link dice cosa si può cambiare davvero', async () => {
    const c = await finoAlCodice({ mycity: true, fascia: 'business', servizi: ['sito_web'] });
    expect(linkCambia(c)).toBe('Cambia email o appuntamento');
  });

  it('scelte lasciate al titolare: il link resta «Cambia»', async () => {
    const c = await finoAlCodice({ mycity: null, fascia: null, servizi: null });
    expect(linkCambia(c)).toBe('Cambia');
  });
});
