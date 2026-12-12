import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * R11-003 — Dopo l'invio (richiesta in valutazione) /sell dice che si può già preparare dati del negozio e prodotti,
 * col collegamento al pannello del negozio; «continua a comprare» non è più il messaggio.
 * Chi non ha ancora mandato la richiesta vede il modulo, non questo riquadro.
 */
let profilo: Record<string, unknown> | null = null;

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ isAuthenticated: true, isLoading: false, isSeller: profilo?.role === 'seller' }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: profilo, isLoading: false }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQueryClient: () => ({}),
}));
vi.mock('@/components/SellerApplicationForm', () => ({ default: () => <form data-prova="modulo-venditore" /> }));

const { default: SellPage } = await import('@/app/sell/page');

beforeEach(() => { profilo = null; });
const pulisci = (html: string) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, '');

describe('R11-003 /sell dopo l\'invio', () => {
  it('dice che si può già preparare dati del negozio e prodotti e porta al pannello, senza «continuare a comprare» come messaggio', () => {
    profilo = { role: 'seller', approval_status: 'pending', approval_requested_at: '2026-12-01T10:00:00Z', email: 'a@b.it' };
    const html = renderToStaticMarkup(<SellPage />);
    const t = pulisci(html);
    expect(t).toContain('preparare i dati del negozio e i prodotti dal pannello');
    // Il negozio in verifica non ha la vetrina nel menu e /seller/site non gli si apre: non si promette.
    expect(t).not.toContain('vetrina');
    expect(t).not.toContain('continuare a comprare');
    expect(html).toContain('href="/seller/dashboard"');
    // Il bottone del pannello è quello principale, «Continua a comprare» (?shop=1) quello secondario.
    const bottone = (href: string) => (html.match(new RegExp(`<a[^>]*href="${href.replace(/[?/]/g, '\\$&')}"[^>]*>`)) ?? [''])[0];
    expect(bottone('/seller/dashboard')).toContain('bg-primary-700');
    expect(bottone('/seller/dashboard')).not.toContain('bg-white');
    expect(bottone('/?shop=1')).toContain('bg-white');
    expect(bottone('/?shop=1')).not.toContain('bg-primary-700');
    expect(html.indexOf('href="/seller/dashboard"')).toBeLessThan(html.indexOf('href="/?shop=1"'));
  });

  it('chi non ha mandato la richiesta vede il modulo, non il riquadro dell\'attesa', () => {
    profilo = { role: 'buyer', approval_status: 'pending', email: 'a@b.it' };
    const html = renderToStaticMarkup(<SellPage />);
    expect(html).toContain('modulo-venditore');
    expect(pulisci(html)).not.toContain('pannello del negozio');
  });
});
