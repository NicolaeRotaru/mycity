/**
 * @vitest-environment jsdom
 */
/**
 * R11-014 — se /sell non riesce a leggere il profilo, dice l'errore e offre «Riprova»:
 * non mostra il modulo vuoto di chi non ha mai chiesto niente.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const mondo = vi.hoisted(() => ({ letture: 0, errore: true }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => (k === 'retry' ? 'Riprova' : k) }));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ isAuthenticated: true, isLoading: false, isSeller: false }),
}));
vi.mock('@/components/SellerApplicationForm', () => ({
  default: () => createElement('form', { 'data-prova': 'modulo-venditore' }),
}));
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'a@b.it' } } }) },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => {
            mondo.letture += 1;
            return mondo.errore
              ? { data: null, error: new Error('rete caduta') }
              : { data: { id: 'u1', role: 'buyer', approval_status: 'none' }, error: null };
          },
        }),
      }),
    }),
  },
}));

const { default: SellPage } = await import('@/app/sell/page');

beforeEach(() => {
  mondo.letture = 0;
  mondo.errore = true;
});

async function monta() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const el = document.createElement('div');
  document.body.appendChild(el);
  await act(async () => {
    createRoot(el).render(createElement(QueryClientProvider, { client: qc }, createElement(SellPage)));
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
  return el;
}

describe('R11-014 /sell con il profilo che non si legge', () => {
  it('mostra l\'errore con «Riprova» e non il modulo vuoto; Riprova rilegge e poi mostra il modulo', async () => {
    const el = await monta();
    expect(el.querySelector('[data-prova="modulo-venditore"]')).toBeNull();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Non riesco a leggere il tuo profilo');
    const bottone = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Riprova'));
    expect(bottone).toBeTruthy();
    const prima = mondo.letture;
    mondo.errore = false;
    await act(async () => { bottone!.click(); await new Promise((r) => setTimeout(r, 80)); });
    expect(mondo.letture).toBeGreaterThan(prima);
    expect(el.querySelector('[data-prova="modulo-venditore"]')).not.toBeNull();
  });
});
