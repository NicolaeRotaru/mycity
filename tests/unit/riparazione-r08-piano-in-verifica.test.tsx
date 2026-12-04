/**
 * @vitest-environment jsdom
 */
/**
 * R08 (4/12/2026) — Il riquadro del piano in «Dati del negozio» si vede anche al negozio in verifica.
 * Col pagamento non riuscito mandava a /seller/help, che il portiere apre solo al negozio approvato:
 * chi era in verifica tornava alla pagina d'attesa. Il link ora porta dove il portiere lo lascia entrare.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const stato = vi.hoisted(() => ({
  approvato: false,
  preventivo: { attivo: { fascia: 'base', stato: 'past_due', rinnovoIl: null } } as unknown,
}));

vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/seller/profile',
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));
vi.mock('@tanstack/react-query', () => ({
  // Il profilo il riquadro lo prende dalla copia della pagina (['seller', 'profile']); l'altra lettura è il preventivo.
  useQuery: ({ queryKey }: { queryKey: readonly unknown[] }) =>
    queryKey.join('/') === 'seller/profile'
      ? { data: { id: 's-1', role: 'seller', is_approved: stato.approvato }, isLoading: false, isError: false }
      : { data: stato.preventivo, isLoading: false, isError: false },
}));
vi.mock('@/lib/supabase/client', () => ({ supabase: { auth: { signOut: async () => ({}) }, from: () => ({}) } }));

import PianoNelProfilo from '@/components/seller/PianoNelProfilo';
import { decidiAccessoArea } from '@/lib/auth/decisione-portiere';

const accesi: Root[] = [];
async function monta() {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  const root = createRoot(radice);
  accesi.push(root);
  await act(async () => { root.render(createElement(PianoNelProfilo)); });
  return radice;
}

/** Il portiere lascia entrare questo negozio dove porta il link? Fuori da /seller non c'è portiere. */
function siApre(href: string, approvato: boolean) {
  if (!href.startsWith('/seller')) return true;
  return decidiAccessoArea({ role: 'seller', approved: approvato, allowed: ['seller', 'admin'], pathname: href }).azione === 'entra';
}

beforeEach(() => {
  stato.approvato = false;
  stato.preventivo = { attivo: { fascia: 'base', stato: 'past_due', rinnovoIl: null } };
});
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
});

describe('pagamento non riuscito: dove porta il link del riquadro', () => {
  it('negozio in verifica: un link che il portiere gli apre, non l’Aiuto del pannello', async () => {
    const r = await monta();
    const link = r.querySelector('a')!;
    const href = link.getAttribute('href')!;
    expect(href).not.toBe('/seller/help');
    expect(siApre(href, false)).toBe(true);
    expect(r.textContent).not.toContain('dall’Aiuto');
  });

  it('negozio approvato: resta l’Aiuto del pannello', async () => {
    stato.approvato = true;
    const r = await monta();
    const href = r.querySelector('a')!.getAttribute('href')!;
    expect(href).toBe('/seller/help');
    expect(siApre(href, true)).toBe(true);
  });

  it('il portiere non cambia: l’Aiuto resta chiuso al negozio in verifica', () => {
    expect(siApre('/seller/help', false)).toBe(false);
  });

  it('senza pagamento da sistemare il link resta quello dell’abbonamento', async () => {
    stato.preventivo = { attivo: { fascia: 'base', stato: 'active', rinnovoIl: null } };
    const r = await monta();
    expect(r.querySelector('a')!.getAttribute('href')).toBe('/seller/abbonamento');
  });
});
