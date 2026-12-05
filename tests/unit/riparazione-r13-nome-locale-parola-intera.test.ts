import { describe, it, expect } from 'vitest';
import { analisiDallaRisposta, partiDaScrivere } from '@/lib/agenzia/analisi-dell-ordine-ad';

/**
 * 5/12/2026 — IL NOME DEL LOCALE NON NASCONDE PIÙ UN NOME DI PERSONA.
 *
 * Prima del controllo dei nomi di persona, dalle frasi dell'AD si toglie il nome del locale (così «Da Giulia
 * Bianchi» non scambia il locale per una persona). Ma si toglieva anche dentro altre parole e anche quando era
 * attaccato a un cognome: col locale «Mario» passava «Mario Bianchi gestisce il locale da solo.», col locale
 * «Da Mario» passava «Da Mario Bianchi gestisce il locale», col locale «Leo» passava «Leonardo Rossi …».
 */

const risposta = (frase: string, forze: string[] = []) => ({
  sintesi: [frase],
  parti: partiDaScrivere('base').map((parte) => ({ parte, frasi: ['Lo leggiamo insieme alla prima visita.'], fonti: [] as string[] })),
  prime_mosse: [
    { cosa: 'Sistemare la vetrina su MyCity', perche: 'è la prima cosa che vede chi cerca un bar in zona' },
    { cosa: 'Pubblicare le prime foto del locale', perche: 'oggi online non ci sono foto recenti' },
    { cosa: 'Preparare il primo mese di post', perche: 'serve una presenza costante sui social' },
  ],
  da_confermare: ['I giorni di chiusura del locale'],
  swot: { forze, debolezze: [], opportunita: [], minacce: [] },
});

const passa = (locale: string, frase: string) => analisiDallaRisposta(risposta(frase), 'base', locale).ok;

describe('un nome di persona attaccato al nome del locale si ferma', () => {
  it.each([
    ['Mario', 'Mario Bianchi gestisce il locale da solo.'],
    ['Da Mario', 'Da Mario Bianchi gestisce il locale'],
    ['Da Mario', 'Da Mario Bianchi gestisce il locale da solo.'],
    ['Mario', 'Il titolare Mario Bianchi apre alle sette.'],
    ['Rossi', 'Mario Rossi gestisce il negozio da vent’anni.'],
    ['Leo', 'Leonardo Rossi gestisce il locale da solo.'],
    ['Anna', 'In cucina c’è Marianna Rossi da dieci anni.'],
  ])('locale «%s»: «%s» non passa', (locale, frase) => {
    expect(passa(locale, frase)).toBe(false);
  });

  it('anche nei pezzi dello standard: la frase col nome di persona si toglie', () => {
    const esito = analisiDallaRisposta(
      risposta('Il locale è in centro, in una zona di passaggio.', ['Mario Bianchi conosce i clienti per nome.', 'Il locale è su una via di passaggio.']),
      'base',
      'Mario',
    );
    expect(esito.ok).toBe(true);
    if (esito.ok) expect(esito.analisi.swot?.forze).toEqual(['Il locale è su una via di passaggio.']);
  });
});

describe('le frasi lecite che nominano il locale passano ancora', () => {
  it.each([
    ['Da Mario', 'Da Mario è aperto anche la domenica.'],
    ['Mario', 'Mario è aperto dalle sette di mattina.'],
    ['Leo', 'Leo è un bar di quartiere, con pochi tavoli.'],
    ['Da Giulia Bianchi', 'Da Giulia Bianchi si mangia bene anche la domenica.'],
    ['Bar Mario', 'Il Bar Mario apre alle sette, anche la domenica.'],
  ])('locale «%s»: «%s» passa', (locale, frase) => {
    expect(passa(locale, frase)).toBe(true);
  });
});
