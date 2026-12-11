import { describe, it, expect, vi } from 'vitest';

/**
 * «Canali e tono» scritto dall'AD si confronta col listino (Base 8 contenuti e nessun video, Business 12 e 2 video,
 * Premium 20 e 4 video più le storie; la scheda Google non ha frequenze, nel Premium al massimo una volta al mese).
 *
 *  - Le promesse travestite («Ogni settimana, sulla scheda Google, offerte nuove», «Tutti i giorni, un post su
 *    Instagram», «Un post ogni mattina su Instagram», «Filmati brevi su TikTok ogni settimana») si tolgono.
 *  - Le frasi lecite accanto restano: «la colazione di tutti i giorni» o «aperti ogni giorno» non sono frequenze di
 *    pubblicazione. Il collaudo della volta scorsa le aveva rotte.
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

describe('le promesse travestite fuori listino si tolgono, il resto resta', () => {
  it.each<[Fascia, string]>([
    ['base', 'Ogni settimana, sulla scheda Google, offerte nuove.'],
    ['base', 'Aggiorniamo ogni settimana la scheda Google.'],
    ['base', 'Tutti i giorni, un post su Instagram.'],
    ['business', 'Ogni settimana, sulla scheda Google, offerte nuove.'],
    ['premium', 'Profilo Google aggiornato con foto e offerte ogni settimana.'],
    ['premium', 'Un post ogni mattina su Instagram.'],
    ['base', 'Un post ogni mattina su Instagram.'],
    ['base', '3 foto a settimana su Instagram.'],
    ['premium', 'Ventiquattro post al mese.'],
    ['base', 'Filmati brevi su TikTok ogni settimana.'],
    ['business', 'Filmati brevi su TikTok ogni settimana.'],
    // le forme che il listino già fermava: restano fermate
    ['base', 'Un post a settimana sulla scheda Google.'],
    ['base', 'Instagram tutti i giorni.'],
    ['base', '8 post e 5 video al mese.'],
    ['premium', 'Quaranta post su Instagram.'],
    // le promesse travestite da risposta
    ['base', 'Ogni giorno commenti, foto e post su Instagram.'],
    ['business', 'Tutti i giorni: messaggi, post e reel su Instagram.'],
    ['base', "Due volte al giorno rispondiamo ai commenti e lanciamo un'offerta su Instagram."],
    ['base', 'Ogni giorno rispondiamo ai messaggi e mostriamo un piatto nuovo su Instagram.'],
  ])('%s: «%s»', (fascia, fuori) => {
    expect(canali(fascia, `${BUONA} ${fuori}`)).toBe(BUONA);
  });
});

describe('le frasi lecite accanto restano', () => {
  it.each<[Fascia, string]>([
    ['base', 'Su Instagram raccontiamo la colazione di tutti i giorni.'],
    ['base', 'Su Instagram raccontiamo storie vere di Piacenza.'],
    ['business', 'Sulla scheda Google, orari giusti: aperti ogni giorno.'],
    ['base', 'Instagram e la scheda Google, per chi cerca a Mestre; tono cordiale.'],
    ['business', '3 post a settimana e la scheda Google, tono cordiale.'],
    ['base', 'Instagram e Facebook, 8 post al mese, niente video.'],
    ['premium', 'La scheda Google curata ogni mese, con le storie su Instagram.'],
    ['business', 'Rispondiamo ai commenti ogni giorno, con un tono cordiale.'],
    ['business', '3 post a settimana per chi vi cerca su Google.'],
    ['base', 'Instagram e Facebook, tono familiare per chi passa tutti i giorni.'],
  ])('%s: «%s»', (fascia, lecita) => {
    expect(canali(fascia, `${BUONA} ${lecita}`)).toBe(`${BUONA} ${lecita}`);
  });
});
