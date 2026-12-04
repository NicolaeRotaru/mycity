import { describe, it, expect, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ctaHref, defaultSite } from '@/lib/store-site';

/**
 * IL PULSANTE «CATEGORIA» DEL BANNER PORTAVA I CLIENTI FRA I PRODOTTI DEGLI ALTRI NEGOZI.
 *
 * Il forno mette «Scopri i nostri dolci» con pulsante Categoria → Dolci: il pulsante apriva
 * /category/dolci, la pagina di tutta la città con le altre pasticcerie. Ora il pulsante resta
 * nella vetrina del negozio, e la scelta «Categoria» (l'elenco di tutte le categorie del
 * marketplace) non si offre più.
 */

vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => createElement('a', { href }, children) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }), usePathname: () => '/seller/site', useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isError: false, refetch: vi.fn() }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
}));

const { default: BannerSection } = await import('@/components/store-sections/BannerSection');
const { default: BannerFields } = await import('@/components/seller/site/BannerFields');

const DOLCI = { kind: 'category', categorySlug: 'dolci' } as const;
const banner = (cta?: unknown) => ({
  id: 'b1', type: 'banner', enabled: true,
  config: { imageUrl: 'https://example.com/torta.jpg', heading: 'Scopri i nostri dolci', subheading: '', overlay: 'dark', ...(cta ? { cta } : {}) },
});

describe('il pulsante «Categoria» resta nel negozio', () => {
  it('ctaHref porta alla vetrina del negozio, non alla categoria di tutta la città', () => {
    const href = ctaHref(DOLCI, 'forno-1', defaultSite());
    expect(href, 'il pulsante apre la categoria del marketplace').not.toMatch(/^\/category\//);
    expect(href).toBe('/store/forno-1?categoria=dolci');
  });

  it('sulla vetrina il pulsante di un banner già salvato con «Categoria» punta al negozio', () => {
    const ctx = { storeId: 'forno-1', accent: '#C0492C', site: defaultSite() } as never;
    const html = renderToStaticMarkup(createElement(BannerSection, {
      config: banner({ label: 'Scopri', target: DOLCI }).config as never, ctx,
    }));
    expect(html).toContain('href="/store/forno-1?categoria=dolci"');
    expect(html).not.toContain('href="/category/');
  });
});

describe('nel costruttore «Categoria» non si sceglie più', () => {
  const modulo = (cta?: unknown) =>
    renderToStaticMarkup(createElement(BannerFields, { section: banner(cta) as never, onChange: () => {} }));

  it('un banner nuovo non offre «Categoria» fra i pulsanti', () => {
    for (const html of [modulo(), modulo({ label: 'Scopri', target: { kind: 'external', url: 'https://example.com' } })]) {
      expect(html, 'il menu offre ancora la categoria di tutto il marketplace').not.toContain('value="category"');
      expect(html).toContain('value="product"');
    }
  });

  it('un banner già salvato con «Categoria» lo dice, e non mostra l\'elenco delle categorie della città', () => {
    const html = modulo({ label: 'Scopri', target: DOLCI });
    expect(html).toContain('Il pulsante porta alla tua vetrina');
    expect(html).not.toContain('Tutte le categorie');
    expect(html).not.toMatch(/<label[^>]*>Categoria<\/label>/);
  });
});
