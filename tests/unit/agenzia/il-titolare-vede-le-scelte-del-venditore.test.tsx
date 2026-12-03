/**
 * @vitest-environment jsdom
 */
/**
 * 2/12/2026 — Nicola, sul modulo del venditore e sul link del preventivo: «si può selezionare MyCity o i servizi, ma uno
 * non esclude l'altro»; «se il venditore non ha selezionato i servizi il cliente deve poterli selezionare»; il titolare
 * «non deve poter cambiare ciò che ha scelto il venditore, può solo vedere». Casi (dato → atteso):
 *  · venditore: Business, MyCity sì, Sito → il titolare vede solo il Business, MyCity e il Sito, con «Scelto col
 *    venditore», e nessuna casella per cambiarli; la richiesta del codice porta proprio quelli;
 *  · venditore: MyCity sì, nessun abbonamento («Solo MyCity») → 3/12, Nicola: «il cliente non può cambiare ciò che
 *    aveva selezionato il venditore». Si vede MyCity fermo con «Scelto col venditore»; nessun abbonamento e nessun
 *    servizio da toccare; la richiesta parte gratis. Prima il titolare poteva toccare il Base e aggiungere i servizi;
 *  · venditore: Base, solo i servizi (MyCity no), servizi vuoti → MyCity «no» fermo, Base fermo, i servizi li sceglie lui;
 *  · niente segnato (modulo 12) → MyCity è una casella già spuntata, niente «Nessun abbonamento», la consigliata segnata.
 * Il server rifà gli stessi controlli: tests/unit/il-titolare-entra-col-codice-dell-email.test.ts.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('next/link', () => ({ default: ({ href, children, ...resto }: { href: string; children: React.ReactNode }) => <a href={href} {...resto}>{children}</a> }));

import ConfermaAbbonamento, { SCELTO_COL_VENDITORE, type FasciaDaConfermare } from '@/app/preventivo/[codice]/ConfermaAbbonamento';
import { MYCITY_NON_LETTO, SOLO_MYCITY_DEL_VENDITORE, cosaSceglieIlTitolare, mycityNonAccettabile, sceltaDelTitolareRifiutata, type ScelteDelVenditore } from '@/lib/agenzia/scelte-del-venditore';
import { introduzione } from '@/lib/agenzia/introduzione-del-link';

const fasce: FasciaDaConfermare[] = (['base', 'business', 'premium'] as const).map((id) => ({ id, nome: id.charAt(0).toUpperCase() + id.slice(1), canone: '100,00 € al mese', primoMese: null, perChi: 'per chi', servizi: [] }));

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
  // Calendario pieno: non serve scegliere l'ora per arrivare alla richiesta del codice.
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
const clicca = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click(); }); };
const manda = async (c: HTMLElement) => {
  await act(async () => { c.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
};
async function compila(c: HTMLElement) {
  await scrivi(c.querySelector('#email-titolare') as HTMLInputElement, 'titolare@esempio.it');
  await scrivi(c.querySelector('#password-titolare') as HTMLInputElement, 'una-password-lunga');
  await clicca([...c.querySelectorAll('input[type="checkbox"]')].find((x) => x.closest('label')?.textContent?.includes('Accetto')) ?? null);
}

describe('2/12: il titolare vede quello che ha segnato il venditore, e sceglie solo il resto', () => {
  it('Business, MyCity sì e il Sito dal venditore: si vedono fermi, e la richiesta porta proprio quelli', async () => {
    const corpi: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, o: { body: string }) => { corpi.push(JSON.parse(o.body)); return new Response(JSON.stringify({ ok: true, data: { gettone: 'g'.repeat(20) } })); }));
    const c = await monta({ mycity: true, fascia: 'business', servizi: ['sito_web'] });
    // MyCity: fermo sul sì, nessuna casella.
    expect(c.querySelector('[data-mycity="si"]')?.textContent).toContain(SCELTO_COL_VENDITORE);
    expect(c.querySelector('input[name="mycity"]')).toBeNull();
    // L'abbonamento: solo il Business, senza scelta.
    expect(c.querySelectorAll('input[name="fascia"]')).toHaveLength(0);
    expect([...c.querySelectorAll('[data-fascia]')].map((x) => x.getAttribute('data-fascia'))).toEqual(['business']);
    expect(c.querySelector('[data-fascia="business"]')?.textContent).toContain(SCELTO_COL_VENDITORE);
    // I servizi: si vede il Sito, senza caselle.
    expect(c.querySelectorAll('input[name="servizi"]')).toHaveLength(0);
    expect([...c.querySelectorAll('[data-servizio]')].map((x) => x.getAttribute('data-servizio'))).toEqual(['sito_web']);
    await compila(c);
    await manda(c);
    expect(corpi).toEqual([{ email: 'titolare@esempio.it', abbonamento: 'business', mycity: true }]);
  });

  it('«Solo MyCity» dal venditore: MyCity fermo, nessun abbonamento né servizio da toccare, la richiesta parte gratis', async () => {
    const corpi: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, o: { body: string }) => { corpi.push(JSON.parse(o.body)); return new Response(JSON.stringify({ ok: true, data: { gettone: 'g'.repeat(20) } })); }));
    const c = await monta({ mycity: true, fascia: null, servizi: null });
    expect(c.querySelector('[data-mycity="si"]')?.textContent).toContain(SCELTO_COL_VENDITORE);
    expect(c.querySelector('input[name="mycity"]')).toBeNull();
    expect(c.querySelector('[data-riquadro="abbonamento"]')).toBeNull();
    expect(c.querySelectorAll('input[name="fascia"]')).toHaveLength(0);
    expect(c.querySelector('[data-fascia]')).toBeNull();
    expect(c.querySelector('[data-riquadro="servizi"]')).toBeNull();
    expect(c.querySelectorAll('input[name="servizi"]')).toHaveLength(0);
    await compila(c);
    await manda(c);
    expect(c.querySelector('[role="alert"]')).toBeNull();
    expect(corpi).toEqual([{ email: 'titolare@esempio.it', abbonamento: 'gratis', mycity: true }]);
  });

  it('«Solo MyCity» dal venditore: il server rifiuta un abbonamento aggiunto dal titolare', () => {
    const v = { mycity: true, fascia: null, servizi: null } as const;
    expect(sceltaDelTitolareRifiutata(v, { fascia: 'base', mycity: true })).toBe(SOLO_MYCITY_DEL_VENDITORE);
    expect(sceltaDelTitolareRifiutata(v, { fascia: 'premium', mycity: true, servizi: ['social'] })).toBe(SOLO_MYCITY_DEL_VENDITORE);
    expect(sceltaDelTitolareRifiutata(v, { fascia: null, mycity: true })).toBeNull();
    // Il resto non cambia: senza venditore (modulo 12) l'abbonamento lo sceglie il titolare.
    expect(sceltaDelTitolareRifiutata({ mycity: null, fascia: null, servizi: null }, { fascia: 'base', mycity: true })).toBeNull();
    expect(cosaSceglieIlTitolare(v)).toEqual({ mycity: false, fascia: false, servizi: false, senzaAbbonamento: true });
  });

  it('«Solo MyCity» dal venditore: la frase in alto non promette più «tutti e due» né un abbonamento dal link', async () => {
    const c = await monta({ mycity: true, fascia: null, servizi: null });
    const testo = c.querySelector('[data-riquadro="mycity"]')?.textContent ?? '';
    expect(testo).toContain('senza abbonamento: l’hai scelto col nostro venditore');
    expect(testo).not.toContain('puoi avere tutti e due');
  });

  it('3/12 (collaudo): profilo non letto e nessun abbonamento del venditore → un abbonamento del titolare aspetta', () => {
    const p = { mycityNonLetto: true, fasciaScelta: null };
    expect(mycityNonAccettabile(p, undefined, 'business')).toBe(MYCITY_NON_LETTO);
    expect(mycityNonAccettabile(p, undefined, null)).toBeNull();
    expect(mycityNonAccettabile(p, undefined)).toBeNull();
    // Con un abbonamento del venditore il controllo sulla fascia l'ha già fatto `sceltaDelTitolareRifiutata`.
    expect(mycityNonAccettabile({ mycityNonLetto: true, fasciaScelta: 'base' }, undefined, 'base')).toBeNull();
    expect(mycityNonAccettabile({ fasciaScelta: null }, undefined, 'business')).toBeNull();
  });

  it('Base e solo i servizi dal venditore, servizi vuoti: MyCity «no» e Base fermi, i servizi li sceglie lui', async () => {
    const corpi: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, o: { body: string }) => { corpi.push(JSON.parse(o.body)); return new Response(JSON.stringify({ ok: true, data: { gettone: 'g'.repeat(20) } })); }));
    const c = await monta({ mycity: false, fascia: 'base', servizi: null });
    expect(c.querySelector('[data-mycity="no"]')?.textContent).toContain('Solo i servizi, senza MyCity');
    expect(c.querySelector('input[name="mycity"]')).toBeNull();
    expect([...c.querySelectorAll('[data-fascia]')].map((x) => x.getAttribute('data-fascia'))).toEqual(['base']);
    expect(c.querySelectorAll('input[name="servizi"]')).toHaveLength(4);
    await clicca(c.querySelector('input[name="servizi"][value="social"]'));
    await compila(c);
    await manda(c);
    expect(corpi).toEqual([{ email: 'titolare@esempio.it', abbonamento: 'base', mycity: false }]);
  });

  it('niente segnato (modulo 12): MyCity è una casella spuntata che si può togliere, niente gratis, la consigliata segnata', async () => {
    const c = await monta({ mycity: null, fascia: null, servizi: null });
    const casella = c.querySelector('input[name="mycity"]') as HTMLInputElement;
    expect(casella.checked).toBe(true);
    await clicca(casella);
    expect(casella.checked).toBe(false);
    expect(c.querySelector('input[name="fascia"][value="gratis"]')).toBeNull();
    expect((c.querySelector('input[name="fascia"][value="business"]') as HTMLInputElement).checked).toBe(true);
    expect(c.querySelector('[data-fascia="business"]')?.textContent).toContain('Consigliato');
    expect(c.textContent).not.toContain(SCELTO_COL_VENDITORE);
  });

  it('la frase sotto il titolo dice cosa è già scelto e cosa resta', () => {
    expect(introduzione({ mycity: true, fascia: null, servizi: null })).toContain('senza abbonamento: lo trovi già segnato, e non si cambia');
    expect(introduzione({ mycity: true, fascia: null, servizi: null })).not.toContain('scegli un abbonamento');
    expect(introduzione({ mycity: true, fascia: 'business', servizi: ['sito_web'] })).toBe('Con il nostro venditore hai scelto il Business e di stare su MyCity: lo trovi già segnato, e non si cambia. Poi conferma.');
    expect(introduzione({ mycity: false, fascia: 'base', servizi: null })).toContain('Scegli i servizi di cui hai bisogno');
    expect(introduzione({ mycity: null, fascia: null, servizi: null })).toBe('Tocca l’abbonamento che preferisci e confermalo.');
  });
});
