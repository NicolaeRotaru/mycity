import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

const { pianoDallaRisposta } = await import('@/lib/agenzia/piano-completo-ad');
const { pianoDelPrimoMese } = await import('@/lib/agenzia/piano-del-primo-mese');

type Fascia = 'base' | 'business' | 'premium';
const BUONA = 'Instagram e Facebook, tono cordiale.';

function canali(fascia: Fascia, canaliETono: string): string {
  const partenza = pianoDelPrimoMese({ nome: 'Caffè di Prova', tipo: 'bar', fascia, visitaIl: '2026-12-03T09:00:00Z', citta: 'Piacenza' });
  const risposta = {
    intestazione: { canali_e_tono: canaliETono, hashtag: '#Piacenza #CaffèDiProva', prima_di_pubblicare: 'Confermare gli orari col titolare' },
    contenuti: partenza.contenuti.map((c, i) => ({ data: c.data, ora: c.ora, tipo: c.tipo, tema: `Tema ${i}`, didascalia: `Buongiorno dal Caffè di Prova ${i} #Piacenza`, cosa_riprendere: 'Il bancone e la vetrina', in_citta: null, fonte_evento: null })),
    note: [],
  };
  const esito = pianoDallaRisposta(risposta, partenza, fascia);
  expect(esito.ok, esito.ok ? '' : esito.motivo).toBe(true);
  return esito.ok ? esito.piano.intestazione.canaliETono : '';
}

describe('R06: le promesse fuori listino in «canali e tono» si tolgono, tutte le varianti', () => {
  it.each<[Fascia, string]>([
    // le tre varianti che l'ultimo tentativo lasciava passare
    ['base', 'Sulla scheda Google, aggiornamenti settimanali.'],
    ['base', '3 post/settimana su Instagram.'],
    ['base', 'Post: 12 al mese.'],
    // le marginali
    ['base', 'Sulla scheda Google pubblichiamo ogni lunedì.'],
    ['base', 'Daily su Instagram.'],
    ['base', 'Instagram con reel.'],
    ['business', 'Sulla scheda Google, aggiornamenti settimanali.'],
    ['premium', 'Sulla scheda Google, aggiornamenti settimanali.'],
    ['business', 'Sulla scheda Google pubblichiamo ogni lunedì.'],
    ['business', 'Post: 20 al mese.'],
    ['business', '5 post/settimana su Instagram.'],
    ['premium', 'Post: 30 al mese.'],
    ['base', 'Post: 12 al mese su Instagram.'],
    ['base', 'Reel: 2 al mese.'],
    ['base', 'Video: 4 al mese.'],
    ['base', 'Sulla scheda Google, un aggiornamento ogni lunedì.'],
    ['base', 'Su Google, post quotidiani.'],
    ['business', 'Storie: 3 a settimana.'],
    // rispondere ai commenti non protegge una promessa di post nella stessa frase
    ['base', 'Rispondiamo ai commenti e pubblichiamo ogni giorno su Instagram.'],
    ['base', 'Pubblichiamo 3 post a settimana e rispondiamo ai commenti.'],
  ])('%s: «%s»', (fascia, fuori) => {
    expect(canali(fascia, `${BUONA} ${fuori}`)).toBe(BUONA);
  });
});

describe('R06: le frasi lecite su canali e tono restano, anche con una frequenza vicino al canale', () => {
  it.each<[Fascia, string]>([
    ['business', 'Post: 12 al mese, tono cordiale.'],
    ['base', 'Post: 8 al mese, tono cordiale.'],
    ['business', 'Sulla scheda Google rispondiamo alle domande dei clienti. Tono cordiale.'],
    ['premium', 'Sulla scheda Google, aggiornamenti ogni mese.'],
    ['business', '3 post/settimana su Instagram.'],
  ])('%s: «%s»', (fascia, lecita) => {
    expect(canali(fascia, lecita)).toBe(lecita);
  });
});
