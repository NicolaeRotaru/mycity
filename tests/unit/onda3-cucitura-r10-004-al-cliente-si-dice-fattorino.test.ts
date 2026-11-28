import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * 28/11/2026 (onda3, cucitura B) — R10-004: ANCHE LE ALTRE PAGINE DEL CLIENTE DICONO «FATTORINO».
 *
 * R10 ha portato a «fattorino» la campanella del ritiro e le promesse pubbliche; restavano le pagine
 * del cliente fuori dai suoi file: il metodo di pagamento e il riepilogo della cassa («Paghi al
 * rider…»), il campo del telefono nell'indirizzo, la recensione dell'ordine, le note degli indirizzi
 * salvati, «Come funziona» in home e il tracciamento nella pagina Spedizioni. Qui: in quei file non
 * c'è più «rider» detto al cliente (le parole del codice, come `rider_id`, restano), e c'è la frase
 * nuova. La cassa (app/checkout/page.tsx, «Note per il rider») è di un'altra sessione in questo giro;
 * Termini, privacy e §6 del cliente assente li decide Nicola (termine contrattuale).
 */

const FILE: Array<[string, string[]]> = [
  ['components/checkout/PaymentMethodSelector.tsx', ['Paghi al fattorino quando ricevi il pacco.']],
  ['components/checkout/OrderSummary.tsx', ['Paghi in contanti al fattorino quando arriva.']],
  ['components/checkout/ShippingAddressForm.tsx', ['Il fattorino ti chiamerà se serve per la consegna']],
  ['app/orders/[id]/review/page.tsx', ["Com'è stato il fattorino? Puntualità, gentilezza.", "'Il tuo fattorino'"]],
  ['app/profile/addresses/page.tsx', ['label="Note per il fattorino"']],
  ['components/home/HowItWorks.tsx', ['Paghi al fattorino quando arriva: zero rischi.']],
  ['app/shipping/page.tsx', ['In consegna (con nome del fattorino)']],
];

/** Il sorgente senza commenti: quello che resta sono codice e testi. */
const senzaCommenti = (s: string) =>
  s
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');

/** «rider» come parola italiana detta a qualcuno: dopo un articolo, una preposizione o un possessivo. */
const RIDER_DETTO = /\b(?:il|al|del|dal|col|nel|sul|tuo|un|Il|Al|Del|Dal|Col|Un|Tuo)\s+rider\b/;

describe('onda3 cucitura R10-004 · al cliente si dice «fattorino» anche fuori dai file di R10', () => {
  for (const [file, frasi] of FILE) {
    it(file, () => {
      const s = senzaCommenti(readFileSync(file, 'utf8'));
      const riga = s.split('\n').find((r) => RIDER_DETTO.test(r));
      expect(riga, `«rider» detto al cliente: ${riga?.trim()}`).toBeUndefined();
      for (const f of frasi) expect(s).toContain(f);
    });
  }
});
