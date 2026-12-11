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
    // giro di correzione (collaudo dell'11/12/2026): le varianti nuove dello stesso tipo
    // la scheda Google staccata dalla frequenza
    ['base', 'Sulla scheda Google; aggiornamenti settimanali.'],
    ['base', 'Sulla scheda Google, offerte nuove ogni settimana.'],
    ['base', 'Sulla scheda Google, nuove immagini ogni settimana.'],
    ['base', 'Sulla scheda Google, aggiornamenti con le novità del locale ogni settimana.'],
    ['base', 'Sulla scheda Google pubblichiamo tutti i lunedì.'],
    ['base', 'Sulla scheda Google pubblichiamo il lunedì.'],
    ['business', 'Sulla scheda Google, offerte nuove ogni settimana.'],
    // le frequenze abbreviate
    ['base', '3 post x settimana su Instagram.'],
    ['base', '3 post a sett. su Instagram.'],
    ['base', '3 post/sett su Instagram.'],
    ['base', '3 post/week su Instagram.'],
    ['base', '12 posts al mese su Instagram.'],
    ['base', 'Un post al dì su Instagram.'],
    // il numero non subito prima del contenuto
    ['base', 'Post 12 al mese.'],
    ['base', 'Post (12 al mese).'],
    ['base', 'I post sono 12 al mese.'],
    ['base', 'Post al mese: 12.'],
    ['base', 'Post mensili: 12.'],
    ['base', 'Post su Instagram: 12 al mese.'],
    ['business', 'I post sono 20 al mese.'],
    // video o storie senza numero dove la fascia non li ha
    ['base', 'Instagram con i reel.'],
    ['base', 'Reel su Instagram.'],
    ['base', 'Post e reel su Instagram.'],
    ['base', 'Storie su Instagram.'],
    ['business', 'Storie su Instagram.'],
    // la frequenza lontana dal canale
    ['base', 'Ogni giorno rispondiamo ai commenti e pubblichiamo su Instagram.'],
    ['base', 'Ogni giorno postiamo e rispondiamo ai commenti su Instagram.'],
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
    // giro di correzione: restano anche queste
    ['business', '3 post x settimana su Instagram.'],
    ['business', 'I post sono 12 al mese.'],
    ['business', 'Reel su Instagram.'],
    ['premium', 'Storie su Instagram.'],
    ['business', 'Su Instagram 3 post a settimana, sulla scheda Google orari sempre giusti.'],
    ['base', 'Instagram e Facebook, tono cordiale; il locale è chiuso il lunedì.'],
    ['base', 'Chi vi cerca su Google ogni giorno trova orari giusti.'],
  ])('%s: «%s»', (fascia, lecita) => {
    expect(canali(fascia, lecita)).toBe(lecita);
  });
});
