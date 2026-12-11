/**
 * @vitest-environment jsdom
 */
/**
 * R05 — Sul lato SDG si dice «la tua attività», non «il tuo negozio».
 *
 * Casi (dato → atteso):
 *  · il venditore ha tolto MyCity (solo servizi) → il riquadro dice «La tua attività non compare…»;
 *  · il pagamento online dei servizi è acceso → la frase di come si prende l'abbonamento dice «della tua attività».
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

describe('«la tua attività» nelle pagine degli abbonamenti di SDG', () => {
  it('il riquadro «solo i servizi» del link non chiama negozio l\'attività', async () => {
    stato.pc = { ...base, fasciaScelta: 'business', soloMyCity: false, suMyCity: false };
    const r = await disegna();
    const riquadro = r.querySelector('[data-mycity="no"]');
    expect(riquadro?.textContent).toContain('La tua attività non compare sul marketplace');
    expect(riquadro?.textContent).not.toContain('tuo negozio');
  });

  it('con il pagamento online acceso la frase di come si prende l\'abbonamento dice «della tua attività»', async () => {
    vi.resetModules();
    vi.doMock('@/lib/agenzia/pagamento-servizi', async (orig) => ({ ...(await orig<Record<string, unknown>>()), PAGAMENTO_ONLINE_SERVIZI: true }));
    const { FRASE_COME_SI_PRENDE } = await import('@/lib/agenzia/prodotti-sdg');
    vi.doUnmock('@/lib/agenzia/pagamento-servizi');
    expect(FRASE_COME_SI_PRENDE).toContain('Abbonamento della tua attività');
    expect(FRASE_COME_SI_PRENDE).not.toContain('tuo negozio');
  });
});
