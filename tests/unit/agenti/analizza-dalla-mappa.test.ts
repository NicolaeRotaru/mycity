import { describe, it, expect } from 'vitest';
import { caselleDalLink, linkAnalizza, LUNGHEZZA_MASSIMA } from '@/lib/agenti/analizza-dal-link';

/**
 * «ANALIZZA» DALLA MAPPA DEI CLIENTI — 1/12/2026. Nicola: «il pulsante analizza che ti porta poi nella pagina analizza
 * con tutti». Il link porta nome, Google Maps e sito alla pagina della scheda, che li rimette nelle caselle e parte.
 */
describe('il link di «Analizza»', () => {
  it('porta nome, Google Maps e sito, e torna uguale dall altra parte', () => {
    const mappa = 'https://www.google.com/maps/search/?api=1&query=Bar%20Sport%2C%20Via%20Roma%201%20Piacenza';
    const link = linkAnalizza({ nome: 'Bar Sport & Caffè', mappa, sito: 'https://barsport.it' });
    expect(link.startsWith('/agente?')).toBe(true);
    expect(caselleDalLink(link.slice('/agente'.length))).toEqual({ nome: 'Bar Sport & Caffè', maps: mappa, social: '', sito: 'https://barsport.it' });
  });

  it('senza mappa né sito porta solo il nome', () => {
    expect(caselleDalLink(linkAnalizza({ nome: 'Fiori di Ada', mappa: null, sito: null }).slice(7))).toEqual({ nome: 'Fiori di Ada', maps: '', social: '', sito: '' });
  });

  it('senza «analizza=1», o con le caselle vuote, non parte niente', () => {
    expect(caselleDalLink('?nome=Bar%20Sport')).toBeNull();
    expect(caselleDalLink('?lavoro=11111111-2222-4333-8444-555555555555')).toBeNull();
    expect(caselleDalLink('?analizza=1&nome=%20%20')).toBeNull();
  });

  it('una casella troppo lunga si taglia', () => {
    expect(caselleDalLink(`?analizza=1&nome=${'a'.repeat(LUNGHEZZA_MASSIMA + 50)}`)!.nome).toHaveLength(LUNGHEZZA_MASSIMA);
  });
});
