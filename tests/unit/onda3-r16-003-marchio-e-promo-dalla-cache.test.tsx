/**
 * @vitest-environment jsdom
 */
/**
 * R16-003 (onda 3) — «Ogni pagina aperta fa tre letture uguali per tutti direttamente al database.»
 *
 * La doppia lettura delle categorie l'aveva chiusa l'onda 2. Restavano il marchio del sito
 * (site_settings.branding: barra annunci, logo, piede) e «c'è almeno una promozione attiva?» (la
 * striscia in cima): ogni browser li chiedeva a Supabase a ogni pagina aperta da zero. Adesso passano
 * dalla rotta pubblica in cache /api/catalogo/vetrina, con una richiesta sola per pagina, e se la rotta
 * non risponde si legge dal database come prima.
 *
 * Qui: la rotta (intestazioni del catalogo, niente cache sul guasto) e i due componenti veri
 * (useBranding e PromoTicker) nello stesso QueryClient, come nel sito, con un database finto che conta
 * le letture e una rete finta che conta le richieste alla rotta.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mondo = vi.hoisted(() => ({
  letture: [] as string[],
  erroreMarchio: null as { message: string } | null,
  promoAttive: 1,
}));

function fintoSupabase() {
  return {
    from: (tabella: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'lte', 'gte', 'limit']) q[m] = () => q;
      q.maybeSingle = () => q;
      q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => {
        mondo.letture.push(tabella);
        let r: { data: unknown; error: unknown };
        if (tabella === 'site_settings') {
          r = mondo.erroreMarchio
            ? { data: null, error: mondo.erroreMarchio }
            : { data: { branding: { wordmark: { accent: 'Bottega', rest: 'Piacenza' } } }, error: null };
        } else if (tabella === 'seller_promotions') {
          r = { data: Array.from({ length: mondo.promoAttive }, (_, i) => ({ id: `p${i}` })), error: null };
        } else r = { data: [], error: null };
        return Promise.resolve(r).then(ok, ko);
      };
      return q;
    },
  };
}

vi.mock('@/lib/supabase/client', () => ({ supabase: fintoSupabase() }));
vi.mock('@/lib/supabase/anonimo', () => ({ creaClientAnonimo: () => fintoSupabase() }));
vi.mock('@/lib/logger', () => ({ logger: { warn: () => {}, error: () => {}, info: () => {} } }));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...resto }: { href: string; children?: ReactNode }) => ce('a', { href: String(href), ...resto }, children) };
});

import { GET as vetrina } from '@/app/api/catalogo/vetrina/route';
import { useBranding } from '@/components/hooks/useBranding';
import PromoTicker from '@/components/PromoTicker';
import { CACHE_CONTROL_CATALOGO_PUBBLICO } from '@/lib/queries/cache-pubblica';

let radice: Root | null = null;
let contenitore: HTMLDivElement;
const richieste: string[] = [];

/** La rete finta: la rotta risponde quello che risponderebbe la rotta vera, tramite il suo GET. */
function reteConLaRotta() {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    richieste.push(String(url));
    if (String(url) === '/api/catalogo/vetrina') return vetrina();
    throw new Error(`rete non prevista: ${url}`);
  }));
}

function Marchio() {
  const b = useBranding();
  return createElement('span', { 'data-marchio': '' }, `${b.wordmark.accent}${b.wordmark.rest}`);
}

async function apriLaPagina() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  contenitore = document.createElement('div');
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  await act(async () => {
    radice!.render(createElement(QueryClientProvider, { client: qc }, createElement(PromoTicker), createElement(Marchio)));
  });
  for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mondo.letture = [];
  mondo.erroreMarchio = null;
  mondo.promoAttive = 1;
  richieste.length = 0;
});
afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  contenitore?.remove();
  vi.unstubAllGlobals();
});

describe('R16-003 · la rotta della vetrina', () => {
  it('risponde marchio e promozioni con le intestazioni del catalogo', async () => {
    const r = await vetrina();
    expect(r.status).toBe(200);
    expect(r.headers.get('Cache-Control')).toBe(CACHE_CONTROL_CATALOGO_PUBBLICO);
    const corpo = (await r.json()) as { branding: { wordmark: { accent: string } }; ciSonoPromo: boolean };
    expect(corpo.ciSonoPromo).toBe(true);
    expect(corpo.branding.wordmark.accent).toBe('Bottega');
    expect(JSON.stringify(corpo)).not.toMatch(/cookie|session|user/i);
  });

  it('una lettura caduta non si mette in cache per tutti: 503 senza cache', async () => {
    mondo.erroreMarchio = { message: 'database giù' };
    const r = await vetrina();
    expect(r.status).toBe(503);
    expect(r.headers.get('Cache-Control')).toBe('no-store');
  });
});

describe('R16-003 · nel browser marchio e striscia non leggono più il database', () => {
  it('una pagina aperta da zero: una richiesta alla rotta in cache, nessuna lettura diretta di marchio e promozioni', async () => {
    reteConLaRotta();
    await apriLaPagina();
    // Le letture fatte dalla rotta (sul server) si tolgono: qui contano quelle del browser.
    const delBrowser = mondo.letture.length - 2;
    expect(richieste, 'il browser non passa dalla rotta in cache').toEqual(['/api/catalogo/vetrina']);
    expect(delBrowser, `il browser legge ancora dal database: ${mondo.letture.join(', ')}`).toBe(0);
    expect(contenitore.querySelector('[data-marchio]')?.textContent).toBe('BottegaPiacenza');
    expect(contenitore.querySelector('a[href="/promozioni"]'), 'la striscia non sa che c è una promozione').not.toBeNull();
  });

  it('se la rotta non risponde si legge dal database come prima: il sito torna lento, non rotto', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { richieste.push(String(url)); throw new TypeError('rete giù'); }));
    await apriLaPagina();
    expect(richieste).toEqual(['/api/catalogo/vetrina']);
    expect(mondo.letture.sort()).toEqual(['seller_promotions', 'site_settings']);
    expect(contenitore.querySelector('[data-marchio]')?.textContent).toBe('BottegaPiacenza');
  });
});
