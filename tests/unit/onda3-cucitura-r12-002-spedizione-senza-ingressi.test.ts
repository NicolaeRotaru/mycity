import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { shippingCentsFor, shippingForEuro } from '@/lib/shipping';
import { prezziDelCarrello } from '@/lib/ordini/prezzi';

/**
 * Onda 3 · CUC-R12-002 — La funzione della spedizione in centesimi accettava ancora i sette ingressi
 * che non servono (spesa, coordinate del negozio e della porta, ritiro, codice): lib/ordini/prezzi.ts
 * glieli passava e lei li ignorava, e chi legge credeva che la spedizione dipendesse ancora da
 * soglia e distanza. Adesso non ne prende, e il conto del carrello non glieli passa.
 */

const leggi = (f: string) => readFileSync(path.join(process.cwd(), f), 'utf8');

describe('CUC-R12-002 · la spedizione in centesimi non ha ingressi', () => {
  it('shippingCentsFor non dichiara parametri, come shippingForEuro', () => {
    expect(shippingCentsFor.length).toBe(0);
    expect(shippingForEuro.length).toBe(0);
    expect(shippingCentsFor()).toBe(0);
  });

  it('il tipo degli ingressi è sparito, e il conto del carrello chiama la funzione senza argomenti', () => {
    expect(leggi('lib/shipping.ts')).not.toMatch(/IngressiSpedizione/);
    const prezzi = leggi('lib/ordini/prezzi.ts');
    expect(prezzi).toMatch(/shippingCentsFor\(\)/);
    expect(prezzi).not.toMatch(/shippingCentsFor\(\s*\{/);
  });

  it('il conto non cambia con la distanza: stesse cifre con o senza coordinate', () => {
    const base = {
      gruppi: [{ sellerId: 'a', subtotalCents: 1200 }, { sellerId: 'b', subtotalCents: 750 }],
      pickupInStore: false,
      couponSpedizioneGratis: false,
      couponScontoCents: 0,
      consegnaVeloce: false,
    };
    const vicino = prezziDelCarrello({ ...base, coordinateNegozio: () => ({ lat: 45.05, lng: 9.69 }), consegnaLat: 45.051, consegnaLng: 9.691 });
    const lontano = prezziDelCarrello({ ...base, coordinateNegozio: () => ({ lat: null, lng: null }), consegnaLat: null, consegnaLng: null });
    expect(vicino).toEqual(lontano);
  });
});
