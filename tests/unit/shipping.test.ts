import { describe, it, expect } from 'vitest';
import { shippingForEuro, shippingCentsFor } from '@/lib/shipping';

/**
 * Unit test puri per lib/shipping — FONTE UNICA del costo di spedizione,
 * condivisa tra checkout UI e gli endpoint server (sicurezza H1: il server
 * ricalcola sempre l'importo, mai dal client). Senza network / DB.
 *
 * 27/10/2026 — Scelta 8 della carta #209: si paga solo la consegna, per negozio. La tariffa a
 * distanza (2,50 € + 1,20 €/km), quella fissa senza coordinate (4,90 €) e la soglia dei 30 € non
 * esistono più. 28/11/2026 (onda 3, CUC-R12-002) — Le due funzioni non prendono più ingressi: spesa,
 * coordinate, ritiro e codice non cambiavano niente.
 */

describe('shippingForEuro', () => {
  it('non ha ingressi ed è 0', () => {
    expect(shippingForEuro.length).toBe(0);
    expect(shippingForEuro()).toBe(0);
  });
});

describe('shippingCentsFor', () => {
  it('non ha ingressi e restituisce centesimi interi (zero)', () => {
    expect(shippingCentsFor.length).toBe(0);
    const cents = shippingCentsFor();
    expect(cents).toBe(0);
    expect(Number.isInteger(cents)).toBe(true);
  });
});
