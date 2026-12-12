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
    .filter((frase) => !/\bse (vuoi|preferisci|desideri|cambi idea)\b[^.]*(mett\w*\s+online|online)/i.test(frase));
}

describe('R09-005 · nessun testo promette la vetrina online senza condizione', () => {
  const testi: Record<string, string> = {
    'riquadro (nascosta, sotto)': TESTI_RIQUADRO.nascostaSotto,
    'riquadro (nascosta, titolo)': TESTI_RIQUADRO.nascosta,
    'pillola/Profilo (nascosto)': TESTI_NEGOZIO.nascosto,
    'pillola/Profilo (dettaglio)': TESTI_NEGOZIO.nascostoDettaglio,
    'statoDelNegozio(nascosto).dettaglio': statoDelNegozio(true, false).dettaglio ?? '',
    'riquadro (solo servizi, titolo)': TESTI_RIQUADRO.fuori,
    'riquadro (solo servizi, sotto)': TESTI_RIQUADRO.fuoriSotto,
    'pillola (solo servizi)': TESTI_NEGOZIO.soloServizi,
    'pillola (solo servizi, dettaglio)': TESTI_NEGOZIO.soloServiziDettaglio,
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

describe('R09-005 · titoli veri, senza «ancora», e chi ha scelto solo i servizi', () => {
  it('nessun titolo del riquadro o della pillola dice «ancora»', () => {
    const titoli = [
      TESTI_RIQUADRO.nascosta, TESTI_RIQUADRO.fuori, TESTI_RIQUADRO.visibile,
      TESTI_NEGOZIO.nascosto, TESTI_NEGOZIO.soloServizi, TESTI_NEGOZIO.visibile, TESTI_NEGOZIO.approvato, TESTI_NEGOZIO.inVerifica,
      statoDelNegozio(true, false).etichetta, statoDelNegozio(true, false, false).etichetta,
    ];
    for (const t of titoli) expect(t, t).not.toMatch(/\bancora\b/i);
    expect(TESTI_NEGOZIO.nascostoDettaglio).not.toMatch(/\bancora\b/i);
  });

  it('suMyCity === false: stato proprio per il riquadro, con testi veri', () => {
    expect(statoRiquadro(null, false, false)).toEqual({ tipo: 'scegli', vetrina: 'fuori' });
    expect(statoRiquadro(null, null, false)).toEqual({ tipo: 'scegli', vetrina: 'fuori' });
    expect(TESTI_RIQUADRO.fuori).toMatch(/solo i servizi/);
    expect(TESTI_RIQUADRO.fuoriSotto).toMatch(/se cambi idea, scrivici dall’Aiuto/i);
    // un abbonamento in corso resta quello che è
    expect(statoRiquadro({ stato: 'active', fascia: 'business' } as never, true, false).tipo).toBe('attivo');
  });

  it('suMyCity === false: stato proprio per la pillola; senza argomento il comportamento è quello di prima', () => {
    const s = statoDelNegozio(true, false, false);
    expect(s.tipo).toBe('solo_servizi');
    expect(s.etichetta).toBe(TESTI_NEGOZIO.soloServizi);
    expect(s.dettaglio).toMatch(/solo i servizi/);
    expect(statoDelNegozio(false, null, false).tipo).toBe('in_verifica');
    expect(statoDelNegozio(true, false).tipo).toBe('nascosto');
    expect(statoDelNegozio(true, false, null).tipo).toBe('nascosto');
    expect(statoDelNegozio(true, true, true).tipo).toBe('visibile');
    expect(statoRiquadro(null, false)).toEqual({ tipo: 'scegli', vetrina: 'nascosta' });
    expect(statoRiquadro(null, false, true)).toEqual({ tipo: 'scegli', vetrina: 'nascosta' });
  });
});
