/**
 * @vitest-environment jsdom
 */
/**
 * R08 (4/12/2026) — Nei menu che devono scorrere (negozio e admin su uno schermo basso, il foglio del
 * telefono già alto al massimo) la finestra «Cambia account» che si apre allunga il contenuto, il
 * contenitore scorre dall'alto e la riga scendeva di 63-115 px sotto il mouse. Ora, all'apertura, lo
 * scorrimento del contenitore si sposta della stessa differenza e la riga resta ferma.
 *
 * jsdom non disegna: il menu e la riga si misurano a mano. La riga scende di 111 px quando la finestra è
 * aperta (misurato a 1366x650) e risale di quanto il contenitore scorre.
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

const RIGA_TOP = 300;
const DISCESA_CON_LA_FINESTRA = 111;
const accesi: Root[] = [];

beforeEach(() => {
  _riparteLaScheda();
  localStorage.clear();
  for (const id of ['a', 'b', 'c', 'd', 'e']) ricordaSessione(sess(id));
  finto.sessione = { ...sess('a'), user: { id: 'a', email: 'a@esempio.it' } };
});
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
});

/** Il menu del negozio: un contenitore che scorre (o no), con dentro il blocco «Cambia account» aperto sopra. */
async function montaNelMenu({ scorre }: { scorre: boolean }) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const menu = document.createElement('div');
  menu.style.overflowY = 'auto';
  Object.defineProperty(menu, 'clientHeight', { configurable: true, value: 500 });
  Object.defineProperty(menu, 'scrollHeight', { configurable: true, get: () => (scorre ? 900 : 500) });
  document.body.appendChild(menu);
  const root = createRoot(menu);
  accesi.push(root);
  await act(async () => { root.render(createElement(CambiaAccount, { apertura: 'sopra' })); });
  await act(async () => { await Promise.resolve(); });
  const riga = [...menu.querySelectorAll('button')].find((b) => b.hasAttribute('aria-expanded'))!;
  // Dove si vede la riga: scende quando la finestra si apre sopra di lei, risale quando il menu scorre.
  // Solo se il menu scorre davvero: un menu che non scorre cresce, e la riga non si muove.
  riga.getBoundingClientRect = () => {
    const aperta = riga.getAttribute('aria-expanded') === 'true';
    const top = RIGA_TOP + (aperta && scorre ? DISCESA_CON_LA_FINESTRA : 0) - menu.scrollTop;
    return { top, bottom: top + 44, left: 0, right: 240, width: 240, height: 44, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  };
  return { menu, riga };
}

describe('la riga «Cambia account» resta ferma quando si apre la finestra', () => {
  it('in un menu che scorre: il menu scorre della stessa differenza e la riga resta dov’era', async () => {
    const { menu, riga } = await montaNelMenu({ scorre: true });
    expect(riga.getBoundingClientRect().top).toBe(RIGA_TOP);
    await act(async () => { riga.click(); });
    expect(riga.getAttribute('aria-expanded')).toBe('true');
    expect(menu.scrollTop).toBe(DISCESA_CON_LA_FINESTRA);
    expect(riga.getBoundingClientRect().top, 'la riga è scesa sotto il mouse').toBe(RIGA_TOP);
  });

  it('in un menu che non scorre non si tocca niente', async () => {
    const { menu, riga } = await montaNelMenu({ scorre: false });
    await act(async () => { riga.click(); });
    expect(riga.getAttribute('aria-expanded')).toBe('true');
    expect(menu.scrollTop).toBe(0);
  });

  it('chiudendo la finestra lo scorrimento non si sposta ancora', async () => {
    const { menu, riga } = await montaNelMenu({ scorre: true });
    await act(async () => { riga.click(); });
    const dopoLApertura = menu.scrollTop;
    await act(async () => { riga.click(); });
    expect(riga.getAttribute('aria-expanded')).toBe('false');
    expect(menu.scrollTop).toBe(dopoLApertura);
  });
});
