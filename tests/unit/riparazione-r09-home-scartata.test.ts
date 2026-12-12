import { describe, it, expect } from 'vitest';
import { leggiSito, homePage, pageBySlug, defaultSite, MAX_PAGES } from '@/lib/store-site';

/**
 * Se la home salvata non è valida (qui: titolo vuoto) la lettura tollerante la scarta.
 * La prima pagina personalizzata non deve diventare la home del negozio.
 */

const sezione = { id: 's1', type: 'richText', enabled: true, config: { html: '<p>Chi siamo</p>' } };
const homeRotta = { id: 'home', slug: '', title: '', sections: [] };
const chiSiamo = { id: 'p1', slug: 'chi-siamo', title: 'Chi siamo', sections: [sezione] };
const contatti = { id: 'p2', slug: 'contatti', title: 'Contatti', sections: [] };

describe('lettura tollerante: home scartata', () => {
  it('la home resta la home di partenza e la prima pagina personalizzata resta al suo indirizzo', () => {
    const { site, scartate } = leggiSito({ theme: 'classico', pages: [homeRotta, chiSiamo, contatti] });
    expect(homePage(site).slug).toBe('');
    expect(homePage(site).title).toBe(defaultSite().pages[0].title);
    expect(pageBySlug(site, 'chi-siamo')?.title).toBe('Chi siamo');
    expect(site.pages.map((p) => p.slug)).toEqual(['', 'chi-siamo', 'contatti']);
    expect(scartate.some((x) => x.dove === 'home')).toBe(true);
  });

  it('un sito con una home valida non cambia', () => {
    const home = { id: 'home', slug: '', title: 'Home', sections: [sezione] };
    const { site, scartate } = leggiSito({ theme: 'classico', pages: [home, { ...contatti, title: '' }] });
    expect(site.pages.map((p) => p.slug)).toEqual(['']);
    expect(scartate.some((x) => x.dove === 'home')).toBe(false);
  });

  it('una home VALIDA oltre il massimo di pagine non viene scartata dal limite né sostituita dalla home di partenza', () => {
    const home = { id: 'home', slug: '', title: 'La mia home', sections: [sezione] };
    const altre = Array.from({ length: MAX_PAGES }, (_, i) => ({ id: `p${i}`, slug: `pagina-${i}`, title: `Pagina ${i}`, sections: [] }));
    const { site, scartate } = leggiSito({ theme: 'classico', pages: [...altre, home] });
    expect(site.pages.length).toBe(MAX_PAGES);
    expect(homePage(site).title).toBe('La mia home');
    expect(homePage(site).sections).toHaveLength(1);
    // si toglie l'ultima pagina che non è la home, e il motivo dice il vero
    expect(pageBySlug(site, `pagina-${MAX_PAGES - 1}`)).toBeUndefined();
    expect(pageBySlug(site, 'pagina-0')?.title).toBe('Pagina 0');
    expect(scartate.some((x) => x.dove === 'home')).toBe(false);
    expect(scartate.some((x) => x.dove === `pagina «Pagina ${MAX_PAGES - 1}»` && /oltre il massimo/.test(x.motivo))).toBe(true);
    expect(scartate.some((x) => /home salvata non era valida/.test(x.motivo))).toBe(false);
  });

  it('home valida oltre il massimo, con un\'altra pagina rotta in mezzo: la home resta', () => {
    const home = { id: 'home', slug: '', title: 'La mia home', sections: [sezione] };
    const altre = Array.from({ length: MAX_PAGES + 2 }, (_, i) => ({ id: `p${i}`, slug: `pagina-${i}`, title: i === 1 ? '' : `Pagina ${i}`, sections: [] }));
    const { site } = leggiSito({ theme: 'classico', pages: [...altre, home] });
    expect(site.pages.length).toBeLessThanOrEqual(MAX_PAGES);
    expect(homePage(site).title).toBe('La mia home');
  });
});
