// La bozza del sito dell'AD non porta voti né recensioni di Google: stesso controllo dei prezzi, rifiutata (422/400) quando ARRIVA.
// Una bozza già salvata si rilegge comunque (il filtro è sull'ingresso), e le frasi sulle distanze e sui giorni passano.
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
  });
  test('rifiuta il voto anche nel sottotitolo', () => {
    expect(BozzaSitoInArrivo.safeParse(bozza('Un forno di quartiere che sforna pane ogni mattina da tanti anni.', { sottotitolo: 'Il migliore: 4,8 su 5' })).success).toBe(false);
  });
  test.each([
    'Ci trovi su Google Maps a 1,5 km dal centro, con parcheggio proprio qui davanti.',
    'Un forno di quartiere aperto 5 giorni su 7, con pane caldo ogni mattina.',
    'Un forno di quartiere aperto 5 giorni su cinque, con pane caldo ogni mattina.',
  ])('non scarta una frase che nomina distanze o giorni: %s', (t) => {
    expect(BozzaSitoInArrivo.safeParse(bozza(t)).success).toBe(true);
  });
  test.each([
    'Un forno di quartiere, valutazione quattro e mezzo su cinque e pane caldo ogni mattina.',
    'Un forno di quartiere con 120 recensioni su Google e pane caldo ogni mattina, ogni giorno.',
  ])('tiene fermi i voti scritti a parole o con le recensioni: %s', (t) => {
    expect(BozzaSitoInArrivo.safeParse(bozza(t)).success).toBe(false);
  });
  test('una bozza già salvata con un voto si rilegge (il filtro è sull\'ingresso, non sulla lettura)', () => {
    const salvata = bozza('Siamo il forno più amato: 5 su 5 e 120 recensioni su Google, ogni mattina.', { sottotitolo: 'Il migliore: 5 su 5' });
    expect(BozzaSitoInArrivo.safeParse(salvata).success).toBe(false);
    const letta = leggiBozzaSalvata(salvata);
    expect(letta).not.toBeNull();
    expect(letta?.sezioni.chi_siamo.testo).toContain('5 su 5');
  });
  test.each([
    'Un forno di quartiere, ci danno 4/5 su Google e pane caldo ogni mattina.',
    'Un forno di quartiere che ha quattro stelle e pane caldo ogni mattina, tutti i giorni.',
    'Un forno di quartiere con cento recensioni e pane caldo ogni mattina, tutti i giorni.',
    'Un forno di quartiere valutato 4 su 5 stelle, con pane caldo ogni mattina.',
    'Un forno di quartiere con cinque stelle su TripAdvisor e pane caldo ogni mattina.',
    'Un forno di quartiere con oltre duecento recensioni e pane caldo ogni mattina.',
  ])('ferma i voti scritti in parole o in altre forme: %s', (t) => {
    expect(BozzaSitoInArrivo.safeParse(bozza(t)).success).toBe(false);
  });
  test.each([
    'Un forno di quartiere aperto 5 giorni su 7, con pane caldo ogni mattina.',
    'Un forno di quartiere aperto 5 giorni su cinque, con pane caldo ogni mattina.',
    'Ci trovi su Google Maps a 1,5 km dal centro, con parcheggio proprio qui davanti.',
    'Siamo a 300 metri dalla stazione, con pane caldo ogni mattina per tutti.',
  ])('lascia libere le frasi che non sono voti: %s', (t) => {
    expect(BozzaSitoInArrivo.safeParse(bozza(t)).success).toBe(true);
    expect(leggiBozzaSalvata(bozza(t))).not.toBeNull();
  });
});
