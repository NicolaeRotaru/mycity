import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * R11-004 — Pagina abbonamento, pagamento non riuscito: il negozio in verifica non legge «scrivici dall'Aiuto»
 * (per lui l'Aiuto è chiuso dal portiere), ma «Scrivici» verso i contatti, come in «Dati del negozio».
 * Il negozio approvato resta con l'Aiuto del pannello.
 */
const stato = vi.hoisted(() => ({ profilo: null as null | Record<string, unknown> }));

vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({
    data: {
      attivo: { fascia: 'base', stato: 'past_due', rinnovoIl: null, incluso: false },
      tipoAttivita: 'negozio',
    },
    isLoading: false,
    isError: false,
    refetch: () => undefined,
  }),
}));
vi.mock('@/components/hooks/useProfile', () => ({ useProfile: () => ({ profile: stato.profilo }) }));
vi.mock('@/components/seller/AnalisiAziendale', () => ({ default: () => null }));
vi.mock('@/components/seller/OffertaSuMisura', () => ({ default: () => null }));
vi.mock('@/components/seller/VisitaSdg', () => ({ default: () => null }));
vi.mock('@/components/seller/AbbonamentoUnico', () => ({ default: () => null }));
vi.mock('@/components/seller/SellerPageTitle', () => ({ default: () => null }));
vi.mock('@/components/seller/preventivo-agenzia', () => ({ CHIAVE_PREVENTIVO: ['p'], leggiPreventivoAgenzia: () => null }));

const { default: Pagina } = await import('@/app/seller/abbonamento/page');
const pulisci = (html: string) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, '');

beforeEach(() => { stato.profilo = null; });

describe('R11-004 pagina abbonamento: dove scrivere se il pagamento non è riuscito', () => {
  it('negozio in verifica: «Scrivici» verso i contatti, niente «dall\'Aiuto»', () => {
    stato.profilo = { role: 'seller', is_approved: false };
    const html = renderToStaticMarkup(<Pagina />);
    expect(pulisci(html)).not.toContain('dall’Aiuto');
    expect(html).toContain('href="/contact"');
    expect(html).not.toContain('href="/seller/help"');
  });
  it('negozio approvato: l\'Aiuto del pannello', () => {
    stato.profilo = { role: 'seller', is_approved: true };
    const html = renderToStaticMarkup(<Pagina />);
    expect(pulisci(html)).toContain('Scrivici dall’Aiuto');
    expect(html).toContain('href="/seller/help"');
  });
  it('profilo non ancora letto: nessun canale nominato', () => {
    const html = renderToStaticMarkup(<Pagina />);
    expect(pulisci(html)).not.toContain('Aiuto');
    expect(html).not.toContain('href="/contact"');
  });
});
