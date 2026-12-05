/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { existsSync } from 'node:fs';

/**
 * 5/12/2026, sera — LE DUE ANALISI SONO UNA VOCE SOLA.
 *
 * Nicola, dal telefono col menu aperto su «Analisi di mercato»: «vorrei che dentro il menu le due voci
 * analisi fossero una sola voce». C'erano «Analisi di mercato» (gruppo Servizi) e «Analisi» (gruppo
 * Crescita). Adesso:
 *  · nel menu del negozio approvato c'è una voce sola, «Analisi», al posto di «Analisi di mercato»;
 *  · porta all'andamento delle vendite e resta accesa anche nell'analisi di mercato;
 *  · in cima alle due pagine due schede, «Le tue vendite» e «Analisi di mercato», passano dall'una all'altra;
 *  · il negozio in verifica non può aprire l'andamento: il suo menu tiene «Analisi di mercato», e le schede
 *    non compaiono (porterebbero a una pagina che il portiere chiude).
 *
 * Si monta il guscio vero del pannello, con dentro il componente delle schede.
 */
const stato = vi.hoisted(() => ({ pathname: '/seller/analytics' }));

vi.mock('next/navigation', () => ({
  usePathname: () => stato.pathname,
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('@tanstack/react-query', () => ({
  useQuery: (o: { queryKey: unknown[] }) => ({ data: o.queryKey.includes('list') ? [] : 0 }),
  useQueryClient: () => ({ invalidateQueries: async () => undefined }),
}));
vi.mock('@/lib/supabase/client', () => ({ supabase: { auth: { signOut: async () => ({}) }, from: () => ({}) } }));
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ profile: { id: 's-1', role: 'seller', store_name: 'Pane Quotidiano' }, userEmail: 'p@p.it', isAuthenticated: true, isSeller: true }),
}));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as never;

const { default: SellerShell } = await import('@/components/seller/SellerShell');
const { default: SchedeDellAnalisi } = await import('@/components/seller/SchedeDellAnalisi');

type Menu = 'completo' | 'in_verifica' | 'solo_account';

async function monta(menu: Menu, attiva: 'vendite' | 'mercato' = 'vendite') {
  const div = document.createElement('div');
  document.body.appendChild(div);
  const root = createRoot(div);
  await act(async () => {
    root.render(createElement(SellerShell, { menu, children: createElement(SchedeDellAnalisi, { attiva }) }));
  });
  const voci = [...div.querySelectorAll('aside[aria-label="Menu venditore"] nav a')].map((a) => ({
    testo: (a.textContent ?? '').trim(),
    href: a.getAttribute('href'),
    attiva: a.getAttribute('aria-current') === 'page',
  }));
  const schede = [...div.querySelectorAll('nav[aria-label="Analisi"] a')].map((a) => ({
    testo: (a.textContent ?? '').trim(),
    href: a.getAttribute('href'),
    attiva: a.getAttribute('aria-current') === 'page',
  }));
  act(() => root.unmount());
  div.remove();
  return { voci, schede };
}

const conAnalisi = (voci: Array<{ testo: string }>) => voci.filter((v) => /analisi/i.test(v.testo)).map((v) => v.testo);

beforeEach(() => {
  stato.pathname = '/seller/analytics';
});

describe('le due analisi nel menu del negozio approvato', () => {
  it('nel menu c’è una voce sola con «Analisi», e porta all’andamento delle vendite', async () => {
    const { voci } = await monta('completo');
    expect(conAnalisi(voci)).toEqual(['Analisi']);
    expect(voci.find((v) => v.testo === 'Analisi')?.href).toBe('/seller/analytics');
    expect(voci.map((v) => v.href)).not.toContain('/seller/servizi/analisi');
  });

  it('sta al posto di «Analisi di mercato», subito dopo «Gestione social e Google»', async () => {
    const { voci } = await monta('completo');
    const testi = voci.map((v) => v.testo);
    expect(testi.indexOf('Analisi')).toBe(testi.indexOf('Gestione social e Google') + 1);
    // e non più in fondo a «Crescita», dopo «Storie»
    expect(testi[testi.indexOf('Storie') + 1]).not.toBe('Analisi');
  });

  it('resta accesa, da sola, sia nell’andamento sia nell’analisi di mercato', async () => {
    for (const pathname of ['/seller/analytics', '/seller/servizi/analisi']) {
      stato.pathname = pathname;
      const { voci } = await monta('completo');
      expect(voci.filter((v) => v.attiva).map((v) => v.testo), pathname).toEqual(['Analisi']);
    }
  });

  it('le altre pagine dei servizi non accendono «Analisi»', async () => {
    stato.pathname = '/seller/servizi/social';
    const { voci } = await monta('completo');
    expect(voci.filter((v) => v.attiva).map((v) => v.testo)).toEqual(['Gestione social e Google']);
  });
});

describe('le due schede in cima alle due pagine', () => {
  it('passano dall’andamento all’analisi di mercato, e quella aperta è segnata', async () => {
    const { schede } = await monta('completo', 'vendite');
    expect(schede.map((s) => [s.testo, s.href])).toEqual([
      ['Le tue vendite', '/seller/analytics'],
      ['Analisi di mercato', '/seller/servizi/analisi'],
    ]);
    expect(schede.filter((s) => s.attiva).map((s) => s.testo)).toEqual(['Le tue vendite']);
    const mercato = await monta('completo', 'mercato');
    expect(mercato.schede.filter((s) => s.attiva).map((s) => s.testo)).toEqual(['Analisi di mercato']);
  });

  it('le due pagine esistono e mettono le schede in cima', async () => {
    const { readFileSync } = await import('node:fs');
    expect(existsSync('app/seller/analytics/page.tsx')).toBe(true);
    expect(existsSync('app/seller/servizi/[servizio]/page.tsx')).toBe(true);
    expect(readFileSync('app/seller/analytics/page.tsx', 'utf8')).toMatch(/<SchedeDellAnalisi attiva="vendite" \/>/);
    expect(readFileSync('app/seller/servizi/[servizio]/page.tsx', 'utf8')).toMatch(/id === 'analisi' && <SchedeDellAnalisi attiva="mercato" \/>/);
  });
});

describe('il negozio in verifica', () => {
  it('tiene «Analisi di mercato» nel menu, e l’andamento, che non può aprire, non c’è', async () => {
    stato.pathname = '/seller/servizi/analisi';
    const { voci } = await monta('in_verifica', 'mercato');
    expect(conAnalisi(voci)).toEqual(['Analisi di mercato']);
    expect(voci.map((v) => v.href)).not.toContain('/seller/analytics');
  });

  it('non vede le schede: «Le tue vendite» lo porterebbe a una pagina chiusa', async () => {
    const { schede } = await monta('in_verifica', 'mercato');
    expect(schede).toEqual([]);
    const senzaRichiesta = await monta('solo_account', 'mercato');
    expect(senzaRichiesta.schede).toEqual([]);
  });

  it('fuori dal guscio le schede non compaiono', async () => {
    const div = document.createElement('div');
    document.body.appendChild(div);
    const root = createRoot(div);
    await act(async () => { root.render(createElement(SchedeDellAnalisi, { attiva: 'vendite' })); });
    expect(div.querySelectorAll('a')).toHaveLength(0);
    act(() => root.unmount());
    div.remove();
  });
});
