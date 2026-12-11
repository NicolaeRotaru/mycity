import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { defaultSite } from '@/lib/store-site';

const stato = vi.hoisted(() => ({
  aggiorna: vi.fn(),
  mutazioni: [] as { mutationFn: (s: unknown) => Promise<unknown> }[],
  profilo: null as null | Record<string, unknown>,
  pagina: null as null | string,
}));

vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (h: (ctx: { user: { id: string }; req: Request }) => unknown) => (req: Request) =>
    h({ user: { id: 'negozio-1' }, req }),
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => ({ update: (v: unknown) => ({ eq: async () => { stato.aggiorna(v); return { error: null }; } }) }),
  }),
}));
vi.mock('@/lib/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: null } }) } },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }), usePathname: () => '/seller/site', useSearchParams: () => new URLSearchParams(stato.pagina ? { page: stato.pagina } : {}),
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useMutation: (opzioni: { mutationFn: (s: unknown) => Promise<unknown> }) => {
    stato.mutazioni.push(opzioni);
    return { mutate: vi.fn(), isPending: false };
  },
  useQuery: () => ({ data: stato.profilo, isLoading: false, isError: false, refetch: vi.fn() }),
}));

const { default: SiteEditor } = await import('@/components/seller/site/SiteEditor');

const sitoConBloccoRotto = () => {
  const base = defaultSite();
  return {
    ...base,
    pages: [
      base.pages[0],
      { id: 'chi', slug: 'chi-siamo', title: 'Chi siamo', visibility: 'public', seo: { noindex: false },
        sections: [
          { id: 't1', type: 'richText', enabled: true, config: { heading: 'Storia', body: 'x'.repeat(5000) } },
          { id: 'f1', type: 'faq', enabled: true, config: { heading: 'Domande', items: [{ q: 'Aprite?', a: 'Sì.' }] } },
        ] },
    ],
  };
};

beforeEach(() => { stato.mutazioni = []; stato.profilo = null; stato.pagina = null; });

describe('la vetrina con un blocco non valido lo dice prima del «Salva sito»', () => {
  it('con un blocco scartato l\'editor avvisa, dice dove e che salvando resta fuori', () => {
    stato.profilo = { id: 'negozio-1', store_name: 'Forno', store_site: sitoConBloccoRotto() };
    const html = renderToStaticMarkup(<SiteEditor />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('Una parte del sito salvato non era valida ed è stata tolta');
    expect(html).toContain('Chi siamo');
    expect(html).toContain('blocco 1');
  });
  it('lo stesso avviso c\'è nell\'editor di pagina (?page=), dove sta anche «Salva sito»', () => {
    stato.profilo = { id: 'negozio-1', store_name: 'Forno', store_site: sitoConBloccoRotto() };
    stato.pagina = 'chi';
    const html = renderToStaticMarkup(<SiteEditor />);
    expect(html, 'controprova: è la schermata di pagina, col bottone').toContain('Salva sito');
    expect(html).not.toContain('La tua vetrina');
    expect(html).toContain('role="alert"');
    expect(html).toContain('Una parte del sito salvato non era valida ed è stata tolta');
    expect(html).toContain('blocco 1');
  });
  it('nell\'editor di pagina, con un sito tutto valido, nessun avviso', () => {
    stato.profilo = { id: 'negozio-1', store_name: 'Forno', store_site: defaultSite() };
    stato.pagina = defaultSite().pages[0].id;
    const html = renderToStaticMarkup(<SiteEditor />);
    expect(html).toContain('Salva sito');
    expect(html).not.toContain('non era valida');
  });
  it('con un sito tutto valido non c\'è nessun avviso', () => {
    const base = defaultSite();
    stato.profilo = { id: 'negozio-1', store_name: 'Forno', store_site: base };
    expect(renderToStaticMarkup(<SiteEditor />)).not.toContain('non era valida');
  });
});
