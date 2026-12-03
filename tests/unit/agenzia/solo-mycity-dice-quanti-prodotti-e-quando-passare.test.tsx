/**
 * @vitest-environment jsdom
 */
/**
 * 3/12/2026 — Nicola: prima di inserire i prodotti di un cliente «Solo MyCity» vuole sapere quanti sono e in che giorni
 * e fascia oraria può passare. Nel link del preventivo (dato → atteso):
 *  · «Solo MyCity» → si vedono le tre domande; con un abbonamento no;
 *  · ora dell'appuntamento scelta, quantità no → «Dicci più o meno quanti prodotti…», nessuna richiesta parte;
 *  · quantità scelta, nessun giorno → «Scegli almeno un giorno…», nessuna richiesta parte;
 *  · tutto compilato, codice dell'email scritto → la conferma manda al server le tre risposte (collaudo del 3/12:
 *    nessuna prova guardava il corpo inviato, e senza il campo il titolare entrava lo stesso, a risposte perse).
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

describe('«Solo MyCity» dice quanti prodotti e quando passare', () => {
  it('le domande ci sono solo con Solo MyCity', async () => {
    expect((await monta(true)).querySelector('[data-testid="prodotti-da-inserire"]')).toBeTruthy();
    act(() => radice?.unmount());
    expect((await monta(false)).querySelector('[data-testid="prodotti-da-inserire"]')).toBeNull();
  });

  it('senza quantità e senza giorni non si entra e nessuna richiesta parte', async () => {
    const chiamate = vi.fn();
    vi.stubGlobal('fetch', chiamate);
    const c = await monta(true);
    await clic(c.querySelector('input[name="ora-visita"]:not([disabled])'));
    await invia(c);
    expect(c.querySelector('[role="alert"]')?.textContent).toBe('Dicci più o meno quanti prodotti vuoi mettere online.');
    await clic(c.querySelector('input[name="quanti-prodotti"][value="21-50"]'));
    await invia(c);
    expect(c.querySelector('[role="alert"]')?.textContent).toBe('Scegli almeno un giorno in cui possiamo passare a inserire i prodotti.');
    expect(chiamate).not.toHaveBeenCalled();
  });

  it('tutto compilato: la conferma manda al server le tre risposte', async () => {
    const corpi: { percorso: string; corpo: Record<string, unknown> }[] = [];
    vi.stubGlobal('fetch', (url: string, init: { body: string }) => {
      const percorso = url.split('/').pop()!;
      corpi.push({ percorso, corpo: JSON.parse(init.body) });
      return percorso === 'codice' ? risposta({ ok: true, data: { gettone: 'g'.repeat(20) } }) : risposta({ ok: true, data: { url: null, entra: null, accessoInviato: true } });
    });
    const c = await monta(true);
    await clic(c.querySelector('input[name="ora-visita"]:not([disabled])'));
    await clic(c.querySelector('input[name="quanti-prodotti"][value="51-100"]'));
    await clic(c.querySelector('[data-testid="prodotti-da-inserire"] input[value="sab"]'));
    await clic(c.querySelector('[data-testid="prodotti-da-inserire"] input[value="mar"]'));
    await clic(c.querySelector('[data-testid="prodotti-da-inserire"] input[value="pomeriggio"]'));
    await scrivi(c.querySelector('#email-titolare'), 'titolare@esempio.it');
    await scrivi(c.querySelector('#password-titolare'), 'una-password-lunga');
    await clic(c.querySelector('input[type="checkbox"].mt-1'));
    await invia(c);
    expect(corpi.map((x) => x.percorso)).toEqual(['codice']);
    await scrivi(c.querySelector('#codice-email'), '123456');
    await invia(c);
    const accetta = corpi.find((x) => x.percorso === 'accetta');
    expect(accetta?.corpo.abbonamento).toBe('gratis');
    expect(accetta?.corpo.disponibilita).toEqual({ prodotti: '51-100', giorni: ['sab', 'mar'], momenti: ['pomeriggio'] });
  });
});
