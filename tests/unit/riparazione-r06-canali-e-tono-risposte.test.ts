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

describe('R06: «canali e tono» non toglie in silenzio le frasi lecite su risposte e messaggi', () => {
  it.each<[Fascia, string]>([
    ['premium', 'Rispondiamo ai commenti su Instagram ogni giorno. Tono caldo.'],
    ['business', 'Rispondiamo ai messaggi una volta al giorno.'],
    ['base', 'Rispondiamo ai commenti su Instagram ogni giorno.'],
    ['base', 'Rispondiamo ai messaggi su Facebook due volte al giorno.'],
    ['business', 'Rispondiamo ai commenti su Instagram ogni giorno, tono cordiale.'],
    ['base', 'Rispondiamo ai messaggi una volta al giorno, il tono è cordiale.'],
    ['base', 'Rispondiamo alle recensioni su Google entro due giorni.'],
    ['base', 'Pubblichiamo 8 post al mese e rispondiamo ai commenti su Instagram ogni giorno.'],
    ['base', 'Controlliamo i commenti su Instagram tutti i giorni.'],
    // giro di correzione: altre risposte lecite che devono restare
    ['base', 'Pubblichiamo su Instagram e rispondiamo ai commenti ogni giorno.'],
    ['base', 'Rispondiamo ai commenti e ai messaggi su Instagram ogni giorno.'],
    ['base', 'Rispondiamo ai commenti su Instagram e Facebook ogni giorno.'],
    ['base', 'Ogni giorno rispondiamo ai messaggi su Facebook.'],
  ])('%s: «%s»', (fascia, lecita) => {
    expect(canali(fascia, lecita)).toBe(lecita);
  });

  // Collaudo dell'11/12/2026: il primo tentativo guardava solo indietro e conosceva solo «post» e «pubblic…», così
  // queste promesse (tolte prima della riparazione) restavano. Una risposta nella frase non le deve salvare.
  it.each<string>([
    'Rispondiamo ai commenti e postiamo ogni giorno su Instagram.',
    'Rispondiamo ai commenti e condividiamo foto ogni giorno su Instagram.',
    'Rispondiamo ai messaggi e carichiamo foto nuove ogni giorno su Instagram.',
    'Post e commenti ogni giorno su Instagram.',
    'Rispondiamo ai commenti e postiamo 3 volte a settimana su Instagram.',
    'Rispondiamo ai commenti e due volte al giorno pubblichiamo su Instagram.',
    'Rispondiamo ai DM e postiamo ogni giorno su TikTok.',
    'Rispondiamo ai commenti e aggiorniamo Instagram ogni giorno.',
    'Rispondiamo ai commenti e facciamo dirette ogni giorno su Instagram.',
    'Rispondiamo ai commenti ogni giorno e pubblichiamo su Instagram.',
    'Rispondiamo ai messaggi e ogni giorno pubblichiamo su Instagram.',
    'Rispondiamo ai commenti su Instagram e postiamo ogni giorno.',
  ])('base: la promessa «%s» si toglie', (fuori) => {
    expect(canali('base', `${BUONA} ${fuori}`)).toBe(BUONA);
  });

  it('una promessa di post nella stessa frase si toglie, anche con una risposta davanti', () => {
    expect(canali('base', `${BUONA} Rispondiamo ai commenti e pubblichiamo ogni giorno su Instagram.`)).toBe(BUONA);
    expect(canali('base', `${BUONA} Pubblichiamo 3 post a settimana e rispondiamo ai commenti.`)).toBe(BUONA);
  });
});
