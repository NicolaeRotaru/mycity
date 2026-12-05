import { describe, it, expect, vi } from 'vitest';

/**
 * 5/12/2026 — «CANALI E TONO» SCRITTO DALL'AD SI CONFRONTA COL LISTINO.
 *
 * Il titolare legge l'intestazione del piano nella sua pagina. Se l'AD scriveva «un post a settimana sulla scheda
 * Google» in «canali e tono», il piano entrava e la frase arrivava anche a un cliente Base: la regola stava solo nel
 * compito dell'AD. Adesso la frase fuori listino si toglie (il resto resta). Listino: Base 8 contenuti e nessun
 * video, Business 12 e 2 video, Premium 20 e 4 video più le storie; la scheda Google non ha frequenze.
 */

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

const { pianoDallaRisposta } = await import('@/lib/agenzia/piano-completo-ad');
const { pianoDelPrimoMese } = await import('@/lib/agenzia/piano-del-primo-mese');
const { FASCE: LISTINO } = await import('@/lib/agenzia/preventivo');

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

describe('la frase fuori listino si toglie, il resto resta', () => {
  it.each<[Fascia, string]>([
    // la voce
    ['base', 'Un post a settimana sulla scheda Google.'],
    ['business', 'Un post a settimana sulla scheda Google.'],
    ['premium', 'Un post a settimana sulla scheda Google.'],
    // le varianti che il primo tentativo lasciava passare
    ['base', 'Un post la settimana sulla scheda Google.'],
    ['base', 'Un post tutti i giorni sulla scheda Google.'],
    ['base', 'Un post ogni sette giorni sulla scheda Google.'],
    ['base', 'Instagram tutti i giorni.'],
    ['base', '8 post e 5 video al mese.'],
    ['base', '2 reels a settimana.'],
    ['business', '2 reels a settimana.'],
    ['premium', '2 reels a settimana.'],
    ['base', 'Quaranta post su Instagram.'],
    ['premium', 'Quaranta post su Instagram.'],
    // altre forme della stessa promessa
    ['base', 'La scheda Google aggiornata ogni settimana.'],
    ['business', 'Una volta al mese anche sulla scheda Google.'],
    ['base', 'Le storie ogni settimana su Instagram.'],
    ['base', 'Una storia al giorno.'],
    ['business', 'Instagram e Facebook, 4 a settimana.'],
  ])('%s: «%s»', (fascia, fuori) => {
    expect(canali(fascia, `${BUONA} ${fuori}`)).toBe(BUONA);
  });

  it('se non resta nessuna frase vale «canali e tono» del piano di partenza', () => {
    const partenza = pianoDelPrimoMese({ nome: 'Caffè di Prova', tipo: 'bar', fascia: 'base', visitaIl: '2026-12-03T09:00:00Z', citta: 'Piacenza' });
    expect(canali('base', 'Un post a settimana sulla scheda Google')).toBe(partenza.intestazione.canaliETono);
  });
});

describe('le frasi lecite restano', () => {
  it.each<[Fascia, string]>([
    ['base', 'Instagram e la scheda Google, per chi cerca a Mestre; tono cordiale.'],
    ['base', 'Instagram e Facebook per Messina e dintorni, tono semplice.'],
    ['base', 'Instagram e Facebook, risposte per messaggio; tono cordiale.'],
    ['base', 'Instagram e Facebook, con gli eventi presi dal quotidiano locale.'],
    ['business', '3 post a settimana e la scheda Google, tono cordiale.'],
    ['base', 'Instagram, Facebook e la scheda Google; tono cordiale e semplice, da confermare col titolare alla visita'],
    ['base', 'Instagram e Facebook, 8 post al mese, niente video.'],
    ['business', 'Instagram e Facebook, 12 contenuti al mese di cui 2 video brevi.'],
    ['premium', 'La scheda Google curata ogni mese, con le storie su Instagram.'],
    ['business', '3 post a settimana per chi vi cerca su Google.'],
    ['base', 'Instagram e Facebook, tono familiare per chi passa tutti i giorni.'],
  ])('%s: «%s»', (fascia, lecita) => {
    expect(canali(fascia, lecita)).toBe(lecita);
  });

  it.each<Fascia>(['base', 'business', 'premium'])('%s: la riga del listino sui social, scritta così, resta', (fascia) => {
    const riga = LISTINO[fascia].servizi.social;
    expect(canali(fascia, riga)).toBe(riga);
  });
});
