/**
 * Il nome del locale si toglie solo come parole intere, e prima del controllo dei nomi di persona solo se ha almeno due
 * parole (lib/agenzia/analisi-dell-ordine-ad.ts, analisiDallaRisposta): un locale che si chiama «Mario» o «Bar» non
 * nasconde «Mario Bianchi» o «Barbara Rossi»; «Pizzeria Mario Rossi» resta il nome del locale.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() } }));

import { analisiDallaRisposta, partiDaScrivere } from '@/lib/agenzia/analisi-dell-ordine-ad';

const analisiCon = (frase: string) => ({
  sintesi: ['Il locale è in centro, in una zona di passaggio tutto il giorno.', frase],
  parti: partiDaScrivere('base').map((parte) => ({ parte, frasi: ['Lo leggiamo insieme alla prima visita.'], fonti: [] as string[] })),
  prime_mosse: [
    { cosa: 'Sistemare la vetrina su MyCity', perche: 'è la prima cosa che vede chi cerca un bar in zona' },
    { cosa: 'Pubblicare le prime foto del locale', perche: 'oggi online non ci sono foto recenti' },
    { cosa: 'Preparare il primo mese di post', perche: 'serve una presenza costante sui social' },
  ],
  da_confermare: ['I giorni di chiusura del locale'],
});

describe('il nome del locale non nasconde un nome di persona', () => {
  it('un locale che si chiama «Mario» non fa passare «Mario Bianchi»', () => {
    expect(analisiDallaRisposta(analisiCon('Mario Bianchi gestisce il locale da solo.'), 'base', 'Mario').ok).toBe(false);
  });

  it('un locale che si chiama «Bar» non si toglie dentro «Barbara Rossi»', () => {
    expect(analisiDallaRisposta(analisiCon('Barbara Rossi gestisce il locale da sola.'), 'base', 'Bar').ok).toBe(false);
  });

  it('un nome di due parole non si toglie dentro altre parole', () => {
    expect(analisiDallaRisposta(analisiCon('Mario Bianchi gestisce il locale da solo.'), 'base', 'Rio Bianchi').ok).toBe(false);
  });
});

describe('il nome del locale resta il nome del locale', () => {
  it('«Pizzeria Mario Rossi» non è una persona', () => {
    expect(analisiDallaRisposta(analisiCon('La Pizzeria Mario Rossi è aperta in centro da anni.'), 'base', 'Pizzeria Mario Rossi').ok).toBe(true);
  });

  it('«Mario Rossi» come nome del locale si toglie anche a inizio frase', () => {
    expect(analisiDallaRisposta(analisiCon('Mario Rossi è il bar più vecchio della via.'), 'base', 'Mario Rossi').ok).toBe(true);
  });

  it('un locale di una parola si nomina senza problemi', () => {
    expect(analisiDallaRisposta(analisiCon('Da Mario si fa colazione in piedi al banco.'), 'base', 'Mario').ok).toBe(true);
  });
});
