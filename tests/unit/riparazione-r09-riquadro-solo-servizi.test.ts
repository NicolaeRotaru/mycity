/**
 * R09-005 — Il riquadro della dashboard e la pillola/riga del Profilo dicevano «scrivici dall'Aiuto e mettiamo
 * online la tua vetrina» a chiunque avesse la vetrina nascosta, anche a chi ha scelto solo i servizi (e quindi
 * sta fuori dal marketplace di proposito). Ora è un'offerta, non una promessa: «se vuoi la vetrina…».
 */
import { describe, it, expect } from 'vitest';
import { TESTI_RIQUADRO, TESTI_NEGOZIO, statoDelNegozio, statoRiquadro } from '@/lib/agenzia/riquadro-abbonamento';

/** Ogni frase che dice di mettere online la vetrina deve avere, prima, una condizione («se vuoi…»). */
function promesseSenzaCondizione(testo: string): string[] {
  return testo
    .split(/(?<=[.!?:])\s+/)
    .filter((frase) => /mett\w*\s+online|va online|online la (tua )?vetrina/i.test(frase))
    .filter((frase) => !/\bse (vuoi|preferisci|desideri)\b[^.]*(mett\w*\s+online|online)/i.test(frase));
}

describe('R09-005 · nessun testo promette la vetrina online senza condizione', () => {
  const testi: Record<string, string> = {
    'riquadro (nascosta, sotto)': TESTI_RIQUADRO.nascostaSotto,
    'riquadro (nascosta, titolo)': TESTI_RIQUADRO.nascosta,
    'pillola/Profilo (nascosto)': TESTI_NEGOZIO.nascosto,
    'pillola/Profilo (dettaglio)': TESTI_NEGOZIO.nascostoDettaglio,
    'statoDelNegozio(nascosto).dettaglio': statoDelNegozio(true, false).dettaglio ?? '',
  };
  for (const [nome, testo] of Object.entries(testi)) {
    it(nome, () => {
      expect(promesseSenzaCondizione(testo), testo).toEqual([]);
    });
  }

  it('controprova: il vecchio testo sarebbe preso', () => {
    expect(promesseSenzaCondizione('Scrivici dall’Aiuto e mettiamo online la tua vetrina.')).toHaveLength(1);
    expect(promesseSenzaCondizione('Stare su MyCity è gratis: scrivici dall’Aiuto e la mettiamo online.')).toHaveLength(1);
  });

  it('le due offerte restano offerte vere: gratis, anche senza abbonamento, e l’abbonamento è in più', () => {
    for (const t of [TESTI_RIQUADRO.nascostaSotto, TESTI_NEGOZIO.nascostoDettaglio]) {
      expect(t).toContain('gratis');
      expect(t).toMatch(/se vuoi la vetrina sul marketplace/);
    }
    expect(TESTI_RIQUADRO.nascostaSotto).toContain('servizio in più');
    // chi ha la vetrina nascosta e nessun abbonamento vede lo stesso riquadro
    expect(statoRiquadro(null, false)).toEqual({ tipo: 'scegli', vetrina: 'nascosta' });
  });
});
