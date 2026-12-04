import { describe, it, expect, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * UN BANNER SENZA FOTO: L'ANTEPRIMA LO MOSTRAVA, LA VETRINA NO.
 *
 * Lo schema accetta un banner con la foto vuota, l'anteprima del costruttore lo disegnava su fondo
 * pieno col titolo e il pulsante, e la vetrina vera saltava tutto il blocco (`if (!imageUrl) return
 * null`). Il fornaio leggeva «Sito salvato!» e i clienti non vedevano nessuna promozione.
 * Ora la vetrina lo disegna su fondo pieno, come l'anteprima, e l'anteprima mostra la foto vera.
 */

vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));
vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt: string; src: string }) => createElement('img', { alt, src }),
}));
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
const { default: SitePreview } = await import('@/components/seller/site/SitePreview');
const { default: BannerFields } = await import('@/components/seller/site/BannerFields');

const ACCENT = '#C0492C';
const ctx = { storeId: 's1', accent: ACCENT, site: { theme: 'classico', pages: [] } } as never;
const SALDI = {
  imageUrl: '', heading: 'Saldi di Natale -20%', subheading: '', overlay: 'dark',
  cta: { label: 'Scopri', target: { kind: 'external', url: 'https://example.com/saldi' } },
};

const vetrina = (config: Record<string, unknown>) =>
  renderToStaticMarkup(createElement(BannerSection, { config: config as never, ctx }));
const anteprima = (config: Record<string, unknown>) =>
  renderToStaticMarkup(createElement(SitePreview, {
    page: { id: 'h', slug: '', title: 'Home', visibility: 'public', sections: [{ id: 'b', type: 'banner', enabled: true, config }] } as never,
    theme: 'classico', accent: ACCENT, storeName: 'Forno', storeSlug: 'forno',
  }));

describe('vetrina e anteprima dicono la stessa cosa sul banner', () => {
  it('senza foto la vetrina disegna il banner su fondo pieno col colore del negozio', () => {
    const html = vetrina(SALDI);
    expect(html, 'la vetrina salta il banner senza foto').toContain('Saldi di Natale -20%');
    expect(html).toContain('href="https://example.com/saldi"');
    expect(html).toContain('Scopri');
    expect(html).toContain(`background-color:${ACCENT}`);
    expect(html).not.toContain('<img');
  });

  it('senza foto anche l\'anteprima mostra titolo e pulsante, senza foto inventata', () => {
    const html = anteprima(SALDI);
    expect(html).toContain('Saldi di Natale -20%');
    expect(html).toContain('Scopri');
    expect(html).not.toContain('<img');
  });

  it('con la foto l\'anteprima mostra la foto vera, come la vetrina', () => {
    const conFoto = { ...SALDI, imageUrl: 'https://example.com/pane.jpg', alt: 'Il bancone del forno' };
    expect(anteprima(conFoto), 'l\'anteprima non mostra mai la foto').toMatch(/<img[^>]*src="https:\/\/example\.com\/pane\.jpg"/);
    expect(vetrina(conFoto)).toMatch(/<img[^>]*alt="Il bancone del forno"/);
  });

  it('un banner vuoto non esce in vetrina, e l\'anteprima lo dice', () => {
    const vuoto = { imageUrl: '', heading: '', subheading: '', overlay: 'dark' };
    expect(vetrina(vuoto)).toBe('');
    expect(anteprima(vuoto), 'l\'anteprima disegna un banner che i clienti non vedono').toContain('Banner vuoto: i clienti non lo vedono');
  });

  it('il campo «Immagine» dice che la foto è facoltativa e come esce senza', () => {
    const html = renderToStaticMarkup(createElement(BannerFields, { section: { id: 'b', type: 'banner', enabled: true, config: SALDI } as never, onChange: () => {} }));
    expect(html).toContain('senza foto il banner esce su fondo pieno');
  });
});
