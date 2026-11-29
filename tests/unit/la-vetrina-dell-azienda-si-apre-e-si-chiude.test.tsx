// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement, type ReactElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * 29/11/2026 — LA VETRINA DEL NEGOZIO SI APRE E SI CHIUDE, E LA SCHEDA SI APRE TOCCANDOLA OVUNQUE.
 *
 * Nicola, dal telefono, dopo le schede degli ordini di SDG: «fai altrettanto con le vetrine del negozio … e con
 * la vetrina dell'azienda». Due pezzi:
 *  · la pagina del negozio (HeroSection): da telefono la descrizione lunga si ferma a due righe e le etichette
 *    stanno dietro «Mostra tutto»; un tocco apre tutto, un altro richiude. Senza niente da nascondere il pulsante
 *    non c'è. La descrizione intera resta nella pagina, nascosta solo alla vista;
 *  · la scheda di «Tutti i negozi» (StorePreviewCard): il nome va a capo invece di tagliarsi, e il link del nome
 *    copre tutta la scheda, così si entra nel negozio toccandola dove capita.
 */

vi.mock('next/navigation', () => ({ useRouter: () => ({ back: () => {}, push: () => {} }), usePathname: () => '/' }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@/components/StoreStoryRing', () => ({ default: ({ children }: { children?: ReactNode }) => children ?? null }));
vi.mock('@/components/StoreMediaCarousel', () => ({ default: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DESCRIZIONE_LUNGA =
  'Specializzata nella vendita di prodotti alimentari, tra cui pane, miele biologico (acacia, tiglio, castagno, propoli) e altri generi.';

function negozio(extra: Record<string, unknown> = {}) {
  return {
    id: 'pane-quotidiano', store_name: 'Pane Quotidiano', store_address: 'Via Calzolai 1, Piacenza', store_logo: null,
    store_hours: {}, store_media: [], store_description: DESCRIZIONE_LUNGA, ...extra,
  };
}
function contesto(store: Record<string, unknown>, badges: string[]) {
  return { storeId: store.id, store, customization: { badges }, accent: '#7C8B5A', reviews: [], promos: [], theme: 'classico', site: { sections: [] } };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

async function monta(el: ReactElement) {
  vi.stubGlobal('fetch', () => Promise.resolve({ ok: true, json: async () => ({ possibile: false }) }));
  const nodo = document.createElement('div');
  document.body.appendChild(nodo);
  const radice = createRoot(nodo);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { radice.render(createElement(QueryClientProvider, { client }, el)); });
  return { nodo, smonta: async () => act(async () => radice.unmount()) };
}
const pulsante = (nodo: Element) => [...nodo.querySelectorAll('button')].find((b) => /Mostra (tutto|meno)/.test(b.textContent ?? ''));
const classi = (el: Element | null) => (el?.getAttribute('class') ?? '').split(/\s+/);

describe('la vetrina del negozio, da telefono', () => {
  it('nasce chiusa: descrizione a due righe, etichette nascoste, «Mostra tutto»; un tocco apre, un altro richiude', async () => {
    const { default: HeroSection } = await import('@/components/store-sections/HeroSection');
    const ctx = contesto(negozio(), ['biologico', 'prodotti-locali', 'ritiro-in-negozio']);
    const { nodo, smonta } = await monta(createElement(HeroSection as never, { config: {}, ctx }));
    const bottone = pulsante(nodo)!;
    expect(bottone, 'il pulsante per aprire la vetrina non c’è').toBeTruthy();
    expect(bottone.getAttribute('aria-expanded')).toBe('false');
    expect(bottone.textContent).toContain('Mostra tutto');
    const [idDescrizione, idEtichette] = bottone.getAttribute('aria-controls')!.split(' ');
    const descrizione = document.getElementById(idDescrizione)!;
    const etichette = document.getElementById(idEtichette)!;
    expect(descrizione.textContent).toBe(DESCRIZIONE_LUNGA); // intera nella pagina, tagliata solo alla vista
    expect(classi(descrizione)).toContain('line-clamp-2');
    expect(classi(etichette)).toContain('hidden');
    expect(etichette.querySelectorAll(':scope > span').length).toBe(3);

    await act(async () => { bottone.click(); });
    expect(bottone.getAttribute('aria-expanded')).toBe('true');
    expect(bottone.textContent).toContain('Mostra meno');
    expect(classi(descrizione)).not.toContain('line-clamp-2');
    expect(classi(etichette)).not.toContain('hidden');

    await act(async () => { bottone.click(); });
    expect(bottone.getAttribute('aria-expanded')).toBe('false');
    expect(classi(descrizione)).toContain('line-clamp-2');
    await smonta();
  });

  it('con una descrizione corta e senza etichette non c’è niente da aprire, e il pulsante non compare', async () => {
    const { default: HeroSection } = await import('@/components/store-sections/HeroSection');
    const ctx = contesto(negozio({ store_description: 'Pane e miele dal 1990.' }), []);
    const { nodo, smonta } = await monta(createElement(HeroSection as never, { config: {}, ctx }));
    expect(nodo.textContent).toContain('Pane e miele dal 1990.');
    expect(pulsante(nodo)).toBeUndefined();
    await smonta();
  });
});

describe('la scheda di «Tutti i negozi»', () => {
  it('il nome va a capo invece di tagliarsi, e il link del nome copre tutta la scheda', async () => {
    const { default: StorePreviewCard } = await import('@/components/StorePreviewCard');
    const nome = 'PROVA - Raquel Cafè e Pasticceria del Centro';
    const { nodo, smonta } = await monta(createElement(StorePreviewCard, { store: negozio({ store_name: nome }) as never, posto: 'scheda-in-vetrina' }));
    const scheda = nodo.querySelector('article')!;
    const titolo = scheda.querySelector('h3')!;
    expect(titolo.textContent).toContain(nome);
    const scritta = [...titolo.querySelectorAll('span')].find((s) => s.textContent === nome)!;
    expect(classi(scritta)).toContain('line-clamp-2');
    expect(classi(scritta)).not.toContain('truncate');
    // Il velo: il link che contiene il titolo ha un «after» assoluto su tutta la scheda, che è il suo riferimento.
    const link = titolo.closest('a')!;
    expect(link.getAttribute('href')).toBe('/store/pane-quotidiano');
    expect(classi(link)).toEqual(expect.arrayContaining(['after:absolute', 'after:inset-0']));
    expect(classi(scheda)).toContain('relative');
    // «Vedi negozio» resta un link vero, sopra il velo, in fondo alla scheda.
    const vedi = [...scheda.querySelectorAll('a')].find((a) => a.textContent?.includes('Vedi negozio'))!;
    expect(vedi.getAttribute('href')).toBe('/store/pane-quotidiano');
    expect(classi(vedi)).toEqual(expect.arrayContaining(['relative', 'mt-auto', 'whitespace-nowrap']));
    await smonta();
  });
});
