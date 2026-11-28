import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FASCE_DI_DOMANI } from '@/lib/quando-arriva';
import { CLIENTE, PIACENZA, mondo, nuovoMondo, ordina } from './aiuti/onda3-r19-cassa-contanti-finta';

/**
 * Onda 3 (R19-004) — LE COORDINATE SALVATE CON LA RICERCA DI PRIMA NON TENGONO FUORI CHI ABITA IN CENTRO.
 *
 * Fino al 26/11 la ricerca dell'indirizzo era a testo libero e «Via Roma 10, 29121 Piacenza» finiva a
 * Podenzano (R27-001). Luisa aveva salvato «Via Roma 10» in rubrica allora: le coordinate di Podenzano
 * restano lì, e la rotta dei contanti le usa per prime (via, città e CAP combaciano), anche quando
 * l'indirizzo lo riscrive a mano. A ogni ordine: «il tuo indirizzo è troppo lontano». La ricerca di
 * oggi la trova in centro, ma nessuno gliela chiedeva.
 *
 * Qui la rotta vera, con la lettura vera della rubrica (lib/shipping-coordinate.ts) e la ricerca
 * finta: Via Roma 10 è a Podenzano per la rubrica, in centro per la ricerca di oggi.
 */

const geocodifica = vi.hoisted(() => ({ risposta: null as null | { lat: number; lng: number }, chiamate: 0 }));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/supabase/server', async () => (await import('./aiuti/onda3-r19-cassa-contanti-finta')).moduloSupabaseFinto());
vi.mock('@/lib/api/middleware', async () => (await import('./aiuti/onda3-r19-cassa-contanti-finta')).moduloMiddlewareFinto());
vi.mock('@/lib/promotions', () => ({
  fetchActiveDiscounts: vi.fn(async () => new Map()),
  discountedUnitCents: vi.fn((prezzo: number) => Math.round(prezzo * 100)),
}));
vi.mock('@/lib/coupons', () => ({ validateCoupon: vi.fn(async () => ({ ok: false, reason: 'nessun codice' })) }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/api/dopo-la-risposta', () => ({ dopoLaRisposta: vi.fn() }));
vi.mock('@/lib/geocodifica', () => ({
  coordinateDiUnIndirizzo: vi.fn(async () => {
    geocodifica.chiamate++;
    return geocodifica.risposta;
  }),
}));

const DOMANI = FASCE_DI_DOMANI[0];
/** Podenzano: oltre il confine dal forno di Piazza Cavalli. */
const PODENZANO = { lat: 44.955, lng: 9.684 };
/** Via Roma, in centro: a qualche centinaio di metri dal forno. */
const VIA_ROMA_IN_CENTRO = { lat: 45.0498, lng: 9.6985 };
/** Milano. */
const MILANO = { lat: 45.4642, lng: 9.19 };
const LUISA = { fullName: 'Luisa Bianchi', address: 'Via Roma 10', city: 'Piacenza', zip: '29121', phone: '3330000000' };

function rubricaConPodenzano() {
  return [{ id: 'ind-1', user_id: CLIENTE, label: 'Casa', address: 'Via Roma 10', city: 'Piacenza', zip: '29121', lat: PODENZANO.lat, lng: PODENZANO.lng }];
}

beforeEach(() => {
  nuovoMondo({ user_addresses: rubricaConPodenzano() });
  geocodifica.risposta = VIA_ROMA_IN_CENTRO;
  geocodifica.chiamate = 0;
});

describe('R19-004 · le coordinate vecchie della rubrica non tengono fuori zona', () => {
  it('IL CASO DELLA VOCE — rubrica a Podenzano, ricerca di oggi in centro: l’ordine nasce, con la posizione giusta', async () => {
    const { res, corpo } = await ordina({ chiave: 'cod-luisa-1', fascia: DOMANI, consegna: LUISA });

    expect(res.status, `rifiutata: ${corpo.error?.message ?? ''}`).toBe(200);
    expect(mondo.tabelle.orders).toHaveLength(1);
    expect(mondo.tabelle.orders[0].delivery_lat, 'il fattorino andrebbe a Podenzano').toBe(VIA_ROMA_IN_CENTRO.lat);
    expect(mondo.tabelle.orders[0].delivery_lng).toBe(VIA_ROMA_IN_CENTRO.lng);
  });

  it('la rubrica si corregge: al prossimo giro (anche nella cassa) le coordinate sono già quelle giuste', async () => {
    await ordina({ chiave: 'cod-luisa-2', fascia: DOMANI, consegna: LUISA });

    expect(mondo.tabelle.user_addresses[0]).toMatchObject({ lat: VIA_ROMA_IN_CENTRO.lat, lng: VIA_ROMA_IN_CENTRO.lng });
    const correzione = mondo.scritture.find((w) => w.tabella === 'user_addresses' && w.op === 'update');
    expect(correzione?.filtri, 'la correzione deve toccare solo la riga di questo indirizzo, con le coordinate vecchie').toEqual([
      ['user_id', CLIENTE],
      ['id', ['ind-1']],
      ['lat', PODENZANO.lat],
      ['lng', PODENZANO.lng],
    ]);
  });

  it('COLLAUDO — un altro indirizzo salvato con le stesse coordinate vecchie non prende quelle nuove', async () => {
    // La ricerca di prima dava lo stesso punto a civici diversi della stessa via.
    mondo.tabelle.user_addresses.push({
      id: 'ind-2', user_id: CLIENTE, label: 'Ufficio', address: 'Via Roma 40', city: 'Piacenza', zip: '29121', lat: PODENZANO.lat, lng: PODENZANO.lng,
    });

    const { res } = await ordina({ chiave: 'cod-luisa-7', fascia: DOMANI, consegna: LUISA });

    expect(res.status).toBe(200);
    expect(mondo.tabelle.user_addresses[0]).toMatchObject({ lat: VIA_ROMA_IN_CENTRO.lat, lng: VIA_ROMA_IN_CENTRO.lng });
    expect(mondo.tabelle.user_addresses[1], 'Via Roma 40 è stata spostata al 10').toMatchObject({ lat: PODENZANO.lat, lng: PODENZANO.lng });
  });

  it('lo stesso indirizzo salvato due volte (scritto con altre maiuscole) si corregge in tutte e due le righe', async () => {
    mondo.tabelle.user_addresses.push({
      id: 'ind-3', user_id: CLIENTE, label: 'Mamma', address: 'via roma, 10', city: 'PIACENZA', zip: '29121', lat: PODENZANO.lat, lng: PODENZANO.lng,
    });

    await ordina({ chiave: 'cod-luisa-8', fascia: DOMANI, consegna: LUISA });

    for (const riga of mondo.tabelle.user_addresses) expect(riga).toMatchObject({ lat: VIA_ROMA_IN_CENTRO.lat, lng: VIA_ROMA_IN_CENTRO.lng });
  });

  it('una riga cambiata intanto (altre coordinate) non viene toccata', async () => {
    mondo.tabelle.user_addresses.push({ id: 'ind-2', user_id: CLIENTE, label: 'Ufficio', address: 'Via Roma 10', city: 'Piacenza', zip: '29121', lat: 45.01, lng: 9.7 });
    await ordina({ chiave: 'cod-luisa-3', fascia: DOMANI, consegna: LUISA });
    expect(mondo.tabelle.user_addresses[1]).toMatchObject({ lat: 45.01, lng: 9.7 });
  });

  it('chi abita davvero fuori resta fuori: la ricerca di oggi lo trova fuori anche lei, e la rubrica non cambia', async () => {
    geocodifica.risposta = MILANO;
    const { res, corpo } = await ordina({ chiave: 'cod-luisa-4', fascia: DOMANI, consegna: LUISA });

    expect(res.status).toBe(400);
    expect(corpo.error?.message).toMatch(/troppo lontano/);
    expect(mondo.tabelle.orders).toHaveLength(0);
    expect(mondo.tabelle.user_addresses[0]).toMatchObject({ lat: PODENZANO.lat, lng: PODENZANO.lng });
  });

  it('se la ricerca di oggi non trova niente si resta come prima: le coordinate salvate decidono', async () => {
    geocodifica.risposta = null;
    const { res } = await ordina({ chiave: 'cod-luisa-5', fascia: DOMANI, consegna: LUISA });
    expect(res.status).toBe(400);
    expect(mondo.tabelle.user_addresses[0]).toMatchObject({ lat: PODENZANO.lat, lng: PODENZANO.lng });
  });

  it('coordinate salvate già dentro la zona: la ricerca non si chiede nemmeno (nessun viaggio in più)', async () => {
    mondo.tabelle.user_addresses[0].lat = PIACENZA.lat;
    mondo.tabelle.user_addresses[0].lng = PIACENZA.lng;
    const { res } = await ordina({ chiave: 'cod-luisa-6', fascia: DOMANI, consegna: LUISA });
    expect(res.status).toBe(200);
    expect(geocodifica.chiamate).toBe(0);
    expect(mondo.tabelle.orders[0].delivery_lat).toBe(PIACENZA.lat);
  });
});
