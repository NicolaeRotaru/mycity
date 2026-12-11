/**
 * @vitest-environment jsdom
 */
/**
 * R05 — Senza la 999zm il link di un'iscrizione senza venditore non offre il «no» a MyCity (il server lo rifiuta con 409).
 *
 * Casi (dato → atteso), sulla pagina vera disegnata come la disegna il server:
 *  · senza colonna, nessun abbonamento e nessun su MyCity del venditore → niente casella: «Il tuo negozio su MyCity» fermo;
 *  · con la colonna, stesso preventivo → la casella resta.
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

describe('su MyCity senza la 999zm, iscrizione senza venditore', () => {
  it('senza la colonna e senza abbonamento del venditore non c\'è il «no» da togliere', async () => {
    stato.pc = { ...base, fasciaScelta: null, soloMyCity: false, suMyCity: null, senzaColonnaMyCity: true };
    const r = await disegna();
    expect(r.querySelector('input[name="mycity"]')).toBeNull();
    expect(r.querySelector('[data-mycity="scegli"]')).toBeNull();
    expect(r.querySelector('[data-mycity="si"]')?.textContent).toContain('Il tuo negozio su MyCity');
    expect(r.textContent).not.toContain('Solo i servizi, senza MyCity');
    expect(r.querySelectorAll('input[type="radio"][name="fascia"]').length).toBe(3);
  });

  it('con la colonna la casella resta: il «no» si può scrivere', async () => {
    stato.pc = { ...base, fasciaScelta: null, soloMyCity: false, suMyCity: null };
    const r = await disegna();
    expect(r.querySelector('input[name="mycity"]')).not.toBeNull();
  });
});
