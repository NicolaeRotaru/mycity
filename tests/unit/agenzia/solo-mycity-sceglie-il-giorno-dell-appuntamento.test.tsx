/**
 * @vitest-environment jsdom
 */
/**
 * 2/12/2026 — Nicola: dal link del venditore «la parte in cui deve prendere appuntamento deve essere disponibile anche
 * per la versione gratuita di MyCity», obbligatoria, prima ancora di poter accedere. Casi (dato → atteso):
 *  · «Solo MyCity» con giorni liberi → si vede «Quando ci vediamo?» col testo dell'appuntamento gratis, senza SDG;
 *  · si prova a entrare senza scegliere l'ora → «Scegli il giorno e l’ora dell’appuntamento.», nessuna richiesta parte;
 *  · calendario pieno → niente obbligo: la pagina dice «entra lo stesso».
 * Se qualcuno rimette il calendario solo per gli abbonamenti, il gratis non saprebbe dove scegliere il giorno che
 * il server pretende: questa prova diventa rossa (collaudo del 2/12).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('next/link', () => ({ default: ({ href, children, ...resto }: { href: string; children: React.ReactNode }) => <a href={href} {...resto}>{children}</a> }));

import ConfermaAbbonamento, { type FasciaDaConfermare } from '@/app/preventivo/[codice]/ConfermaAbbonamento';
import { APPUNTAMENTO_GRATIS, giorniDellaVisita } from '@/lib/agenzia/visita-sdg';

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

async function monta(giorni = giorniDellaVisita(new Date())) {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  contenitore = document.createElement('div');
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  await act(async () => {
    // 2/12/2026 — «Solo MyCity»: il venditore l'ha messo su MyCity, senza abbonamento e senza servizi.
    radice!.render(<ConfermaAbbonamento codice={'c'.repeat(64)} fasce={fasce} venditore={{ mycity: true, fascia: null, servizi: null }} consigliata="business" giorni={giorni} />);
  });
  return contenitore;
}

describe('«Solo MyCity» sceglie il giorno dell appuntamento dal link', () => {
  it('il calendario si vede, col testo dell appuntamento gratis e senza SDG', async () => {
    const c = await monta();
    expect(c.textContent).toContain('Quando ci vediamo?');
    expect(c.textContent).toContain(APPUNTAMENTO_GRATIS);
    expect(c.textContent).toContain('senza, non si entra');
    expect(c.querySelectorAll('input[name="ora-visita"]').length).toBeGreaterThan(0);
    expect(c.textContent).not.toContain('team creativo di SDG');
  });

  it('senza l ora non si entra e nessuna richiesta parte', async () => {
    const chiamate = vi.fn();
    vi.stubGlobal('fetch', chiamate);
    const c = await monta();
    await act(async () => {
      c.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(c.querySelector('[role="alert"]')?.textContent).toBe('Scegli il giorno e l’ora dell’appuntamento.');
    expect(chiamate).not.toHaveBeenCalled();
  });

  it('a calendario pieno niente obbligo: si entra lo stesso e lo chiamiamo noi', async () => {
    const c = await monta([]);
    expect(c.textContent).toContain('entra lo stesso');
    expect(c.textContent).not.toContain('senza, non si entra');
  });
});
