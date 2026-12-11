/**
 * 11/12/2026 (t-dae794) — SPEDIZIONE E RESI VERI NELL'ETICHETTA DEL PRODOTTO.
 *
 * I dati strutturati della scheda (`Product` → `offers`) non dicevano a Google quanto costa la
 * consegna né se il prodotto si può rendere: Google li mostra nei risultati e li chiede per le
 * schede prodotto. Qui non si scrive nessun numero a mano: la tariffa è quella della cassa
 * (`tariffaConsegnaCents`), il reso è quello della pagina Resi e di `fraseResoDelProdotto`.
 *
 * Cosa resta fuori, di proposito:
 * - La zona: consegniamo a Piacenza, fino a `RAGGIO_CONSEGNA_KM` dal negozio. Lo schema non sa dire
 *   «5 km da qui» e i CAP sarebbero un'ipotesi (operations, 11/12): si dichiara solo il paese.
 * - I servizi (`tipo = 'servizio'`, es. gli abbonamenti): non si consegna niente e non si riporta
 *   niente: né spedizione né politica di reso.
 * - Il reso quando non sappiamo se il prodotto è escluso (lettura caduta): nessuna politica,
 *   piuttosto che promettere 14 giorni su un pane.
 */
import { tariffaConsegnaCents } from '@/lib/ordini/prezzi';

/** I giorni del ripensamento: gli stessi di `FRASE_RESO` e della pagina Resi. */
export const GIORNI_DEL_RESO = 14;

export type IngressiSpedizioneEResi = {
  /** Il prezzo che il cliente paga ora per UN pezzo, in centesimi (con lo sconto attivo). */
  prezzoCents: number;
  /**
   * Vero se il prodotto è escluso dal recesso (spunta `non_recedibile`, categoria dei freschi,
   * conservazione in frigo). `null` = non lo sappiamo: niente politica di reso.
   */
  nonRecedibile: boolean | null;
  /** Vero per un servizio (si prenota, non si consegna): niente `shippingDetails`. */
  servizio?: boolean;
};

const giorni = (min: number, max: number) => ({ '@type': 'QuantitativeValue', minValue: min, maxValue: max, unitCode: 'DAY' });

/** `shippingDetails` per comprare questo prodotto da solo, con la consegna in fascia oraria. */
export function spedizionePerGoogle(prezzoCents: number) {
  const merceCents = Math.max(0, Math.round(prezzoCents));
  const tariffaCents = tariffaConsegnaCents({ pickupInStore: false, merceCents, consegnaVeloce: false });
  return {
    '@type': 'OfferShippingDetails',
    shippingRate: { '@type': 'MonetaryAmount', value: (tariffaCents / 100).toFixed(2), currency: 'EUR' },
    shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'IT' },
    // `QUANDO_ARRIVA_SENZA_NEGOZIO`: in giornata, nella fascia scelta. `NEGOZIO_CHIUSO_COSA_SUCCEDE`:
    // a negozio chiuso la cassa propone fasce di oggi o di domani. Quindi preparazione 0-1 giorni,
    // viaggio in giornata (fino a RAGGIO_CONSEGNA_KM dal negozio).
    deliveryTime: { '@type': 'ShippingDeliveryTime', handlingTime: giorni(0, 1), transitTime: giorni(0, 0) },
  };
}

/** `hasMerchantReturnPolicy`: 14 giorni riportandolo al negozio, o «non si rende» per gli esclusi. */
export function resoPerGoogle(nonRecedibile: boolean | null) {
  if (nonRecedibile === null) return undefined;
  if (nonRecedibile) {
    return {
      '@type': 'MerchantReturnPolicy',
      applicableCountry: 'IT',
      returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted',
    };
  }
  return {
    '@type': 'MerchantReturnPolicy',
    applicableCountry: 'IT',
    returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
    merchantReturnDays: GIORNI_DEL_RESO,
    returnPolicyCountry: 'IT',
    // Pagina Resi: «Riportagli il prodotto» e «ci accordiamo con te su come riaverlo», con la prova
    // di spedizione (returns, terms): al negozio o per posta (parere legale-privacy, 11/12).
    returnMethod: ['https://schema.org/ReturnInStore', 'https://schema.org/ReturnByMail'],
    // Spese divise per motivo, mai un solo `returnFees`: «Cambio idea: le spese di restituzione sono
    // a tuo carico»; difettoso o errore del venditore: il reso non costa niente.
    customerRemorseReturnFees: 'https://schema.org/ReturnFeesCustomerResponsibility',
    itemDefectReturnFees: 'https://schema.org/FreeReturn',
    refundType: 'https://schema.org/FullRefund',
  };
}

/** I due campi da aggiungere all'`Offer` della scheda. */
export function spedizioneEResiPerGoogle(a: IngressiSpedizioneEResi) {
  return {
    shippingDetails: a.servizio ? undefined : spedizionePerGoogle(a.prezzoCents),
    // Un servizio (es. un abbonamento) non si riporta al negozio né per posta: niente politica di reso.
    hasMerchantReturnPolicy: a.servizio ? undefined : resoPerGoogle(a.nonRecedibile),
  };
}
