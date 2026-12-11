/**
 * @vitest-environment jsdom
 */
/**
 * R11-009 — Le fasce di prodotti non spariscono in silenzio se la lettura cade.
 * Prima prova (dal controllo sul ramo unito): il chiamante vero (TrendingNow), con la lettura caduta,
 * non lascia nessuna traccia. Ora l'errore si registra (logger) e la query va in errore invece di
 * salvare un vuoto come risposta riuscita. Le altre quattro fasce, stessa regola.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const traccia = vi.hoisted(() => ({ warn: [] as unknown[][], error: [] as unknown[][] }));
const ERRORE = { code: '57014', message: 'canceling statement due to statement timeout' };

vi.mock('@/lib/logger', () => ({
  logger: {
    warn: (...a: unknown[]) => { traccia.warn.push(a); },
    error: (...a: unknown[]) => { traccia.error.push(a); },
    info: () => undefined,
  },
}));
vi.mock('@/lib/consent', () => ({ hasConsent: () => true }));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});

// Un client che cade su qualunque lettura: ogni catena di metodi finisce in {data:null, error}.
const cade = vi.hoisted(() => {
  const catena = (): unknown =>
    new Proxy(() => undefined, {
      get: (_t, k) => (k === 'then' ? (ok: (v: unknown) => unknown) => ok({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }) : catena()),
      apply: () => catena(),
    });
  return { from: () => catena(), rpc: () => catena() };
});
vi.mock('@/lib/supabase/client', () => ({ supabase: cade }));

import TrendingNow from '@/components/home/TrendingNow';
import { leggiTendenze, leggiSimili, leggiSponsorizzati, leggiSpessoCompratiInsieme, leggiVistiDiRecente } from '@/lib/queries/fasce-prodotti';

beforeEach(() => { traccia.warn.length = 0; traccia.error.length = 0; });

describe('R11-009 · la fascia con la lettura caduta lascia una traccia', () => {
  it('TrendingNow montata: l errore finisce nel logger e la query non si dà per riuscita', async () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const radice = document.createElement('div');
    document.body.appendChild(radice);
    const root = createRoot(radice);
    await act(async () => { root.render(createElement(QueryClientProvider, { client }, createElement(TrendingNow))); });
    for (let i = 0; i < 20; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(traccia.warn.length + traccia.error.length).toBeGreaterThan(0);
    const q = client.getQueryCache().getAll()[0];
    expect(q?.state.status).toBe('error');
    act(() => root.unmount());
  });

  it.each([
    ['tendenze', () => leggiTendenze(cade as never)],
    ['simili', () => leggiSimili(cade as never, { productId: 'p', categoryId: 'c', sellerId: 's' })],
    ['sponsorizzati', () => leggiSponsorizzati(cade as never, { placement: 'home', oggi: '2026-12-11' })],
    ['spesso comprati insieme', () => leggiSpessoCompratiInsieme(cade as never, { productId: 'p', sellerId: 's' })],
    ['visti di recente', () => leggiVistiDiRecente(cade as never, { userId: 'u' })],
  ])('%s: lancia l errore e lo registra', async (_nome, leggi) => {
    await expect(leggi()).rejects.toMatchObject({ code: ERRORE.code });
    expect(traccia.warn.length + traccia.error.length).toBe(1);
  });
});
