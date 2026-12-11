import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() } }));

const { analisiDallaRisposta, partiDaScrivere } = await import('@/lib/agenzia/analisi-dell-ordine-ad');

type Fascia = 'base' | 'business' | 'premium';
function esito(fascia: Fascia, locale: string, frase: string) {
  const risposta = {
    sintesi: [frase],
    parti: partiDaScrivere(fascia).map((parte) => ({ parte, frasi: ['Lo leggiamo insieme alla prima visita.'], fonti: [] as string[] })),
    prime_mosse: [
      { cosa: 'Sistemare la vetrina su MyCity', perche: 'è la prima cosa che vede chi cerca un bar in zona', quando: 'settimana 1' },
      { cosa: 'Pubblicare le prime foto del locale', perche: 'oggi online non ci sono foto recenti', quando: 'settimana 2' },
      { cosa: 'Preparare il primo mese di post', perche: 'serve una presenza costante sui social' },
    ],
    da_confermare: ['I giorni di chiusura del locale'],
  };
  return analisiDallaRisposta(risposta, fascia, locale);
}

describe('R06: il nome del locale si toglie solo a parola intera, e non nasconde un nome di persona', () => {
  it.each([
    ['Mario', 'Mario Bianchi gestisce il locale da solo.'],
    ['Bar', 'Barbara Rossi gestisce il locale da sola.'],
    ['Mario', 'Il titolare è Mario Bianchi.'],
    ['Rossi', 'Il titolare è Mario Rossi.'],
    ['Pizza', 'Pizzaiolo a parte, Giulia Bianchi segue la sala.'],
    // collaudo dell'11/12/2026: il nome del locale due volte, una come attività e una come persona
    ['Gino', 'Gino Pizzeria apre alle sette, poi Gino Bianchi chiude.'],
    ['Gino', 'Gino Bianchi apre alle sette, poi Gino Pizzeria chiude.'],
  ])('locale «%s»: scarta «%s»', (locale, frase) => {
    expect(esito('business', locale, frase)).toMatchObject({ ok: false });
  });

  it.each([
    ['Da Mario', 'Da Mario Pizzeria è aperto anche la domenica.'],
    ['Gino', 'Gino Pizzeria apre alle sette.'],
    ['Mario', 'Mario è in centro, vicino alla piazza.'],
    ['Bar 2.0', 'Bar 2.0 è un locale di passaggio, in centro.'],
    ['Pizzeria Mario Rossi', 'Pizzeria Mario Rossi è in centro, vicino alla piazza.'],
    ['Gino', 'Gino Pizzeria apre alle sette, poi Gino chiude.'],
  ])('locale «%s»: lascia passare «%s»', (locale, frase) => {
    expect(esito('business', locale, frase)).toMatchObject({ ok: true });
  });
});
