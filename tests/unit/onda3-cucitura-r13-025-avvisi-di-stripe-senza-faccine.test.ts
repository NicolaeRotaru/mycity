import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { FACCINA_IN_TESTA, stringheConFaccinaInTesta, titoliDelFile } from './aiuti/titoli-degli-avvisi';

/**
 * Onda 3 · CUC-R13-025 — Faccine nei titoli delle notifiche scritte dal codice del sito.
 *
 * Gli avvisi agli amministratori e le campanelle dei gestori degli avvisi Stripe cominciavano con
 * «⚠️», «ℹ️», «✓», «✕», «✅», «💶» («⚠️ Chargeback aperto», «✓ Chargeback vinto», «⚠️ Incasso diverso
 * dal preventivo», «✅ Abbonamento attivo»…), accanto ad altri senza. La regola è già scelta
 * (migrazione 215, R31-024): niente faccine nei titoli. Qui i file liberi; restano ordini.ts,
 * fascia-al-pagamento.ts e lib/stripe/payout.ts, che una sessione del giro 3 sta lavorando.
 */

const RADICE = process.cwd();
const FILE = [
  'lib/stripe/webhook/abbonamenti.ts',
  'lib/stripe/webhook/contestazione-parziale-vinta.ts',
  'lib/stripe/webhook/dispute.ts',
  'lib/stripe/webhook/pagamento-senza-ordine.ts',
  'lib/stripe/webhook/quadratura.ts',
  'lib/stripe/webhook/rimborsi-da-fuori.ts',
  'lib/stripe/webhook/rimborsi.ts',
];

describe('CUC-R13-025 · i titoli degli avvisi di Stripe senza faccine', () => {
  for (const f of FILE) {
    it(f, () => {
      expect(stringheConFaccinaInTesta(join(RADICE, f)).map(([t, r]) => `${r}: «${t}»`)).toEqual([]);
    });
  }

  it('i titoli ci sono ancora, solo senza faccina (la prova non guarda il vuoto)', () => {
    const dispute = titoliDelFile(join(RADICE, 'lib/stripe/webhook/dispute.ts')).map(([t]) => t);
    expect(dispute).toEqual(expect.arrayContaining(['Chargeback aperto', 'Chargeback vinto', 'Chargeback perso', 'La banca chiede informazioni su un pagamento']));
    const abbonamenti = titoliDelFile(join(RADICE, 'lib/stripe/webhook/abbonamenti.ts')).map(([t]) => t);
    expect(abbonamenti).toEqual(expect.arrayContaining(['Abbonamento attivo', 'Hai due abbonamenti']));
    const senzaOrdine = titoliDelFile(join(RADICE, 'lib/stripe/webhook/pagamento-senza-ordine.ts')).map(([t]) => t);
    expect(senzaOrdine).toEqual(expect.arrayContaining(['Incasso diverso dal preventivo', 'Pagamento rimborsato: il tuo ordine non è stato creato']));
    expect(FACCINA_IN_TESTA.test('⚠️ Chargeback aperto')).toBe(true);
  });
});
