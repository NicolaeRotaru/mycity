import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

const { sitoDallaRisposta } = await import('@/lib/agenzia/sito-dell-ordine-ad');

function esito(locale: string, testo: string) {
  const sito = {
    sottotitolo: 'Bar e caffetteria in centro',
    pagine: [{ titolo: 'Home', percorso: '/', sezioni: [{ titolo: 'Chi siamo', testo, stato: 'da_confermare' as const }] }],
    da_confermare: [{ voce: 'Orari di apertura', perche: 'non li abbiamo: li scrive il titolare' }],
    fonti: [] as string[],
    note: ['Foto della vetrina alla visita'],
  };
  return sitoDallaRisposta(sito, 'base', locale);
}

describe('R06: nella bozza del sito il nome del locale si toglie solo a parola intera', () => {
  it.each([
    ['Mario', 'Mario Bianchi gestisce il locale da solo, in centro.'],
    ['Bar', 'Barbara Rossi gestisce il locale da sola, in centro.'],
    ['Rossi', 'Il locale è di Mario Rossi, in centro.'],
    // collaudo dell'11/12/2026: il nome del locale due volte, una come attività e una come persona
    ['Gino', 'Gino Pizzeria è in centro, poi Gino Bianchi segue la sala.'],
    ['Gino', 'Gino Bianchi segue la sala, poi Gino Pizzeria chiude.'],
  ])('locale «%s»: scarta «%s»', (locale, testo) => {
    expect(esito(locale, testo)).toMatchObject({ ok: false });
  });

  // La frase del collaudo ha anche un orario («alle sette»): deve cadere per il nome di persona, prima dell'orario.
  it.each([
    'Gino Pizzeria apre alle sette, poi Gino Bianchi chiude.',
    'Gino Bianchi apre alle sette, poi Gino Pizzeria chiude.',
  ])('locale «Gino»: scarta «%s» per il nome di persona', (testo) => {
    expect(esito('Gino', testo)).toMatchObject({ ok: false, motivo: expect.stringMatching(/nome di persona/) });
  });

  it.each([
    ['Gino', 'Gino Pizzeria apre in centro, vicino alla piazza.'],
    ['Da Mario', 'Da Mario Pizzeria è in centro, vicino alla piazza.'],
    ['Mario', 'Mario è in centro, vicino alla piazza.'],
    ['Gino', 'Gino Pizzeria è in centro, poi Gino è in sala.'],
  ])('locale «%s»: lascia passare «%s»', (locale, testo) => {
    expect(esito(locale, testo)).toMatchObject({ ok: true });
  });
});
