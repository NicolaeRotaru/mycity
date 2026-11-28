import { afterEach, describe, expect, it, vi } from 'vitest';
import { negozioPuoServire, romeNow, ultimoRitiroDellaFascia, type StoreHours } from '@/lib/store-hours';
import { fasciaAlGiornoDellOrdine } from '@/lib/ordini/fascia-leggibile';

/**
 * R23-005 — «Domani» si conta da quando la cassa ha proposto la fascia, non da quando la rotta la giudica.
 * Il negozio apre solo martedì (8:00–13:00). La fascia «Domani · 9:00–11:00» proposta lunedì alle 23:59
 * e arrivata alla rotta martedì alle 00:01 è per martedì: il negozio la serve.
 *
 * 28/11/2026 (onda 3, R12-001) — Il giorno della proposta non entra più come quarto parametro di
 * `negozioPuoServire` / `ultimoRitiroDellaFascia` (nessuna rotta lo passava): la fascia si riporta
 * prima al giorno della richiesta, come fanno le rotte (`fasciaAlGiornoDellOrdine`), e «Domani» di
 * ieri arriva già come «Oggi». Le stesse domande, sulla strada vera.
 */
const SOLO_MARTEDI: StoreHours = { tue: [['08:00', '13:00']], mon: [], wed: [], thu: [], fri: [], sat: [], sun: [] };
const DOMANI = 'Domani · 9:00–11:00';

afterEach(() => vi.useRealTimers());

describe('R23-005 — la fascia «domani» proposta prima di mezzanotte', () => {
  it('arrivata dopo mezzanotte si giudica sul giorno promesso, non su quello dopo', () => {
    vi.useFakeTimers();
    // lunedì 9/11/2026 23:59 a Piacenza (CET = UTC+1)
    const proposta = new Date('2026-11-09T22:59:00Z');
    // martedì 10/11/2026 00:01 a Piacenza
    vi.setSystemTime(new Date('2026-11-09T23:01:00Z'));
    const riportata = fasciaAlGiornoDellOrdine(DOMANI, proposta, new Date());
    expect(negozioPuoServire(SOLO_MARTEDI, riportata, romeNow())).toBe(true);
  });

  it('senza istante di proposta resta la regola di prima: domani conta dall\'ora della richiesta', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-09T23:01:00Z'));
    expect(negozioPuoServire(SOLO_MARTEDI, DOMANI)).toBe(false);
  });

  it('proposta e richiesta nello stesso giorno: nessun cambiamento', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-09T20:00:00Z'));
    const riportata = fasciaAlGiornoDellOrdine(DOMANI, new Date(), new Date());
    expect(negozioPuoServire(SOLO_MARTEDI, riportata, romeNow())).toBe(true);
  });
});

describe('R23-005 — anche la scadenza del ritiro conta il domani dal momento della proposta', () => {
  it('fascia «Domani» proposta lunedì 23:59, scadenza calcolata martedì 00:01: è quella del martedì', () => {
    vi.useFakeTimers();
    const proposta = new Date('2026-11-09T22:59:00Z');
    vi.setSystemTime(new Date('2026-11-09T23:01:00Z'));
    const ritiro = ultimoRitiroDellaFascia(SOLO_MARTEDI, fasciaAlGiornoDellOrdine(DOMANI, proposta, new Date()), romeNow());
    expect(ritiro).not.toBeNull();
    // Riportata, la fascia è di oggi (martedì): il ritiro si comincia entro le 10:00 di martedì.
    expect(ritiro?.giorno).toBe('oggi');
  });

  it('senza istante di proposta resta la regola di prima', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-09T23:01:00Z'));
    expect(ultimoRitiroDellaFascia(SOLO_MARTEDI, DOMANI)).toBeNull();
  });
});
