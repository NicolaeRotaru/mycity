import { describe, it, expect } from 'vitest';
import { leggiSito, homePage, pageBySlug, defaultSite } from '@/lib/store-site';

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
});
