// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement, type ReactElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { monta, controlli, nomeAccessibile } from './aiuti/monta-componente';
import { accendi, clicca } from './aiuti/schermo';

/**
 * R08-002 — NEL GIORNO CHE IL NEGOZIO HA SCRITTO «CHIUSO», NESSUNO DICE «APERTO ORA».
 *
 * Il caso: martedì 8/12/2026, l'Immacolata. Il forno ha scritto «chiuso l'8/12» (`store_hours.chiusure`)
 * e ha l'orario di tutti i giorni 00:00–23:59. Alle 10 la scheda «Orari» e la cassa lo davano chiuso,
 * ma la pillola della copertina, la scheda della home, la riga dell'elenco e il filtro «Aperti ora» di
 * /stores guardavano solo le ore della settimana e dicevano «Aperto ora».
 * La controprova: il giorno dopo, mercoledì 9/12 alle 10, lo stesso forno è aperto dappertutto.
 */

const { NEGOZIO } = vi.hoisted(() => {
  const tutto = [['00:00', '23:59']];
  const NEGOZIO = {
    id: 'forno-dell-immacolata',
    store_name: 'Forno della Piazza',
    store_address: 'Via Roma 1, Piacenza',
    store_logo: null,
    store_hours: {
      mon: tutto, tue: tutto, wed: tutto, thu: tutto, fri: tutto, sat: tutto, sun: tutto,
      chiusure: ['2026-12-08'],
    },
    store_media: [],
  };
  return { NEGOZIO };
});

vi.mock('next/navigation', () => ({ useRouter: () => ({ back: () => {}, push: () => {} }), usePathname: () => '/' }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@/components/StoreStoryRing', () => ({ default: ({ children }: { children?: ReactNode }) => children ?? null }));
vi.mock('@/components/StoreMediaCarousel', () => ({ default: () => null }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: { rpc: async () => ({ data: null, error: null }) },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** L'Immacolata alle 10 a Piacenza (dicembre: UTC+1). */
const IMMACOLATA_ALLE_10 = '2026-12-08T09:00:00Z';
/** Il giorno dopo, stessa ora: il forno è aperto. */
const GIORNO_DOPO_ALLE_10 = '2026-12-09T09:00:00Z';
/** Le 00:30 dell'8/12 a Roma: in UTC è ancora il 7. Il giorno si legge all'ora di Roma, non della macchina. */
const IMMACOLATA_ALLE_0030 = '2026-12-07T23:30:00Z';
/** Le 00:30 del 9/12 a Roma: in UTC è ancora l'8, il giorno chiuso. */
const GIORNO_DOPO_ALLE_0030 = '2026-12-08T23:30:00Z';

function orologioA(utc: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(utc));
  vi.stubGlobal('fetch', () => Promise.resolve({ ok: true, json: async () => ({ possibile: true }) }));
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

async function nelBrowser(el: ReactElement): Promise<string> {
  const nodo = document.createElement('div');
  document.body.appendChild(nodo);
  const radice = createRoot(nodo);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    radice.render(createElement(QueryClientProvider, { client }, el));
  });
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
  const testo = nodo.textContent ?? '';
  await act(async () => radice.unmount());
  return testo;
}

const SCHEDE: Array<[string, () => Promise<ReactElement>]> = [
  [
    'la copertina della vetrina',
    async () => {
      const { default: HeroSection } = await import('@/components/store-sections/HeroSection');
      const ctx = {
        storeId: NEGOZIO.id, store: NEGOZIO, customization: {}, accent: '#7C8B5A',
        reviews: [], promos: [], theme: 'classico', site: { sections: [] },
      };
      return createElement(HeroSection as never, { config: {}, ctx });
    },
  ],
  [
    'la scheda del negozio nella vetrina della home',
    async () => {
      const { default: StorePreviewCard } = await import('@/components/StorePreviewCard');
      return createElement(StorePreviewCard, { store: NEGOZIO as never, posto: 'scheda-in-vetrina' });
    },
  ],
  [
    'la riga dell’elenco dei negozi',
    async () => {
      const { default: StoreListRow } = await import('@/components/StoreListRow');
      return createElement(StoreListRow, { store: NEGOZIO as never });
    },
  ],
];

describe.each(SCHEDE)('R08-002 — %s nel giorno chiuso per data', (_nome, scheda) => {
  it('IL CASO VERO — l’8/12 alle 10, forno chiuso per la festa: niente «Aperto», si legge «Chiuso oggi»', async () => {
    orologioA(IMMACOLATA_ALLE_10);
    const testo = await nelBrowser(await scheda());
    expect(testo, 'nel giorno chiuso la scheda dice «Aperto»').not.toContain('Aperto');
    expect(testo).toContain('Chiuso oggi');
  });

  it('controprova — il 9/12 alle 10 lo stesso forno è aperto', async () => {
    orologioA(GIORNO_DOPO_ALLE_10);
    const testo = await nelBrowser(await scheda());
    expect(testo).toContain('Aperto');
    expect(testo).not.toContain('Chiuso oggi');
  });

  it('a mezzanotte vale il giorno di Roma — alle 00:30 dell\'8/12 (in UTC ancora il 7) il forno è già chiuso', async () => {
    orologioA(IMMACOLATA_ALLE_0030);
    const testo = await nelBrowser(await scheda());
    expect(testo, 'alle 00:30 dell\'8/12 a Roma la scheda dice «Aperto»').not.toContain('Aperto');
    expect(testo).toContain('Chiuso oggi');
  });

  it('a mezzanotte vale il giorno di Roma — alle 00:30 del 9/12 (in UTC ancora l\'8) il forno è di nuovo aperto', async () => {
    orologioA(GIORNO_DOPO_ALLE_0030);
    const testo = await nelBrowser(await scheda());
    expect(testo).toContain('Aperto');
    expect(testo).not.toContain('Chiuso oggi');
  });
});

describe('R08-002 — il filtro «Aperti ora» di /stores nel giorno chiuso per data', () => {
  const negozio = (id: string, nome: string, orari: Record<string, unknown>) => ({
    id, store_name: nome, store_phone: null, store_address: 'Via Roma 1', store_lat: null, store_lng: null,
    store_logo: null, store_media: null, is_approved: true, stripe_charges_enabled: true, stripe_payouts_enabled: true,
    store_hours: orari,
  });
  const tutto = [['00:00', '23:59']];
  const DATI = {
    stores: [
      negozio('n1', 'Forno della Piazza', NEGOZIO.store_hours),
      negozio('n2', 'Bar Sempre Aperto', { tue: tutto, wed: tutto }),
    ],
    productsByStore: {}, reviewsByStore: {}, countByStore: {}, categoriesByStore: {}, categories: [],
  };

  async function elencoConApertiOra(utc: string): Promise<string> {
    (globalThis as Record<string, unknown>).__DATI_QUERY__ = DATI;
    const mod = await monta('app/stores/page.tsx');
    vi.stubGlobal('fetch', () => Promise.resolve({ ok: true, json: async () => ({ possibile: true }) }));
    vi.useFakeTimers();
    vi.setSystemTime(new Date(utc));
    const s = accendi(mod.default as never, {});
    const aperti = controlli(s.radice).find((c) => nomeAccessibile(c).includes('Aperti ora'))!;
    s.agisci(() => clicca(aperti));
    const testo = s.radice.textContent ?? '';
    s.smonta();
    return testo;
  }

  it('l’8/12 alle 10 il forno chiuso per la festa non è fra gli «Aperti ora»', async () => {
    const testo = await elencoConApertiOra(IMMACOLATA_ALLE_10);
    expect(testo, 'controprova: il bar aperto resta in lista').toContain('Bar Sempre Aperto');
    expect(testo, 'il forno chiuso per la festa è fra gli «Aperti ora»').not.toContain('Forno della Piazza');
  }, 60000);

  it('controprova — il 9/12 alle 10 il forno è fra gli «Aperti ora»', async () => {
    const testo = await elencoConApertiOra(GIORNO_DOPO_ALLE_10);
    expect(testo).toContain('Forno della Piazza');
    expect(testo).toContain('Bar Sempre Aperto');
  }, 60000);
});
