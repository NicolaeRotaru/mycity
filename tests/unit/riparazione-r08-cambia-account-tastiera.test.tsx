/**
 * @vitest-environment jsdom
 */
/**
 * R08 (4/12/2026) — L'attesa di 377 ms dopo l'apertura della finestra «Cambia account» protegge dal
 * doppio tocco: vale per i clic di dito e mouse (`detail` > 0). Con la tastiera (Invio, Spazio: `detail` 0)
 * niente si sposta sotto il dito, e Invio sulla riga, Tab e Invio su un account entro 377 ms non facevano
 * niente, senza dirlo.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const finto = vi.hoisted(() => ({
  sessione: null as null | { access_token: string; refresh_token: string; user: { id: string; email: string } },
}));

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: finto.sessione } }),
      setSession: async () => ({ error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
      signOut: async () => ({}),
    },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
    rpc: async () => ({ data: null }),
  },
}));

import { _riparteLaScheda, ricordaSessione, type SessioneMinima } from '@/lib/account/piu-account';
import CambiaAccount from '@/components/account/CambiaAccount';

const sess = (id: string): SessioneMinima => ({
  access_token: `acc-${id}`,
  refresh_token: `ref-${id}`,
  user: { id, email: `${id}@esempio.it`, user_metadata: { full_name: `Nome ${id}` } },
});

const ORA = new Date('2026-12-04T10:00:00Z');
const accesi: Root[] = [];
let vai: ReturnType<typeof vi.fn>;
const originale = window.location;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ORA);
  _riparteLaScheda();
  localStorage.clear();
  sessionStorage.clear();
  for (const id of ['a', 'b']) ricordaSessione(sess(id));
  finto.sessione = { ...sess('a'), user: { id: 'a', email: 'a@esempio.it' } };
  // Il rinnovo non risponde mai: un cambio partito resta in vista («Cambio account…»).
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  vai = vi.fn();
  Object.defineProperty(window, 'location', { configurable: true, value: { ...originale, assign: vai } });
});
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
  Object.defineProperty(window, 'location', { configurable: true, value: originale });
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function monta() {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const div = document.createElement('div');
  document.body.appendChild(div);
  const root = createRoot(div);
  accesi.push(root);
  await act(async () => { root.render(createElement(CambiaAccount, { apertura: 'sopra' })); });
  await act(async () => { await Promise.resolve(); });
  return div;
}

const bottoni = (r: HTMLElement) => [...r.querySelectorAll('button')];
const riga = (r: HTMLElement) => bottoni(r).find((b) => b.hasAttribute('aria-expanded'))!;
const aggiungi = (r: HTMLElement) => bottoni(r).find((b) => b.textContent === 'Aggiungi un altro account')!;
const passaB = (r: HTMLElement) => bottoni(r).find((b) => b.getAttribute('aria-label')?.startsWith('Passa all’account Nome b'))!;
/** Invio o Spazio su un pulsante: il browser manda un clic con `detail` 0. */
const conLaTastiera = (b: HTMLElement) => b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
/** Un tocco del dito o un clic del mouse: `detail` 1. */
const colDito = (b: HTMLElement) => b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));

describe('la finestra «Cambia account» appena aperta, con la tastiera', () => {
  it('Invio sulla riga, poi Invio su «Aggiungi» nello stesso istante: si apre l’accesso', async () => {
    const r = await monta();
    await act(async () => { conLaTastiera(riga(r)); });
    expect(riga(r).getAttribute('aria-expanded')).toBe('true');
    vi.setSystemTime(new Date(ORA.getTime() + 120));
    await act(async () => { conLaTastiera(aggiungi(r)); });
    expect(vai).toHaveBeenCalledWith('/sign-in?aggiungi=1');
  });

  it('Invio su un account subito dopo l’apertura: il cambio parte', async () => {
    const r = await monta();
    await act(async () => { conLaTastiera(riga(r)); });
    vi.setSystemTime(new Date(ORA.getTime() + 120));
    await act(async () => { conLaTastiera(passaB(r)); });
    expect(passaB(r).textContent).toContain('Cambio account…');
  });

  it('il doppio tocco del dito resta fermo: stesso istante, ma `detail` 1', async () => {
    const r = await monta();
    await act(async () => { colDito(riga(r)); });
    vi.setSystemTime(new Date(ORA.getTime() + 120));
    await act(async () => { colDito(aggiungi(r)); });
    await act(async () => { colDito(passaB(r)); });
    expect(vai).not.toHaveBeenCalled();
    expect(passaB(r).textContent).not.toContain('Cambio account…');
  });
});
