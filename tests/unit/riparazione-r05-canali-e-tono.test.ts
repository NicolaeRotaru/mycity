/**
 * «Canali e tono» scritto dall'AD si confronta col listino (lib/agenzia/piano-completo-ad.ts, pianoDallaRisposta): una
 * frase che lega una frequenza alla scheda Google, o che promette più contenuti o video della fascia, si toglie prima
 * di arrivare alla pagina del titolare. Il resto del piano entra.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { pianoDallaRisposta } from '@/lib/agenzia/piano-completo-ad';
import { pianoDelPrimoMese } from '@/lib/agenzia/piano-del-primo-mese';
import type { Abbonamento } from '@/lib/agenzia/preventivo';

const conCanali = (canali: string, fascia: Abbonamento) => {
  const partenza = pianoDelPrimoMese({ nome: 'Caffè di Prova', tipo: 'bar', fascia, visitaIl: '2026-12-03T09:00:00Z', citta: 'Piacenza' });
  const risposta = {
    intestazione: { canali_e_tono: canali, hashtag: '#Piacenza #CaffèDiProva', prima_di_pubblicare: 'Confermare col titolare gli orari' },
    contenuti: partenza.contenuti.map((c, i) => ({ data: c.data, ora: c.ora, tipo: c.tipo, tema: `Tema ${i}`, didascalia: `Buongiorno dal Caffè di Prova ${i} #Piacenza`, cosa_riprendere: 'Foto del bancone', in_citta: null, fonte_evento: null })),
    note: [],
  };
  const esito = pianoDallaRisposta(risposta, partenza, fascia);
  if (!esito.ok) throw new Error(esito.motivo);
  return { canali: esito.piano.intestazione.canaliETono, partenza: partenza.intestazione.canaliETono };
};

describe('una promessa fuori listino in «canali e tono» non arriva al titolare', () => {
  it('nel Base, «un post a settimana sulla scheda Google» si toglie e il resto resta', () => {
    const { canali } = conCanali('Instagram e Facebook. Un post a settimana sulla scheda Google. Tono cordiale e semplice.', 'base');
    expect(canali).not.toMatch(/settimana|scheda Google/i);
    expect(canali).toContain('Instagram e Facebook.');
    expect(canali).toContain('Tono cordiale e semplice.');
  });

  it('nel Business, nessuna frequenza per Google Maps', () => {
    const { canali } = conCanali('Instagram e Facebook; Google Maps aggiornata ogni settimana; tono allegro.', 'business');
    expect(canali).not.toMatch(/Google Maps|settimana/);
    expect(canali).toContain('tono allegro.');
  });

  it('più contenuti o video della fascia si tolgono', () => {
    expect(conCanali('Instagram con 3 post a settimana. Tono cordiale.', 'base').canali).toBe('Tono cordiale.');
    expect(conCanali('Instagram con due reel al mese. Tono cordiale.', 'base').canali).toBe('Tono cordiale.');
    expect(conCanali('Instagram e Facebook, 20 post al mese. Tono cordiale.', 'business').canali).toBe('Tono cordiale.');
  });

  it('se non resta niente, vale «canali e tono» del piano di partenza', () => {
    const { canali, partenza } = conCanali('Instagram, Facebook e un post a settimana sulla scheda Google, tono cordiale', 'base');
    expect(canali).toBe(partenza);
  });
});

describe('quello che il listino dà resta', () => {
  it.each([
    ['base', 'Instagram e Facebook, 8 post al mese senza video. La scheda Google sistemata all’avvio. Tono cordiale.'],
    ['business', 'Instagram e Facebook: 12 post al mese, 3 a settimana, con 2 video brevi. Tono cordiale.'],
    ['business', 'Instagram e Facebook, 3 post a settimana. Tono cordiale.'],
    ['premium', 'Instagram, Facebook e le storie, 20 post al mese e 4 video. Scheda Google curata ogni mese. Tono cordiale.'],
  ] as const)('%s: «%s»', (fascia, canali) => {
    expect(conCanali(canali, fascia).canali).toBe(canali);
  });
});
