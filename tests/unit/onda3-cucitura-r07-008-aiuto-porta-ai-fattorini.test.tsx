import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * 28/11/2026 (onda3, cucitura B) — R07-008: IL CENTRO ASSISTENZA NON INVITA PIÙ A CANDIDARSI DAL SITO.
 *
 * Decisione 1 del 26/10: i fattorini li cerchiamo di persona e «Diventa rider» porta a un contatto.
 * R07 aveva chiuso le quattro porte che reclutavano dal modulo (iscrizione, riquadro dell'accesso,
 * FAQ, «Lavora con noi»), ma la scheda «Diventa rider» del Centro assistenza diceva ancora
 * «Nuovo su MyCity? Ti candidi dal sito» e mandava a «Lavora con noi». Qui la pagina vera montata:
 * la scheda porta a /fattorini e dice la stessa cosa delle altre porte.
 */

const testo = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&apos;/g, '\'').replace(/\s+/g, ' ');

describe('onda3 cucitura R07-008 · la scheda «Diventa rider» del Centro assistenza', () => {
  it('porta alla pagina dei fattorini e dice «di persona», non «ti candidi dal sito»', async () => {
    const { default: HelpPage } = await import('@/app/help/page');
    const html = renderToStaticMarkup(createElement(HelpPage));
    const scheda = html.match(/<a[^>]*href="([^"]+)"[^>]*>(?:(?!<\/a>)[\s\S])*Diventa rider(?:(?!<\/a>)[\s\S])*<\/a>/);
    expect(scheda, 'la scheda «Diventa rider» non c’è').not.toBeNull();
    expect(scheda![1]).toBe('/fattorini');
    const t = testo(scheda![0]);
    expect(t).toContain('Per ora i fattorini li cerchiamo di persona');
    expect(t).not.toMatch(/candid/i);
    expect(testo(html)).not.toMatch(/Ti candidi dal sito/);
  });
});
