import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * R11-010 — Il fattorino (o l'amministratore) che apre «vendi su mycity» non legge il consiglio da collaudatore
 * «per una prova… finestra in incognito»: in produzione non c'è, in sviluppo resta.
 */
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ isAuthenticated: true, isLoading: false, isSeller: false }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: { role: 'rider', email: 'f@b.it' }, isLoading: false }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQueryClient: () => ({}),
}));
vi.mock('@/components/SellerApplicationForm', () => ({ default: () => <form /> }));

const { default: SellPage } = await import('@/app/sell/page');
afterEach(() => { vi.unstubAllEnvs(); });

describe('R11-010 /sell con un account di un altro ruolo', () => {
  it('in produzione non c\'è il consiglio dell\'incognito, ma c\'è la strada vera', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const html = renderToStaticMarkup(<SellPage />);
    expect(html).toContain('Esci e registra il negozio');
    expect(html).not.toMatch(/incognito/i);
  });
  it('in sviluppo il consiglio resta per chi collauda', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(renderToStaticMarkup(<SellPage />)).toMatch(/incognito/i);
  });
});
