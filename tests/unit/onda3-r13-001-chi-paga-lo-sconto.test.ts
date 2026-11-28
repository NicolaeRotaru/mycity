import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeOrderSplit } from '@/lib/stripe/client';
import { prezziDelCarrello } from '@/lib/ordini/prezzi';
import { CODICI_SCONTO_IN_CASSA } from '@/lib/funzioni-al-lancio';
import { PICKUP_DISCOUNT_PERCENT } from '@/lib/constants';

/**
 * 28/11/2026 (R13-001, onda 3) — CHI PAGA IL CODICE SCONTO DI MYCITY È UNA SCELTA DI NICOLA,
 * E FINCHÉ NON C'È NESSUNO SCONTO PUÒ ARRIVARE AL NETTO DEL NEGOZIO.
 *
 * Il netto del negozio (`computeOrderSplit`) si calcola sul totale GIÀ scontato: su 20 € di pane
 * con un codice di MyCity da 5 € il negozio incassa 13,50 € invece di 18 €, cioè paga il 90% di
 * uno sconto che non ha deciso lui. Ai negozi scriviamo «il 10% del venduto» (Guadagni, Aiuto,
 * Termini: «10% del subtotale dei prodotti»). Chi paga lo sconto è una scelta di soldi: se lo paga
 * MyCity, con la carta il netto più il compenso del fattorino supera l'addebito della stessa
 * charge (`source_transaction`, lib/stripe/payout.ts) e la quota dello sconto va versata dal saldo
 * della piattaforma; se lo paga il negozio, va scritto nei testi che firma.
 *
 * Oggi non tocca nessuno: i codici in cassa sono spenti (`CODICI_SCONTO_IN_CASSA`) e lo sconto del
 * ritiro vale zero (`PICKUP_DISCOUNT_PERCENT`). Questa prova tiene chiusa la porta: nessuno dei due
 * si riaccende finché il conto fa pagare lo sconto al negozio E i testi del negozio non lo dicono.
 * Con la scelta presa passa da sola: «lo paga MyCity» (netto uguale con e senza codice) oppure «lo
 * paga il negozio» (una frase sullo sconto nei testi del negozio).
 */

const RADICE = join(__dirname, '..', '..');
const TESTI_DEL_NEGOZIO = ['app/seller/earnings/commissione.ts', 'app/seller/help/domande.ts', 'app/terms/page.tsx'];

/** Il netto del negozio per 20 € di pane, con uno sconto del codice e, se si vuole, il ritiro. */
function nettoDelNegozio(scontoCodiceCents: number, ritiro = false): number {
  const prezzo = prezziDelCarrello({
    gruppi: [{ sellerId: 'pane-quotidiano', subtotalCents: 2000 }],
    coordinateNegozio: () => ({ lat: null, lng: null }),
    consegnaLat: null,
    consegnaLng: null,
    pickupInStore: ritiro,
    couponSpedizioneGratis: false,
    couponScontoCents: scontoCodiceCents,
    consegnaVeloce: false,
  });
  const g = prezzo.gruppi[0];
  return computeOrderSplit({ totalCents: g.totalCents, deliveryFeeCents: g.deliveryFeeCents, shippingCents: g.shippingCents })
    .sellerPayoutCents;
}

/** I testi che il negozio legge prima di firmare dicono chi paga i codici sconto? */
function iTestiDelNegozioDiconoChiPagaLoSconto(): boolean {
  return TESTI_DEL_NEGOZIO.some((f) => /codic[ei] scont[oi][^.]{0,160}(a carico|lo paga|li paga|pagat[oi] da)/i.test(readFileSync(join(RADICE, f), 'utf8')));
}

/** La porta: cosa c'è di sbagliato, con questi interruttori, o `null`. */
function cosaNonVa(interruttori: { codiciInCassa: boolean; scontoRitiroPercento: number }): string | null {
  const ilNegozioPagaIlCodice = nettoDelNegozio(500) < nettoDelNegozio(0);
  if (!ilNegozioPagaIlCodice || iTestiDelNegozioDiconoChiPagaLoSconto()) return null;
  if (interruttori.codiciInCassa) {
    return 'i codici sconto sono accesi, ma il conto li fa pagare al negozio e i suoi testi dicono «10% del venduto»';
  }
  if (interruttori.scontoRitiroPercento > 0) {
    return 'lo sconto del ritiro è acceso, ma il conto lo fa pagare al negozio e i suoi testi dicono «10% del venduto»';
  }
  return null;
}

describe('R13-001 — il codice sconto di MyCity non arriva al netto del negozio senza una scelta scritta', () => {
  it('IL CONTO DI OGGI — con 5 € di codice il negozio incasserebbe 13,50 € invece di 18 € (misurato, non deciso)', () => {
    // Quando la scelta entra nel conto («lo paga MyCity») il secondo numero diventa 1800: si aggiorna qui.
    expect(nettoDelNegozio(0)).toBe(1800);
    expect(nettoDelNegozio(500)).toBe(1350);
  });

  it('con gli interruttori VERI la porta è chiusa: niente codici in cassa, niente sconto del ritiro', () => {
    expect(cosaNonVa({ codiciInCassa: CODICI_SCONTO_IN_CASSA, scontoRitiroPercento: PICKUP_DISCOUNT_PERCENT })).toBeNull();
  });

  it('IL CASO CHE ROMPEREBBE — chi riaccende i codici o lo sconto del ritiro senza la scelta viene fermato', () => {
    expect(iTestiDelNegozioDiconoChiPagaLoSconto()).toBe(false);
    expect(cosaNonVa({ codiciInCassa: true, scontoRitiroPercento: 0 })).toMatch(/codici sconto sono accesi/);
    expect(cosaNonVa({ codiciInCassa: false, scontoRitiroPercento: 10 })).toMatch(/sconto del ritiro/);
  });
});
