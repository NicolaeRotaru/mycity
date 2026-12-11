import { describe, it, expect, vi } from 'vitest';

/**
 * Il nome del locale si toglie dal testo prima del controllo dei nomi di persona, ma solo come parola intera.
 * Prima si toglieva anche dentro le altre parole: col locale «Bar», «Barbara Rossi» diventava «il locale bara Rossi»
 * e il nome di persona non si vedeva più; col locale «Tab», «tabacchi» diventava «il locale acchi».
 *
 * Il collaudo della volta scorsa aveva trovato che la correzione rompeva frasi lecite accanto: col locale «Gino» o
 * «Aurora», «Gino Srl è in centro dal 1998.», «Benvenuti da Gino Piacenza, in centro.», «Aurora Café è in centro,
 * vicino alla piazza.» facevano cadere tutto. Qui restano lecite: le prove le tengono ferme.
 */

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

const { pianoDallaRisposta } = await import('@/lib/agenzia/piano-completo-ad');
const { pianoDelPrimoMese } = await import('@/lib/agenzia/piano-del-primo-mese');

/** [locale, frase, la frase passa?] */
const CASI: Array<[string, string, boolean]> = [
  // il nome di persona dentro cui si nascondeva il nome del locale: deve cadere
  ['Bar', 'Barbara Rossi accoglie chi arriva la mattina presto.', false],
  ['Rosa', 'Rosanna Verdi lavora in sala da molti anni.', false],
  ['Ale', 'Alessandro Rossi serve i clienti al banco ogni giorno.', false],
  // il nome del locale come parola intera, maiuscolo o minuscolo, dentro una frase buona: passa
  ['Bar', 'Il Bar è aperto ogni mattina nel centro della città.', true],
  ['Bar', 'colazione al bar e Barolo la sera, nel centro della città.', true],
  ['Rosa', 'Un locale accogliente, con la rosa sul tavolo e la musica piano.', true],
  // le frasi lecite che la correzione della volta scorsa faceva cadere
  ['Gino', 'Gino Srl è in centro dal 1998.', true],
  ['Gino', 'Benvenuti da Gino Piacenza, in centro.', true],
  ['Aurora', 'Aurora Café è in centro, vicino alla piazza.', true],
  // un nome di locale di più parole che sembra un nome di persona: è il nome dell'attività
  ['Pizzeria Mario Rossi', 'Stasera alla Pizzeria Mario Rossi si accende il forno a legna.', true],
  // un nome di persona che non c'entra col locale cade sempre
  ['Caffè di Prova', 'Ti accoglie Mario Rossi con un sorriso ogni mattina.', false],
  ['Gino', 'Ti accoglie Mario Rossi con un sorriso ogni mattina.', false],
];

function piano(locale: string, didascalia: string) {
  const partenza = pianoDelPrimoMese({ nome: locale, tipo: 'bar', fascia: 'base', visitaIl: '2026-12-03T09:00:00Z', citta: 'Piacenza' });
  const risposta = {
    intestazione: { canali_e_tono: 'Instagram e Facebook, tono cordiale.', hashtag: '#Piacenza', prima_di_pubblicare: 'Confermare gli orari col titolare' },
    contenuti: partenza.contenuti.map((c, i) => ({ data: c.data, ora: c.ora, tipo: c.tipo, tema: `Tema ${i}`, didascalia: i === 0 ? didascalia : `Buongiorno dal locale ${i} #Piacenza`, cosa_riprendere: 'Il bancone e la vetrina', in_citta: null, fonte_evento: null })),
    note: [],
  };
  return pianoDallaRisposta(risposta, partenza, 'base');
}

describe('piano dell AD: il nome del locale si toglie solo come parola intera', () => {
  it.each(CASI)('locale «%s», didascalia «%s»: passa = %s', (locale, frase, passa) => {
    const esito = piano(locale, frase);
    expect(esito.ok, esito.ok ? '' : esito.motivo).toBe(passa);
  });

  it('col locale «Tab» le tabaccherie nella didascalia cadono, col locale «Caffè di Prova» pure', () => {
    expect(piano('Tab', 'In vetrina i tabacchi di una volta.').ok).toBe(false);
    expect(piano('Bar Tab', 'TABACCHI in vetrina.').ok).toBe(false);
    expect(piano('Caffè di Prova', 'In vetrina i tabacchi di una volta.').ok).toBe(false);
  });

  it('il nome del locale che è anche una parola buona non fa cadere la didascalia', () => {
    expect(piano('Tabula', 'Una tabula rasa di colori nuovi in vetrina oggi.').ok).toBe(true);
  });
});
