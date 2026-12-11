/**
 * @vitest-environment jsdom
 */
/**
 * R05 — Sul computer i riquadri «Su MyCity» e dell'abbonamento fermo hanno la stessa larghezza di quelli sotto.
 *
 * Casi (dato → atteso):
 *  · il riquadro «Su MyCity» è mx-auto max-w-xl come servizi, visita ed email;
 *  · l'abbonamento fermo (scelto dal venditore, una sola scheda) è mx-auto max-w-xl;
 *  · le tre fasce da scegliere restano a tutta cornice, in tre colonne.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

const CODICE = 'c'.repeat(64);

const stato = vi.hoisted(() => ({
  pc: null as null | Record<string, unknown>,
  preventivo: null as unknown,
}));

vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
  redirect: (url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); },
  usePathname: () => `/preventivo/${CODICE}`,
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => createElement('a', { href: String(href), ...r }, children as never) };
});
vi.mock('@/lib/logger', () => ({ logger: { error: () => undefined, warn: () => undefined, info: () => undefined } }));
vi.mock('@/lib/agenzia/demo-dal-link', () => ({
  leggiDemoDalLink: async () => ({ tipo: 'aperto', pc: stato.pc, preventivo: stato.preventivo, scheda: null }),
}));
vi.mock('@/lib/supabase/server', () => {
  const q = {
    select: () => q, eq: () => q, in: () => q, limit: async () => ({ data: [], error: null }),
    gte: async () => ({ data: [], error: null }),
    maybeSingle: async () => ({ data: null, error: null }),
  };
  return { getAdminSupabase: () => ({ from: () => q }) };
});

import { costruisciPreventivo, leggiImpostazioniAgenzia } from '@/lib/agenzia/preventivo';
import ConfermaDalLink from '@/app/preventivo/[codice]/page';

async function disegna(): Promise<HTMLElement> {
  const el = (await ConfermaDalLink({ params: Promise.resolve({ codice: CODICE }), searchParams: Promise.resolve({}) })) as ReactElement;
  const div = document.createElement('div');
  div.innerHTML = renderToStaticMarkup(el);
  return div;
}

const base = { sellerId: 'gc-1', stato: 'aperto', nomeAttivita: 'Grida Caffè', serviziScelti: null };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-04T10:00:00Z'));
  stato.preventivo = costruisciPreventivo({
    idAttivita: 'gc-1', nomeAttivita: 'Grida Caffè', tipoAttivita: 'bar',
    dati: { storeLogo: null, storeMedia: [], prodotti: [], socials: {} },
    impostazioni: leggiImpostazioniAgenzia({}), adesso: new Date('2026-12-04T10:00:00Z'), attivo: null,
  });
});
afterEach(() => { vi.useRealTimers(); });

const classi = (r: HTMLElement, sel: string) => (r.querySelector(sel)?.getAttribute('class') ?? '').split(/\s+/);

describe('larghezza dei riquadri del link', () => {
  it('«Su MyCity» e l\'abbonamento fermo sono larghi come i riquadri sotto', async () => {
    stato.pc = { ...base, fasciaScelta: 'business', soloMyCity: false, suMyCity: true };
    const r = await disegna();
    for (const sel of ['[data-riquadro="mycity"]', '[data-riquadro="abbonamento"]']) {
      expect(classi(r, sel)).toEqual(expect.arrayContaining(['mx-auto', 'max-w-xl']));
    }
  });

  it('le tre fasce da scegliere restano a tutta cornice', async () => {
    stato.pc = { ...base, fasciaScelta: null, soloMyCity: false, suMyCity: null };
    const r = await disegna();
    expect(classi(r, '[data-riquadro="abbonamento"]')).not.toContain('max-w-xl');
    expect(r.querySelector('[data-riquadro="abbonamento"] .grid')?.getAttribute('class')).toContain('md:grid-cols-3');
  });
});
