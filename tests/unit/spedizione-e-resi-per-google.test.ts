import { describe, expect, it } from 'vitest';
import { spedizioneEResiPerGoogle } from '@/lib/seo/spedizione-e-resi-per-google';

// t-dae794 — Esegue la funzione che scrive spedizione e reso nei dati strutturati del prodotto.
describe('spedizione e resi nell\'etichetta prodotto per Google', () => {
  it('prodotto da 12 €: consegna 3,00 € in Italia, in giornata o al più domani', () => {
    const { shippingDetails } = spedizioneEResiPerGoogle({ prezzoCents: 1200, nonRecedibile: false });
    expect(shippingDetails?.shippingRate).toEqual({ '@type': 'MonetaryAmount', value: '3.00', currency: 'EUR' });
    expect(shippingDetails?.shippingDestination).toEqual({ '@type': 'DefinedRegion', addressCountry: 'IT' });
    expect(shippingDetails?.deliveryTime.handlingTime).toMatchObject({ minValue: 0, maxValue: 1, unitCode: 'DAY' });
    expect(shippingDetails?.deliveryTime.transitTime).toMatchObject({ minValue: 0, maxValue: 0, unitCode: 'DAY' });
  });

  it('prodotto da 5 €: sotto i 10 € di merce la consegna è 4,00 €', () => {
    expect(spedizioneEResiPerGoogle({ prezzoCents: 500, nonRecedibile: false }).shippingDetails?.shippingRate.value).toBe('4.00');
  });

  it('prodotto escluso dal recesso: «reso non permesso», non i 14 giorni', () => {
    const { hasMerchantReturnPolicy } = spedizioneEResiPerGoogle({ prezzoCents: 1200, nonRecedibile: true });
    expect(hasMerchantReturnPolicy?.returnPolicyCategory).toBe('https://schema.org/MerchantReturnNotPermitted');
    expect(hasMerchantReturnPolicy).not.toHaveProperty('merchantReturnDays');
  });

  it('prodotto normale: 14 giorni, al negozio o per posta, rimborso pieno', () => {
    const { hasMerchantReturnPolicy } = spedizioneEResiPerGoogle({ prezzoCents: 1200, nonRecedibile: false });
    expect(hasMerchantReturnPolicy).toMatchObject({
      applicableCountry: 'IT',
      returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
      merchantReturnDays: 14,
      returnMethod: ['https://schema.org/ReturnInStore', 'https://schema.org/ReturnByMail'],
      refundType: 'https://schema.org/FullRefund',
    });
  });

  it('spese del reso per motivo: cambio idea a carico del cliente, difetto gratis, nessun returnFees unico', () => {
    const { hasMerchantReturnPolicy } = spedizioneEResiPerGoogle({ prezzoCents: 1200, nonRecedibile: false });
    expect(hasMerchantReturnPolicy?.customerRemorseReturnFees).toBe('https://schema.org/ReturnFeesCustomerResponsibility');
    expect(hasMerchantReturnPolicy?.itemDefectReturnFees).toBe('https://schema.org/FreeReturn');
    expect(hasMerchantReturnPolicy).not.toHaveProperty('returnFees');
  });

  it('se non sappiamo se è escluso, nessuna politica di reso (mai 14 giorni promessi a caso)', () => {
    expect(spedizioneEResiPerGoogle({ prezzoCents: 1200, nonRecedibile: null }).hasMerchantReturnPolicy).toBeUndefined();
  });

  it('un servizio non si consegna e non si rende: niente shippingDetails né politica di reso', () => {
    const servizio = spedizioneEResiPerGoogle({ prezzoCents: 10000, nonRecedibile: false, servizio: true });
    expect(servizio.shippingDetails).toBeUndefined();
    expect(servizio.hasMerchantReturnPolicy).toBeUndefined();
  });
});
