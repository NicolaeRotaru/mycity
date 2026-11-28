import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * 28/11/2026 (R13-003, onda 3) — IL WEBHOOK DEGLI ORDINI HA DI NUOVO SPAZIO PER ESSERE CURATO.
 *
 * lib/stripe/webhook/ordini.ts era a 593 righe sul tetto delle 600 di
 * tests/unit/webhook-diviso-per-mestiere.test.ts: ogni riparazione (R28-013, la carta di R28-024)
 * doveva prima spezzare il file. I tre casi in cui il pagamento arriva e l'ordine NON nasce
 * (riserva scaduta, incasso diverso dal preventivo, carta già tornata) hanno il loro file,
 * lib/stripe/webhook/pagamento-senza-ordine.ts; ordini.ts chiede solo «finisce qui?».
 */
const ORDINI = readFileSync('lib/stripe/webhook/ordini.ts', 'utf8');
const SENZA_ORDINE = readFileSync('lib/stripe/webhook/pagamento-senza-ordine.ts', 'utf8');

describe('R13-003 — il webhook degli ordini non è più a un passo dal tetto', () => {
  it('IL CASO CHE ROMPEVA — ordini.ts lascia almeno cento righe di margine sotto le 600', () => {
    expect(ORDINI.split('\n').length).toBeLessThan(500);
  });

  it('i casi senza ordine vivono nel loro file, e ordini.ts li chiama', () => {
    for (const nome of ['pagatoSuCarrelloScaduto', 'incassoDiversoDalPreventivo', 'cartaGiaTornata']) {
      expect(SENZA_ORDINE).toMatch(new RegExp(`export async function ${nome}\\(`));
      expect(ORDINI).toMatch(new RegExp(`\\b${nome}\\(`));
    }
    // Le chiavi dei rimborsi restano quelle di prima: una riconsegna non fa un secondo rimborso.
    for (const chiave of ['refund_scaduto_', 'refund_quadratura_', 'refund_carta_tornata_']) {
      expect(SENZA_ORDINE).toContain(chiave);
      expect(ORDINI).not.toContain(chiave);
    }
  });
});
