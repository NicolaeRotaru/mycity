import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { FRASE_PREZZO_NEGOZI, IVA_SULLA_COMMISSIONE, spiegazioneCommissione } from '@/app/seller/earnings/commissione';

/**
 * 28/11/2026 (R13-022, onda 3) — AI NEGOZI NON SCRIVIAMO «IVA INCLUSA» FINCHÉ IL COMMERCIALISTA NON
 * CONFERMA IL REGIME.
 *
 * Il fatto pricing.commissione (versione dell'1/11) dice: la dicitura «IVA inclusa» resta sospesa
 * finché il commercialista non conferma il regime; col forfettario la commissione non ha IVA. La
 * costante IVA_SULLA_COMMISSIONE diceva ancora «IVA inclusa» (versione del 26/10) e finiva nella frase
 * del prezzo ai negozi (home, /sell, FAQ, aiuto, Come funziona), in Guadagni, nel §9 dei Termini.
 */
describe('R13-022 — la dicitura sull\'IVA della commissione è neutra finché è sospesa', () => {
  it('IL CASO CHE ROMPEVA — la costante non afferma «IVA inclusa» né «IVA esclusa»', () => {
    expect(IVA_SULLA_COMMISSIONE).not.toMatch(/IVA (inclusa|esclusa|compresa)/i);
    expect(IVA_SULLA_COMMISSIONE).toMatch(/IVA/);
  });

  it('IL CASO CHE ROMPEVA — la frase del prezzo e la pagina Guadagni non dicono «IVA inclusa»', () => {
    expect(FRASE_PREZZO_NEGOZI).not.toMatch(/IVA inclusa/i);
    expect(FRASE_PREZZO_NEGOZI).toContain(IVA_SULLA_COMMISSIONE);
    const guadagni = spiegazioneCommissione(false, false).map((p) => `${p.prima}${p.forte}${p.dopo}`).join(' ');
    expect(guadagni).not.toMatch(/IVA inclusa/i);
  });

  it('i Termini la leggono dalla stessa costante, e nessun testo per i negozi la scrive a mano', () => {
    const termini = readFileSync('app/terms/page.tsx', 'utf8');
    expect(termini).toContain('{IVA_SULLA_COMMISSIONE}');
    for (const f of ['app/terms/page.tsx', 'components/SellerApplicationForm.tsx', 'app/seller/earnings/commissione.ts']) {
      const senzaCommenti = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
      expect(senzaCommenti, f).not.toMatch(/IVA inclusa/i);
    }
  });
});
