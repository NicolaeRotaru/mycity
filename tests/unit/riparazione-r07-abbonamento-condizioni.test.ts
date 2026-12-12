/**
 * Il preventivo degli abbonamenti dice che la commissione sul venduto resta (4/12/2026).
 *
 * Prima i tre abbonamenti del preventivo (components/seller/AbbonamentiInBreve.tsx) dicevano canone, primo mese e
 * disdetta, ma mai che sui prodotti venduti tramite MyCity resta la commissione: lo diceva solo «Solo MyCity».
 * Casi (dato → atteso):
 *  · le tre fasce coi canoni del listino → sotto il titolo c'è la disdetta di sempre E la commissione, col numero
 *    letto dalla costante dei conti veri (COMMISSIONE_PERCENTO), non scritto a mano;
 *  · col primo mese non scontato → la commissione c'è lo stesso.
 */
import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import AbbonamentiInBreve from '@/components/seller/AbbonamentiInBreve';
import { ABBONAMENTI, FASCE, FRASE_CONDIZIONI, type Abbonamento } from '@/lib/agenzia/preventivo';
import { COMMISSIONE_PERCENTO } from '@/app/seller/earnings/commissione';

const testo = (html: string) =>
  html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');

const prezzi = Object.fromEntries(ABBONAMENTI.map((f) => [f, FASCE[f].prezzoMese])) as Record<Abbonamento, number | null>;
const COMMISSIONE = new RegExp(`vendi tramite MyCity resta la commissione (del |dell')${COMMISSIONE_PERCENTO}%`);
// Col primo mese non scontato la frase delle condizioni è la stessa, senza la promessa del primo mese a metà.
const DISDETTA = FRASE_CONDIZIONI.replace(' Il primo mese costa la metà.', '');

describe('i tre abbonamenti del preventivo', () => {
  it('dicono la disdetta e che sul venduto tramite MyCity resta la commissione della costante', () => {
    for (const primoMeseScontato of [true, false]) {
      const t = testo(renderToStaticMarkup(createElement(AbbonamentiInBreve, { consigliato: 'business', prezzi, primoMeseScontato })));
      expect(t, `primo mese scontato: ${primoMeseScontato}`).toContain(primoMeseScontato ? FRASE_CONDIZIONI : DISDETTA);
      if (!primoMeseScontato) expect(t, 'primo mese scontato: false').not.toContain('Il primo mese costa la metà');
      expect(t, `primo mese scontato: ${primoMeseScontato}`).toMatch(COMMISSIONE);
    }
  });

  it('lo dicono anche quando le fasce sono link al loro preventivo', () => {
    const t = testo(renderToStaticMarkup(createElement(AbbonamentiInBreve, {
      consigliato: 'base', prezzi, primoMeseScontato: true, scelta: 'premium', hrefDi: (f: Abbonamento) => `/preventivo/x?fascia=${f}`,
    })));
    expect(t).toMatch(COMMISSIONE);
    expect(t).toContain('Tocca una fascia per vedere il suo preventivo.');
  });
});
