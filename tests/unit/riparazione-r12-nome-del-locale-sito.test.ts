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

const { sitoDallaRisposta } = await import('@/lib/agenzia/sito-dell-ordine-ad');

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

const sito = (frase: string) => ({
  sottotitolo: 'Bar e caffetteria in centro',
  pagine: [{ titolo: 'Home', percorso: '/', sezioni: [{ titolo: 'Chi siamo', testo: frase, stato: 'da_confermare' as const }] }],
  da_confermare: [{ voce: 'Orari di apertura', perche: 'non li abbiamo: li scrive il titolare' }],
  fonti: [] as string[],
  note: ['Foto della vetrina alla visita'],
});

describe('bozza del sito: il nome del locale si toglie solo come parola intera', () => {
  it.each(CASI)('locale «%s», frase «%s»: passa = %s', (locale, frase, passa) => {
    const testo = frase.length >= 10 ? frase : `${frase} nel centro della città`;
    expect(sitoDallaRisposta(sito(testo), 'base', locale).ok).toBe(passa);
  });
});

