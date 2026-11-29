// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement, type ReactElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 29/11/2026 — I LOGHI DEI NEGOZI NON PASSANO SOPRA LA BARRA IN ALTO.
 *
 * Il caso vero, segnalato da Nicola con una foto: su «Tutti i negozi», scorrendo, i tre loghi tondi
 * (Pane Quotidiano, Raquel Cafè, SDG Agenzia) restavano disegnati sopra la barra con le categorie.
 * La barra sta a `z-sticky` (20). Il logo della scheda stava a `z-20`, cioè allo stesso livello, e a
 * parità di livello il browser disegna sopra chi viene dopo nella pagina: la scheda. Stesso difetto sulla
 * pagina del negozio, col tasto «indietro» e i bollini della copertina.
 * Misurato sul sito vero con Playwright prima della cura: 3 loghi su 3 e 2 bollini su 2 sopra la barra.
 *
 * La regola che qui si prova sul componente montato: un pezzo a un livello pari o più alto della barra
 * deve stare dentro un contenitore `isolate` del suo stesso componente. Così il suo livello vale solo
 * dentro la scheda, e la scheda intera resta sotto la barra.
 */

vi.mock('next/navigation', () => ({ useRouter: () => ({ back: () => {}, push: () => {} }), usePathname: () => '/' }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@/components/StoreStoryRing', () => ({ default: ({ children }: { children?: ReactNode }) => children ?? null }));
vi.mock('@/components/StoreMediaCarousel', () => ({ default: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NEGOZIO = {
  id: 'pane-quotidiano',
  store_name: 'Pane Quotidiano',
  store_address: 'Via Roma 1, Piacenza',
  store_logo: null,
  store_hours: {},
  store_media: [],
  // Il bollino della distanza e i badge compaiono solo coi dati: li accendiamo per averli in pagina.
  store_badges: ['panetteria'],
  store_verified: true,
};

/**
 * Il livello della barra in alto, letto dalla scala del sito e non scritto qui a mano. Si legge il testo
 * di tailwind.config.ts perché importarlo trascina i suoi plugin, che in vitest non si caricano.
 */
const LIVELLO_BARRA = Number(
  /'sticky':\s*'(\d+)'/.exec(readFileSync(join(process.cwd(), 'tailwind.config.ts'), 'utf8'))?.[1],
);

/** I pezzi che, senza un `isolate` sopra di loro dentro il componente, passerebbero sopra la barra. */
export function pezziCheScappano(radice: Element, livelloBarra: number): string[] {
  const fuori: string[] = [];
  radice.querySelectorAll('[class*="z-"]').forEach((el) => {
    const classi = (el.getAttribute('class') ?? '').split(/\s+/);
    if (classi.includes('fixed')) return; // i pezzi fissi (finestre, avvisi) hanno la loro scala
    const livello = Math.max(...classi.map((c) => /^z-(\d+)$/.exec(c)?.[1]).filter(Boolean).map(Number), -1);
    if (livello < livelloBarra) return;
    let su: Element | null = el.parentElement;
    while (su && su !== radice) {
      if ((su.getAttribute('class') ?? '').split(/\s+/).includes('isolate')) return;
      su = su.parentElement;
    }
    fuori.push(`${el.tagName.toLowerCase()}.${classi.join('.')}`);
  });
  return fuori;
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

async function monta(el: ReactElement): Promise<{ nodo: HTMLElement; smonta: () => Promise<void> }> {
  vi.stubGlobal('fetch', () => Promise.resolve({ ok: true, json: async () => ({ possibile: false }) }));
  const nodo = document.createElement('div');
  document.body.appendChild(nodo);
  const radice = createRoot(nodo);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    radice.render(createElement(QueryClientProvider, { client }, el));
  });
  return { nodo, smonta: async () => act(async () => radice.unmount()) };
}

describe('i pezzi alti delle schede restano sotto la barra in alto', () => {
  it('la scala del sito dà davvero un livello alla barra', () => {
    expect(LIVELLO_BARRA).toBe(20);
  });

  it('la scheda di «Tutti i negozi»: logo e distanza chiusi dentro la scheda', async () => {
    const { default: StorePreviewCard } = await import('@/components/StorePreviewCard');
    const { nodo, smonta } = await monta(
      createElement(StorePreviewCard, { store: NEGOZIO as never, distanceKm: 1.2, posto: 'scheda-in-vetrina' }),
    );
    const alti = [...nodo.querySelectorAll('[class*="z-"]')].filter((e) => /\bz-(\d+)\b/.test(e.getAttribute('class') ?? ''));
    expect(alti.length).toBeGreaterThanOrEqual(2); // il logo e la distanza ci sono: la prova non è vuota
    expect(pezziCheScappano(nodo, LIVELLO_BARRA)).toEqual([]);
    await smonta();
  });

  it('la copertina della pagina del negozio: tasto «indietro» e bollini chiusi dentro la copertina', async () => {
    const { default: HeroSection } = await import('@/components/store-sections/HeroSection');
    const ctx = {
      storeId: NEGOZIO.id,
      store: NEGOZIO,
      customization: {},
      accent: '#7C8B5A',
      reviews: [],
      promos: [],
      theme: 'classico',
      site: { sections: [] },
    };
    const { nodo, smonta } = await monta(createElement(HeroSection as never, { config: {}, ctx }));
    const alti = [...nodo.querySelectorAll('[class*="z-20"]')];
    expect(alti.length).toBeGreaterThanOrEqual(1);
    expect(pezziCheScappano(nodo, LIVELLO_BARRA)).toEqual([]);
    await smonta();
  });

  it('il controllo stesso vede il difetto: senza `isolate` il logo scappa', () => {
    const finta = document.createElement('div');
    finta.innerHTML = '<article class="group"><a class="relative"><div class="absolute z-20">logo</div></a></article>';
    expect(pezziCheScappano(finta, LIVELLO_BARRA)).toHaveLength(1);
    finta.querySelector('article')!.classList.add('isolate');
    expect(pezziCheScappano(finta, LIVELLO_BARRA)).toEqual([]);
  });
});
