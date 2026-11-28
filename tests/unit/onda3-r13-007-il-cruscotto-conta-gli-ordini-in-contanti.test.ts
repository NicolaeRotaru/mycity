import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { metricheVenditore, ordineRicevuto, sottotitoloOrdini, type OrdinePerMetriche } from '@/lib/metriche-venditore';

/**
 * 28/11/2026 (R13-007, onda 3) — IL CRUSCOTTO DEL NEGOZIO NON SEGNA «0 ORDINI OGGI» COI CONTANTI.
 *
 * Un ordine in contanti nasce PENDING e diventa PAID solo quando il fattorino conferma l'incasso.
 * Il riquadro «Oggi € … · N ordini · al netto» contava gli ordini con la regola del fatturato: alle
 * 9 il fornaio con tre ordini in contanti da preparare leggeva «0 ordini». Ora gli ordini si contano
 * RICEVUTI (contanti da incassare compresi), i soldi restano quelli entrati, e accanto si dice quanto
 * resterà al negozio sui contanti ancora da incassare.
 */
const adesso = new Date();
const contanti = (extra: Partial<OrdinePerMetriche> = {}): OrdinePerMetriche => ({
  total_price: 23, payment_method: 'cod', payment_status: 'PENDING', delivery_status: 'NEW',
  seller_payout_cents: 1800, seller_payout_reversed_cents: 0, application_fee_cents: 200,
  delivery_fee_cents: 300, shipping_cost: 0, created_at: adesso.toISOString(), ...extra,
});

describe('R13-007 — gli ordini in contanti ancora da incassare contano come ricevuti', () => {
  it('IL CASO CHE ROMPEVA — tre ordini in contanti da preparare: 3 ordini ricevuti, € 0 incassati, € 54 da incassare', () => {
    const m = metricheVenditore([contanti(), contanti({ delivery_status: 'ACCEPTED' }), contanti({ delivery_status: 'OUT_FOR_DELIVERY' })]);
    expect(m.ricevuti, 'il fornaio legge «0 ordini» con tre ordini da preparare').toBe(3);
    expect(m.ordini).toBe(0);
    expect(m.tuoNettoCents).toBe(0);
    expect(m.daIncassareCents).toBe(5400);
    expect(sottotitoloOrdini(m.ricevuti, m.daIncassareCents)).toMatch(/^3 ordini · al netto · 54,00\s?€ in contanti da incassare$/);
  });

  it('il contante incassato passa da «da incassare» al netto, e un annullato non conta da nessuna parte', () => {
    const m = metricheVenditore([
      contanti({ payment_status: 'PAID', delivery_status: 'DELIVERED' }),
      contanti(),
      contanti({ delivery_status: 'CANCELED' }),
    ]);
    expect(m.ricevuti).toBe(2);
    expect(m.ordini).toBe(1);
    expect(m.tuoNettoCents).toBe(1800);
    expect(m.daIncassareCents).toBe(1800);
  });

  it('una carta non pagata (PENDING) non è un ordine ricevuto; il singolare si dice al singolare', () => {
    expect(ordineRicevuto(contanti({ payment_method: 'card' }))).toBe(false);
    expect(sottotitoloOrdini(1, 0)).toBe('1 ordine · al netto');
  });

  it('IL CASO CHE ROMPEVA — il cruscotto e Andamento leggono il modo di pagamento e contano i ricevuti', () => {
    const cruscotto = readFileSync('app/seller/dashboard/page.tsx', 'utf8');
    expect(cruscotto).toMatch(/payment_status, payment_method/);
    expect(cruscotto).toMatch(/ordiniOggi: oggi\.ricevuti/);
    const andamento = readFileSync('app/seller/analytics/page.tsx', 'utf8');
    expect(andamento).toMatch(/payment_status, payment_method/);
    expect(andamento).toMatch(/filter\(ordineRicevuto\)/);
  });
});
