import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

let profilo: Record<string, unknown> | null = null;

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ isAuthenticated: true, isLoading: false, isSeller: profilo?.role === 'seller' }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: profilo, isLoading: false }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQueryClient: () => ({}),
}));
vi.mock('@/components/SellerApplicationForm', () => ({
  default: () => <form data-prova="modulo-venditore" />,
}));

const { default: SellPage } = await import('@/app/sell/page');

beforeEach(() => {
  profilo = null;
});

const pulisci = (html: string) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, '');

describe('R08 /sell: la promessa delle 48 ore non sta sopra «ci manca…»', () => {
  it('con qualcosa che manca: niente «Ti contatteremo entro», ma «completa quello che manca e ti rispondiamo»', () => {
    profilo = { role: 'seller', approval_status: 'pending', approval_requested_at: '2026-12-01T10:00:00Z', email: 'a@b.it' };
    const t = pulisci(renderToStaticMarkup(<SellPage />));
    expect(t).toContain('ci manca');
    expect(t).not.toContain('Ti contatteremo entro');
    expect(t).toContain('Completa quello che manca e ti rispondiamo entro 48 ore lavorative');
  });

  it('con tutto a posto: resta «Ti contatteremo entro 48 ore lavorative» e niente «ci manca»', () => {
    profilo = {
      role: 'seller', approval_status: 'pending', approval_requested_at: '2026-12-01T10:00:00Z', email: 'a@b.it',
      business_vat_number: '01234567897', legal_first_name: 'Anna', legal_last_name: 'Rossi',
      legal_fiscal_code: 'RSSNNA80A41G535X', legal_birth_date: '1980-01-01',
      store_name: 'Bar Roma', store_address: 'Via Roma 1, 29121 Piacenza', store_lat: 45.0526, store_lng: 9.693,
    };
    const t = pulisci(renderToStaticMarkup(<SellPage />));
    expect(t).not.toContain('ci manca');
    expect(t).toContain('Ti contatteremo entro 48 ore lavorative');
  });
});
