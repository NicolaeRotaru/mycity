import { describe, it, expect, vi } from 'vitest';

/**
 * Il piano dell'AD non toglie più in silenzio le frasi lecite di «canali e tono» che parlano di rispondere: chi risponde
 * ai commenti ogni giorno non promette un post al giorno («Rispondiamo ai commenti su Instagram ogni giorno»,
 * «Rispondiamo ai commenti dei post ogni giorno»). Restano tolte le promesse travestite da risposta («Ogni giorno
 * commenti, foto e post su Instagram», «Ogni giorno rispondiamo ai messaggi e mostriamo un piatto nuovo su Instagram»).
 */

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

describe('rispondere non è pubblicare: le frasi lecite restano', () => {
  it.each<[Fascia, string]>([
    ['base', 'Rispondiamo ai commenti su Instagram ogni giorno.'],
    ['business', 'Rispondiamo ai commenti su Instagram ogni giorno.'],
    ['premium', 'Rispondiamo ai commenti su Instagram ogni giorno.'],
    ['base', 'Rispondiamo ai commenti dei post ogni giorno.'],
    ['business', 'Rispondiamo ai commenti dei post ogni giorno.'],
    ['premium', 'Rispondiamo ai commenti dei post ogni giorno.'],
    ['business', 'Rispondiamo ai messaggi ogni giorno e pubblichiamo 3 post a settimana.'],
    ['base', 'Rispondiamo ai commenti ogni giorno e pubblichiamo 8 post al mese.'],
    ['base', 'Rispondiamo ai messaggi su Facebook tutti i giorni.'],
    ['base', 'Ogni giorno rispondiamo ai commenti su Instagram.'],
    ['business', 'Rispondiamo ai commenti, e pubblichiamo 3 post a settimana.'],
  ])('%s: «%s»', (fascia, lecita) => {
    expect(canali(fascia, `${BUONA} ${lecita}`)).toBe(`${BUONA} ${lecita}`);
  });
});

describe('le promesse travestite da risposta restano tolte', () => {
  it.each<[Fascia, string]>([
    ['base', 'Ogni giorno commenti, foto e post su Instagram.'],
    ['business', 'Tutti i giorni: messaggi, post e reel su Instagram.'],
    ['base', "Due volte al giorno rispondiamo ai commenti e lanciamo un'offerta su Instagram."],
    ['base', 'Ogni giorno rispondiamo ai messaggi e mostriamo un piatto nuovo su Instagram.'],
    ['base', 'Rispondiamo ai commenti e pubblichiamo un post al giorno.'],
    ['base', 'Rispondiamo ai messaggi su Instagram e pubblichiamo 3 video a settimana.'],
  ])('%s: «%s»', (fascia, fuori) => {
    const resto = canali(fascia, `${BUONA} ${fuori}`);
    expect(resto).not.toContain(fuori);
  });
});
