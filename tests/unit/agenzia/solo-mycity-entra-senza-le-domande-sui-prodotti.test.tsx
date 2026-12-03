/**
 * @vitest-environment jsdom
 */
/**
 * 3/12/2026 — Nicola ha chiesto le tre domande sui prodotti nel link del preventivo (mycity#413), poi le ha viste sul
 * telefono e ha detto di togliere tutto il riquadro «I prodotti del tuo negozio». Quanti prodotti e quando passare
 * li chiede lui al telefono e li scrive in Admin → Prodotti da inserire. Nel link (dato → atteso):
 *  · «Solo MyCity» o abbonamento → il riquadro e le sue domande non ci sono;
 *  · «Solo MyCity», ora scelta, email, password, condizioni, codice → si entra, e al server non va nessuna
 *    risposta sui prodotti (prima, senza le tre risposte, la conferma si fermava).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('next/link', () => ({ default: ({ href, children, ...resto }: { href: string; children: React.ReactNode }) => <a href={href} {...resto}>{children}</a> }));

import ConfermaAbbonamento, { type FasciaDaConfermare } from '@/app/preventivo/[codice]/ConfermaAbbonamento';
import { giorniDellaVisita } from '@/lib/agenzia/visita-sdg';

const fasce: FasciaDaConfermare[] = (['base', 'business', 'premium'] as const).map((id) => ({ id, nome: id, canone: '100,00 € al mese', primoMese: null, perChi: 'per chi', servizi: [] }));

let radice: Root | null = null;
let contenitore: HTMLDivElement | null = null;
afterEach(() => {
  act(() => radice?.unmount());
  contenitore?.remove();
  radice = null;
  contenitore = null;
  vi.unstubAllGlobals();
});

async function monta(gratis: boolean) {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  contenitore = document.createElement('div');
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  await act(async () => {
    radice!.render(
      // 3/12 — Dalla mycity#410 il venditore segna a parte MyCity e l'abbonamento: «Solo MyCity» è MyCity sì senza
      // abbonamento; l'altro caso è il Base segnato dal venditore.
      <ConfermaAbbonamento codice={'c'.repeat(64)} fasce={fasce} venditore={{ mycity: true, fascia: gratis ? null : 'base', servizi: null }} consigliata="base" giorni={giorniDellaVisita(new Date())} />,
    );
  });
  return contenitore;
}

const clic = async (el: Element | null) => {
  expect(el).toBeTruthy();
  await act(async () => { (el as HTMLInputElement).click(); });
};
const invia = async (c: HTMLElement) => {
  await act(async () => { c.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
};
/** Scrive in un campo controllato da React (il setter nativo, poi l'evento che React ascolta). */
const scrivi = async (el: Element | null, valore: string) => {
  expect(el).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, valore);
    el!.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const risposta = (corpo: unknown) => Promise.resolve({ ok: true, json: async () => corpo });

describe('«Solo MyCity» entra senza le domande sui prodotti', () => {
  it('il riquadro «I prodotti del tuo negozio» non c\'è, né con Solo MyCity né con un abbonamento', async () => {
    for (const gratis of [true, false]) {
      const c = await monta(gratis);
      expect(c.querySelector('[data-testid="prodotti-da-inserire"]')).toBeNull();
      expect(c.querySelector('input[name="quanti-prodotti"]')).toBeNull();
      expect(c.textContent).not.toContain('I prodotti del tuo negozio');
      expect(c.textContent).not.toContain('In che momento della giornata?');
      act(() => radice?.unmount());
      contenitore?.remove();
    }
  });

  it('con l\'ora scelta si entra, e al server non va nessuna risposta sui prodotti', async () => {
    const corpi: { percorso: string; corpo: Record<string, unknown> }[] = [];
    vi.stubGlobal('fetch', (url: string, init: { body: string }) => {
      const percorso = url.split('/').pop()!;
      corpi.push({ percorso, corpo: JSON.parse(init.body) });
      return percorso === 'codice' ? risposta({ ok: true, data: { gettone: 'g'.repeat(20) } }) : risposta({ ok: true, data: { url: null, entra: null, accessoInviato: true } });
    });
    const c = await monta(true);
    await clic(c.querySelector('input[name="ora-visita"]:not([disabled])'));
    await scrivi(c.querySelector('#email-titolare'), 'titolare@esempio.it');
    await scrivi(c.querySelector('#password-titolare'), 'una-password-lunga');
    await clic(c.querySelector('input[type="checkbox"].mt-1'));
    await invia(c);
    expect(c.querySelector('[role="alert"]')).toBeNull();
    expect(corpi.map((x) => x.percorso)).toEqual(['codice']);
    await scrivi(c.querySelector('#codice-email'), '123456');
    await invia(c);
    const accetta = corpi.find((x) => x.percorso === 'accetta');
    expect(accetta?.corpo.abbonamento).toBe('gratis');
    expect(accetta?.corpo).not.toHaveProperty('disponibilita');
    expect(accetta?.corpo).toHaveProperty('visita');
  });
});
