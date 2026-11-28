import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ETICHETTA_ADESSO,
  fasceAncoraPossibili,
  fasceDiDomaniPossibili,
  motivoFasciaRifiutata,
} from '@/lib/quando-arriva';
import {
  chiusoIlGiorno,
  giorniDiChiusura,
  isStoreClosedForOrder,
  negozioPuoServire,
  romeNow,
  ultimoRitiroDellaFascia,
  type StoreHours,
} from '@/lib/store-hours';
import { ancoraNeiTempi } from '@/lib/ordini/scadenza-accettazione';

/**
 * R12-009 (onda 3) — Gli orari dei negozi non conoscevano i festivi.
 *
 * Il forno apre tutti i giorni 8-13. Giovedì 24/12/2026 alle 20:00 la cassa vendeva «Domani ·
 * 9:00–11:00» per venerdì 25/12 come in un venerdì qualunque. Adesso il negozio può dire «chiuso il
 * 25/12» (`store_hours.chiusure`) e la regola unica (cassa, rotte, webhook, freno) lo rispetta.
 * Quali festivi chiudono da soli resta una scelta di Nicola: qui nessun giorno è chiuso se il negozio
 * non lo scrive.
 */
const SETTIMANA: StoreHours = {
  mon: [['08:00', '13:00']], tue: [['08:00', '13:00']], wed: [['08:00', '13:00']], thu: [['08:00', '13:00']],
  fri: [['08:00', '13:00']], sat: [['08:00', '13:00']], sun: [['08:00', '13:00']],
};
const CHIUSO_A_NATALE = { ...SETTIMANA, chiusure: ['2026-12-25'] };
const DOMANI = 'Domani · 9:00–11:00';
const OGGI = 'Oggi · 9:00–11:00';
const VIGILIA_ORE_20 = new Date('2026-12-24T19:00:00Z'); // giovedì 24/12, 20:00 a Piacenza
const NATALE_ORE_8 = new Date('2026-12-25T07:00:00Z'); // venerdì 25/12, 8:00 a Piacenza
const NATALE_ORE_10 = new Date('2026-12-25T09:00:00Z');
const NATALE_ORE_20 = new Date('2026-12-25T19:00:00Z');

afterEach(() => vi.useRealTimers());

describe('R12-009 — un giorno chiuso per data ferma gli ordini nuovi di quel giorno', () => {
  it('la vigilia alle 20:00 «Domani · 9:00–11:00» per Natale non si vende', () => {
    expect(negozioPuoServire(CHIUSO_A_NATALE, DOMANI, romeNow(VIGILIA_ORE_20))).toBe(false);
    // Lo stesso forno, senza la chiusura, la vendeva: era il difetto.
    expect(negozioPuoServire(SETTIMANA, DOMANI, romeNow(VIGILIA_ORE_20))).toBe(true);
  });

  it('la cassa non propone nessuna fascia per Natale, e la rotta dice di no col nome del negozio', () => {
    vi.useFakeTimers();
    vi.setSystemTime(VIGILIA_ORE_20);
    expect(fasceDiDomaniPossibili(romeNow(), [CHIUSO_A_NATALE])).toEqual([]);
    expect(motivoFasciaRifiutata(DOMANI, [{ nome: 'Forno', orari: CHIUSO_A_NATALE }])).toContain('Forno');
  });

  it('a Natale niente fasce di oggi e niente veloce', () => {
    expect(fasceAncoraPossibili(romeNow(NATALE_ORE_8), [CHIUSO_A_NATALE])).toEqual([]);
    expect(negozioPuoServire(CHIUSO_A_NATALE, OGGI, romeNow(NATALE_ORE_8))).toBe(false);
    expect(negozioPuoServire(CHIUSO_A_NATALE, ETICHETTA_ADESSO, romeNow(NATALE_ORE_10))).toBe(false);
    expect(negozioPuoServire(CHIUSO_A_NATALE, null, romeNow(NATALE_ORE_10))).toBe(false);
  });

  it('il giorno dopo il negozio riapre: la sera di Natale si vende per Santo Stefano', () => {
    expect(negozioPuoServire(CHIUSO_A_NATALE, DOMANI, romeNow(NATALE_ORE_20))).toBe(true);
    expect(chiusoIlGiorno(CHIUSO_A_NATALE, romeNow(NATALE_ORE_20), 1)).toBe(false);
  });

  it('vale anche per un negozio senza orari settimanali: «chiuso il 25/12» è detto in chiaro', () => {
    const soloLaChiusura = { chiusure: ['2026-12-25'] };
    expect(negozioPuoServire(soloLaChiusura, DOMANI, romeNow(VIGILIA_ORE_20))).toBe(false);
    expect(negozioPuoServire(soloLaChiusura, DOMANI, romeNow(NATALE_ORE_20))).toBe(true);
  });
});

describe('R12-009 — si legge solo un giorno vero: un testo a mano non chiude il negozio per sempre', () => {
  it('date scritte male, giorni che non esistono e valori non di testo non contano', () => {
    const scrittoAMano = { ...SETTIMANA, chiusure: ['25/12/2026', '2026-02-30', 'sempre', '2026-12-25T00:00', 20261225, null, ''] };
    expect(giorniDiChiusura(scrittoAMano)).toEqual([]);
    expect(negozioPuoServire(scrittoAMano, DOMANI, romeNow(VIGILIA_ORE_20))).toBe(true);
    expect(giorniDiChiusura({ ...SETTIMANA, chiusure: '2026-12-25' })).toEqual([]);
  });

  it('i giorni buoni restano anche in mezzo a quelli sbagliati, senza doppioni e in ordine', () => {
    expect(giorniDiChiusura({ chiusure: ['2027-01-01', 'boh', ' 2026-12-25 ', '2026-12-25'] })).toEqual(['2026-12-25', '2027-01-01']);
  });
});

describe('R12-009 — una chiusura scritta dopo non tocca gli ordini già nati', () => {
  it('la scadenza di un ordine nato la vigilia per Natale non cambia', () => {
    const ordine = { created_at: '2026-12-24T18:00:00.000Z', delivery_slot: DOMANI };
    expect(ultimoRitiroDellaFascia(CHIUSO_A_NATALE, DOMANI, romeNow(new Date(ordine.created_at)))).toEqual(
      ultimoRitiroDellaFascia(SETTIMANA, DOMANI, romeNow(new Date(ordine.created_at))),
    );
    expect(ancoraNeiTempi(ordine, VIGILIA_ORE_20, CHIUSO_A_NATALE)).toBe(ancoraNeiTempi(ordine, VIGILIA_ORE_20, SETTIMANA));
    expect(isStoreClosedForOrder(CHIUSO_A_NATALE, romeNow(NATALE_ORE_10))).toBe(false);
  });
});
