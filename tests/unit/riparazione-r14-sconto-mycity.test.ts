import { describe, it, expect } from 'vitest';
import { computeOrderSplit } from '@/lib/stripe/client';
import { prezziDelCarrello } from '@/lib/ordini/prezzi';

/**
 * 5/12/2026 (R14-006) — IL CODICE SCONTO DI MYCITY NON LO PAGA IL NEGOZIO.
 *
 * I codici sconto sono solo di MyCity (la tabella `coupons` non ha un negozio, li crea
 * l'amministratore). Il netto del negozio si calcolava sul totale già scontato: su 20 € di pane con
 * 5 € di codice il negozio incassava 13,50 € invece di 18 €. `computeOrderSplit` adesso riceve la
 * quota del codice dell'ordine (`couponPortionCents`) e calcola commissione e netto sul prezzo prima
 * dello sconto di MyCity. Gli sconti del negozio (il prezzo che mette lui ai prodotti) restano suoi.
 *
 * Conti veri: `prezziDelCarrello` e `computeOrderSplit`, nessuna chiamata a Stripe né al database.
 */

type Carrello = { merci?: number[]; codiceCents?: number; ritiro?: boolean };

function prezzi({ merci = [2000], codiceCents = 0, ritiro = false }: Carrello) {
  return prezziDelCarrello({
    gruppi: merci.map((s, i) => ({ sellerId: `negozio-${i}`, subtotalCents: s })),
    coordinateNegozio: () => ({ lat: null, lng: null }),
    consegnaLat: null,
    consegnaLng: null,
    pickupInStore: ritiro,
    couponSpedizioneGratis: false,
    couponScontoCents: codiceCents,
    consegnaVeloce: false,
  });
}

/** Il conto di ogni ordine del carrello, con lo sconto di MyCity a carico di MyCity. */
function conti(c: Carrello) {
  return prezzi(c).gruppi.map((g) => ({
    g,
    ...computeOrderSplit({
      totalCents: g.totalCents,
      deliveryFeeCents: g.deliveryFeeCents,
      shippingCents: g.shippingCents,
      scontoMyCityCents: g.couponPortionCents,
    }),
  }));
}

describe('R14-006 — lo sconto di MyCity non pesa sul negozio', () => {
  it('20 € di pane con 5 € di codice MyCity: commissione 2 €, negozio 18 €', () => {
    const [o] = conti({ codiceCents: 500 });
    expect(o.g.couponPortionCents).toBe(500);
    expect(o.subtotalCents).toBe(2000);
    expect(o.applicationFeeCents).toBe(200);
    expect(o.sellerPayoutCents).toBe(1800);
  });

  it('col codice il negozio incassa quanto senza codice (consegna e ritiro)', () => {
    for (const ritiro of [false, true]) {
      const [senza] = conti({ ritiro });
      const [con] = conti({ ritiro, codiceCents: 500 });
      expect(con.sellerPayoutCents).toBe(senza.sellerPayoutCents);
      expect(con.applicationFeeCents).toBe(senza.applicationFeeCents);
    }
  });

  it('lo sconto che fa il negozio resta suo: pane messo a 15 € invece di 20 € → base 15 €, negozio 13,50 €', () => {
    const [o] = conti({ merci: [1500] });
    expect(o.applicationFeeCents).toBe(150);
    expect(o.sellerPayoutCents).toBe(1350);
  });

  it('su tre negozi con un codice da 10,01 € ogni negozio incassa il 90% della sua merce, al centesimo', () => {
    const merci = [3000, 2500, 1700];
    const os = conti({ merci, codiceCents: 1001 });
    expect(os.reduce((s, o) => s + o.g.couponPortionCents, 0)).toBe(1001);
    os.forEach((o, i) => {
      expect(o.subtotalCents).toBe(merci[i]);
      expect(o.sellerPayoutCents).toBe(merci[i] - o.applicationFeeCents);
      // Quadra: netto + commissione + consegna + spedizione = pagato dal cliente + sconto di MyCity.
      expect(o.sellerPayoutCents + o.applicationFeeCents + o.g.deliveryFeeCents + o.g.shippingCents)
        .toBe(o.g.totalCents + o.g.couponPortionCents);
    });
  });

  it('senza la quota del codice il conto resta quello di prima; una quota storta non conta', () => {
    expect(computeOrderSplit({ totalCents: 2300, deliveryFeeCents: 300, shippingCents: 0 }))
      .toEqual({ subtotalCents: 2000, applicationFeeCents: 200, sellerPayoutCents: 1800 });
    for (const storta of [Number.NaN, -500, Number.POSITIVE_INFINITY]) {
      expect(computeOrderSplit({ totalCents: 2300, deliveryFeeCents: 300, shippingCents: 0, scontoMyCityCents: storta }).sellerPayoutCents)
        .toBe(1800);
    }
  });

  it('perché le due strade non la passano ancora: la quota del negozio supera quello che il cliente paga', () => {
    // Carta: negozio + fattorino escono dalla stessa charge (source_transaction), che vale quanto il pagato.
    const [consegna] = conti({ codiceCents: 500 });
    expect(consegna.g.totalCents).toBe(1800);
    expect(consegna.sellerPayoutCents + consegna.g.riderFeeCents).toBeGreaterThan(consegna.g.totalCents);
    // Contanti col ritiro: 18 € al negozio su 15 € pagati, oltre il paletto della migrazione 146.
    const [ritiro] = conti({ ritiro: true, codiceCents: 500 });
    expect(ritiro.g.totalCents).toBe(1500);
    expect(ritiro.sellerPayoutCents).toBeGreaterThan(ritiro.g.totalCents);
  });
});
