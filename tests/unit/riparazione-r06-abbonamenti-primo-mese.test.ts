/**
 * Il riassunto dei tre abbonamenti promette «il primo mese costa la metà» solo quando lo sconto vale.
 * Casi (dato → atteso):
 *  · primo mese scontato → la frase c'è, e c'è la disdetta;
 *  · primo mese non più scontato → la frase non c'è, la disdetta e la commissione restano.
 */
import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import AbbonamentiInBreve from '@/components/seller/AbbonamentiInBreve';
import { ABBONAMENTI, FASCE, type Abbonamento } from '@/lib/agenzia/preventivo';

const testo = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const prezzi = Object.fromEntries(ABBONAMENTI.map((f) => [f, FASCE[f].prezzoMese])) as Record<Abbonamento, number | null>;
const rendi = (primoMeseScontato: boolean) =>
  testo(renderToStaticMarkup(createElement(AbbonamentiInBreve, { consigliato: 'business', prezzi, primoMeseScontato })));

describe('il primo mese a metà nel riassunto degli abbonamenti', () => {
  it('con lo sconto che vale la promessa c\'è', () => {
    const t = rendi(true);
    expect(t).toContain('Il primo mese costa la metà.');
    expect(t).toContain('Nessun vincolo di durata');
  });
  it('con lo sconto che non vale la promessa non c\'è, il resto delle condizioni sì', () => {
    const t = rendi(false);
    expect(t).not.toMatch(/primo mese/i);
    expect(t).toContain('Nessun vincolo di durata');
    expect(t).toContain('resta la commissione');
  });
});
