/**
 * @vitest-environment jsdom
 */
/**
 * R05 — La pagina del resoconto non si apre col titolo «Adesso tocca a SDG» per un negozio entrato gratis.
 *
 * Casi (dato → atteso):
 *  · mentre legge → titolo neutro «L’iscrizione del cliente»;
 *  · la lettura fallisce → titolo neutro (non «Adesso tocca a SDG»);
 *  · dati letti, negozio entrato gratis → «Iscrizione su MyCity»;
 *  · dati letti, con abbonamento → «Adesso tocca a SDG».
 * Finti la rete e il resoconto; la pagina è quella vera.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children }: { href: string; children: ReactNode }) => ce('a', { href }, children) };
});
vi.mock('@/components/agenti/Resoconto', () => ({ default: () => null }));

import Pagina from '@/app/agente/tocca-a-sdg/page';

const LAVORO = '11111111-1111-1111-1111-111111111111';
let radice: Root | null = null;
let contenitore: HTMLElement | null = null;
afterEach(() => {
  act(() => radice?.unmount());
  contenitore?.remove();
  radice = null;
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
});

const titolo = () => contenitore?.querySelector('h1')?.textContent;
const apri = async (fetchFinto: () => Promise<unknown>) => {
  window.history.pushState({}, '', `/agente/tocca-a-sdg?lavoro=${LAVORO}`);
  vi.stubGlobal('fetch', vi.fn(fetchFinto));
  contenitore = document.createElement('div');
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  await act(async () => { radice!.render(createElement(Pagina)); });
};
const risposta = (gratis: boolean) => async () => ({
  ok: true, status: 200,
  json: async () => ({ ok: true, data: { stato: 'aperto', nome: 'Bar Sole', gratis, link: null } }),
});

describe('il titolo della pagina «tocca a SDG»', () => {
  it('mentre legge è neutro', async () => {
    await apri(() => new Promise(() => undefined));
    expect(contenitore?.querySelector('[role="status"]')?.textContent).toContain('Leggo');
    expect(titolo()).toBe('L’iscrizione del cliente');
  });

  it('se la lettura fallisce resta neutro', async () => {
    await apri(async () => { throw new Error('rete'); });
    expect(contenitore?.querySelector('[role="alert"]')).not.toBeNull();
    expect(titolo()).toBe('L’iscrizione del cliente');
  });

  it('a dati letti: gratis → iscrizione su MyCity', async () => {
    await apri(risposta(true));
    expect(titolo()).toBe('Iscrizione su MyCity');
  });

  it('a dati letti: con abbonamento → tocca a SDG', async () => {
    await apri(risposta(false));
    expect(titolo()).toBe('Adesso tocca a SDG');
  });
});
