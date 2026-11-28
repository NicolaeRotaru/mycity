import { afterEach, describe, expect, it, vi } from 'vitest';
import { motivoFasciaRifiutata } from '@/lib/quando-arriva';
import { negozioPuoServire, romeNow, ultimoRitiroDellaFascia, type StoreHours } from '@/lib/store-hours';
import { fasciaAlGiornoDellOrdine } from '@/lib/ordini/fascia-leggibile';

/**
 * R12-001 (onda 3) — IL PARAMETRO CHE NESSUNO PASSAVA.
 *
 * `negozioPuoServire`, `ultimoRitiroDellaFascia` e `motivoFasciaRifiutata` avevano un quarto parametro,
 * `propostaIl` (il momento in cui la cassa aveva proposto la fascia), per contare «Domani» da lì.
 * Nessuna rotta lo passava: la fascia arrivata dopo mezzanotte la riportano prima le rotte
 * (`fasciaDelGiornoDellaRichiesta`, e il webhook della carta con `fasciaAlGiornoDellOrdine`). Due
 * strade per la stessa domanda, una morta: chi leggeva credeva che il conto si facesse qui.
 *
 * Adesso «Domani» si conta da `now` e basta: un quarto argomento, anche passato a forza, non sposta
 * il giorno. La strada vera (il riporto) dà la risposta giusta.
 */
const SOLO_MARTEDI: StoreHours = { mon: [], tue: [['09:00', '13:00']], wed: [], thu: [], fri: [], sat: [], sun: [] };
const DOMANI = 'Domani · 9:00–11:00';
const LUNEDI_2359 = new Date('2026-11-23T22:59:00Z'); // a Roma
const MARTEDI_0001 = new Date('2026-11-23T23:01:00Z'); // a Roma

// Chiamate con un argomento in più di quelli dichiarati: il tipo non le ammette, a runtime arrivano.
type ConQuattro<R> = (a: unknown, b: unknown, c: unknown, d: unknown) => R;
const puoServireA4 = negozioPuoServire as unknown as ConQuattro<boolean>;
const ultimoRitiroA4 = ultimoRitiroDellaFascia as unknown as ConQuattro<unknown>;
const motivoA4 = motivoFasciaRifiutata as unknown as ConQuattro<string | null>;

afterEach(() => vi.useRealTimers());

describe('R12-001 — «Domani» ha un orologio solo', () => {
  it('motivoFasciaRifiutata dichiara tre parametri, non quattro', () => {
    expect(motivoFasciaRifiutata.length).toBe(3);
  });

  it('un quarto argomento non sposta più il giorno di «Domani» (negozioPuoServire)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(MARTEDI_0001);
    // Martedì alle 00:01 «Domani» è mercoledì, chiuso: con o senza un istante di proposta.
    expect(puoServireA4(SOLO_MARTEDI, DOMANI, romeNow(), romeNow(LUNEDI_2359))).toBe(false);
    expect(negozioPuoServire(SOLO_MARTEDI, DOMANI, romeNow())).toBe(false);
  });

  it('un quarto argomento non sposta più il giorno di «Domani» (ultimoRitiroDellaFascia)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(MARTEDI_0001);
    expect(ultimoRitiroA4(SOLO_MARTEDI, DOMANI, romeNow(), romeNow(LUNEDI_2359))).toBeNull();
  });

  it('un quarto argomento non sposta più il giorno di «Domani» (motivoFasciaRifiutata)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(MARTEDI_0001);
    const negozi = [{ nome: 'Forno', orari: SOLO_MARTEDI }];
    expect(motivoA4(DOMANI, negozi, undefined, romeNow(LUNEDI_2359))).toContain('Forno');
  });

  it('la strada vera: la fascia di lunedì 23:59 si riporta a martedì e il forno la serve', () => {
    vi.useFakeTimers();
    vi.setSystemTime(MARTEDI_0001);
    const riportata = fasciaAlGiornoDellOrdine(DOMANI, LUNEDI_2359, new Date());
    expect(riportata).toBe('Oggi · 9:00–11:00');
    expect(motivoFasciaRifiutata(riportata, [{ nome: 'Forno', orari: SOLO_MARTEDI }])).toBeNull();
    expect(negozioPuoServire(SOLO_MARTEDI, riportata, romeNow())).toBe(true);
    expect(ultimoRitiroDellaFascia(SOLO_MARTEDI, riportata, romeNow())).toEqual({ giorno: 'oggi', minuto: 10 * 60, apertoFinoAllaFine: true });
  });
});
