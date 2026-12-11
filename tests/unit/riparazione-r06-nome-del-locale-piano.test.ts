import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

const { pianoDallaRisposta } = await import('@/lib/agenzia/piano-completo-ad');
const { pianoDelPrimoMese } = await import('@/lib/agenzia/piano-del-primo-mese');

// Il piano passa dal controllo dei nomi di persona e da quello su gioco e tabacco, dopo aver tolto il nome del locale.
function esito(locale: string, nota: string, didascalia0 = 'Buongiorno dal locale #Piacenza') {
  const partenza = pianoDelPrimoMese({ nome: locale, tipo: 'bar', fascia: 'base', visitaIl: '2026-12-03T09:00:00Z', citta: 'Piacenza' });
  const risposta = {
    intestazione: { canali_e_tono: 'Instagram e Facebook, tono cordiale.', hashtag: '#Piacenza', prima_di_pubblicare: 'Confermare gli orari col titolare' },
    contenuti: partenza.contenuti.map((c, i) => ({ data: c.data, ora: c.ora, tipo: c.tipo, tema: `Tema ${i}`, didascalia: i === 0 ? didascalia0 : `Buongiorno dal locale ${i} #Piacenza`, cosa_riprendere: 'Il bancone e la vetrina', in_citta: null, fonte_evento: null })),
    note: [nota],
  };
  return pianoDallaRisposta(risposta, partenza, 'base');
}

describe('R06: nel piano dell’AD il nome del locale si toglie solo a parola intera', () => {
  it.each([
    ['Bar', 'Barbara Rossi segue i social del locale.'],
    ['Mario', 'Mario Bianchi segue i social del locale.'],
    ['Rossi', 'Mario Rossi segue i social del locale.'],
    // collaudo dell'11/12/2026: il nome del locale due volte, una come attività e una come persona
    ['Gino', 'Gino Pizzeria apre alle sette, poi Gino Bianchi chiude.'],
    ['Gino', 'Gino Bianchi apre alle sette, poi Gino Pizzeria chiude.'],
  ])('locale «%s»: scarta «%s»', (locale, nota) => {
    expect(esito(locale, nota)).toMatchObject({ ok: false });
  });

  it('il nome del locale dentro un’altra parola non nasconde il tabacco', () => {
    expect(esito('Tab', 'Foto del bancone.', 'In vetrina i tabacchi di una volta.')).toMatchObject({ ok: false });
  });

  it.each([
    ['Gino', 'Gino Pizzeria è in centro, vicino alla piazza.'],
    ['Da Mario', 'Da Mario Pizzeria è aperto anche la domenica.'],
    ['Mario', 'Mario è in centro, vicino alla piazza.'],
    ['Gino', 'Gino Pizzeria apre alle sette, poi Gino chiude.'],
  ])('locale «%s»: lascia passare «%s»', (locale, nota) => {
    expect(esito(locale, nota)).toMatchObject({ ok: true });
  });
});
