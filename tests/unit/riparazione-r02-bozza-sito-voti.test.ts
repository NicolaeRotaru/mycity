// La bozza del sito dell'AD non porta voti né recensioni di Google: stesso controllo dei prezzi, rifiutata (422/400).
import { describe, expect, test } from 'vitest';
import { BozzaSitoInArrivo, leggiBozzaSalvata } from '@/lib/agenzia/bozza-sito-ad';

const bozza = (chiSiamo: string, extra: Record<string, unknown> = {}) => ({
  tipo: 'bozza-sito',
  id_attivita: '0de1905e-7000-4000-8000-000000000001',
  scritta_il: '2026-12-11T10:00:00+01:00',
  sezioni: {
    chi_siamo: { testo: chiSiamo, stato: 'da_confermare' },
    cosa_offriamo: { testo: 'Pane, focacce e dolci di forno, fatti ogni mattina.', stato: 'da_confermare' },
    dove_siamo: { testo: 'In centro, aperti dalle 8.30 alle 19.30 dal lunedì al sabato.', stato: 'da_confermare' },
    contatti: { testo: 'Passate in negozio o scriveteci dalla vetrina su MyCity.', stato: 'da_confermare' },
  },
  ...extra,
});

describe('bozza del sito: niente voti di Google', () => {
  test('una bozza pulita passa (anche con gli orari)', () => {
    expect(BozzaSitoInArrivo.safeParse(bozza('Un forno di quartiere che sforna pane ogni mattina da tanti anni.')).success).toBe(true);
  });
  test.each([
    'Siamo il forno più amato: 4,6 su Google e tanti clienti affezionati ogni mattina.',
    'Un forno di quartiere con 4,5 stelle e pane caldo ogni mattina, tutti i giorni.',
    'Un forno di quartiere, voto 4,6 su 5 e pane caldo ogni mattina per tutti.',
    'Un forno di quartiere con 120 recensioni e pane caldo ogni mattina per tutti.',
  ])('rifiuta il voto nel testo di una sezione: %s', (t) => {
    expect(BozzaSitoInArrivo.safeParse(bozza(t)).success).toBe(false);
    expect(leggiBozzaSalvata(bozza(t))).toBeNull();
  });
  test('rifiuta il voto anche nel sottotitolo', () => {
    expect(BozzaSitoInArrivo.safeParse(bozza('Un forno di quartiere che sforna pane ogni mattina da tanti anni.', { sottotitolo: 'Il migliore: 4,8 su 5' })).success).toBe(false);
  });
});
