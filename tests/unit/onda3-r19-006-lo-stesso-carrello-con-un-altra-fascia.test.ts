import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FASCE_DI_DOMANI } from '@/lib/quando-arriva';
import { laChiaveVaButtata } from '@/lib/ordini/chiave-dopo-l-errore';
import { A_CASA_DI_MARIA, AL_FORNO, mondo, nuovoMondo, ordina } from './aiuti/onda3-r19-cassa-contanti-finta';

/**
 * Onda 3 (R19-006) — LO STESSO CARRELLO RIMANDATO CON UN'ALTRA FASCIA NON RICEVE «FATTO».
 *
 * Maria ordina il pane in contanti per «Domani 9-11» e la risposta si perde sulla rete del
 * telefono: l'ordine nasce, la cassa non lo sa. Prima di ritoccare «Ordina» cambia idea e sceglie
 * «Domani 11-13». La chiave del tentativo nasce dall'impronta del carrello (prodotti e quantità),
 * quindi il ritocco arriva con la stessa chiave: la rotta restituiva l'ordine di prima e la cassa
 * diceva «Ordine effettuato!». Maria aspettava il pane alle 11, il forno lo portava alle 9.
 *
 * Adesso: 409 col vero (l'ordine c'è già, con quella fascia), nessun secondo ordine, e la chiave
 * resta al browser, così nessun tocco successivo fa il doppione. Qui la rotta vera, contro un
 * database con la chiave primaria vera su ordini e chiavi.
 */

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
vi.mock('@/lib/shipping-coordinate', () => ({ coordinateDaIndirizziSalvati: vi.fn(async () => ({ lat: 45.0526, lng: 9.6929 })) }));
vi.mock('@/lib/geocodifica', () => ({ coordinateDiUnIndirizzo: vi.fn(async () => null) }));

const ALLE_9 = FASCE_DI_DOMANI[0];
const ALLE_11 = FASCE_DI_DOMANI[1];
const ordini = () => mondo.tabelle.orders;

beforeEach(() => nuovoMondo());

describe('R19-006 · lo stesso carrello con un’altra fascia o un altro indirizzo', () => {
  it('IL CASO DELLA VOCE — stessa chiave, altra fascia: 409 col vero, non «fatto» con l’ordine di prima', async () => {
    const primo = await ordina({ chiave: 'cod-maria-1', fascia: ALLE_9 }); // la risposta si perde
    expect(primo.res.status).toBe(200);

    const ritocco = await ordina({ chiave: 'cod-maria-1', fascia: ALLE_11 });

    expect(ritocco.res.status, 'la cassa ha detto «fatto» con l’ordine della fascia di prima').toBe(409);
    expect(ritocco.ids).toEqual([]);
    expect((ritocco.corpo.error as { code?: string }).code).toBe('GIA_ORDINATO_CON_UN_ALTRA_CONSEGNA');
    expect(ritocco.corpo.error?.message).toMatch(/già ordinato/);
    expect(ritocco.corpo.error?.message, 'il messaggio deve dire per quando è l’ordine vero').toContain(ALLE_9.split(' · ')[1]);
    expect(ritocco.corpo.error?.message).toMatch(/annull/);
    expect(ordini(), 'il ritocco ha fatto un secondo ordine').toHaveLength(1);
    expect(ordini()[0].delivery_slot).toBe(ALLE_9);
    expect(laChiaveVaButtata(ritocco.corpo), 'buttare la chiave qui vuol dire il doppione al tocco dopo').toBe(false);
  });

  it('un altro tocco con la fascia nuova trova ancora lo stesso 409: mai il secondo ordine', async () => {
    await ordina({ chiave: 'cod-maria-2', fascia: ALLE_9 });
    await ordina({ chiave: 'cod-maria-2', fascia: ALLE_11 });
    const ancora = await ordina({ chiave: 'cod-maria-2', fascia: ALLE_11 });
    expect(ancora.res.status).toBe(409);
    expect(ordini()).toHaveLength(1);
  });

  it('stessa chiave, altro indirizzo: 409', async () => {
    await ordina({ chiave: 'cod-maria-3', fascia: ALLE_9 });
    const altrove = await ordina({ chiave: 'cod-maria-3', fascia: ALLE_9, consegna: { ...A_CASA_DI_MARIA, address: 'Via Roma 10' } });
    expect(altrove.res.status).toBe(409);
    expect(altrove.corpo.error?.message).toContain('Via Emilia 1');
    expect(ordini()).toHaveLength(1);
  });

  it('il ritocco vero (stessa fascia, stesso indirizzo scritto con altre maiuscole) ritrova l’ordine di prima', async () => {
    const primo = await ordina({ chiave: 'cod-maria-4', fascia: ALLE_9 });
    const ritocco = await ordina({ chiave: 'cod-maria-4', fascia: ALLE_9, consegna: { ...A_CASA_DI_MARIA, address: '  via emilia, 1 ' } });
    expect(ritocco.res.status).toBe(200);
    expect(ritocco.ids).toEqual(primo.ids);
    expect(ordini()).toHaveLength(1);
  });

  it('chiave abbandonata (la riga del tentativo non è stata riempita) e altra fascia: 409 anche lì', async () => {
    await ordina({ chiave: 'cod-maria-5', fascia: ALLE_9 });
    const tentativo = mondo.tabelle.cod_checkout_attempts[0];
    tentativo.order_ids = [];
    tentativo.created_at = new Date(Date.now() - 2 * 60_000).toISOString();

    const ritocco = await ordina({ chiave: 'cod-maria-5', fascia: ALLE_11 });
    expect(ritocco.res.status).toBe(409);
    expect((ritocco.corpo.error as { code?: string }).code).toBe('GIA_ORDINATO_CON_UN_ALTRA_CONSEGNA');
    expect(ordini()).toHaveLength(1);
    // La riga del tentativo adesso ricorda l'ordine: il tocco dopo lo ritrova al primo colpo.
    expect((mondo.tabelle.cod_checkout_attempts[0].order_ids as unknown[]).length).toBe(1);
  });

  it('chiave abbandonata con la stessa fascia: resta «fatto» con l’ordine di prima, come sempre', async () => {
    const primo = await ordina({ chiave: 'cod-maria-6', fascia: ALLE_9 });
    const tentativo = mondo.tabelle.cod_checkout_attempts[0];
    tentativo.order_ids = [];
    tentativo.created_at = new Date(Date.now() - 2 * 60_000).toISOString();

    const ritocco = await ordina({ chiave: 'cod-maria-6', fascia: ALLE_9 });
    expect(ritocco.res.status).toBe(200);
    expect(ritocco.ids).toEqual(primo.ids);
  });

  it('annullato l’ordine di prima, il cliente ordina con la fascia nuova: nasce l’ordine giusto', async () => {
    await ordina({ chiave: 'cod-maria-7', fascia: ALLE_9 });
    ordini()[0].delivery_status = 'CANCELED';

    const dopoLAnnullo = await ordina({ chiave: 'cod-maria-7', fascia: ALLE_11 });
    expect(dopoLAnnullo.res.status).toBe(409);
    expect(laChiaveVaButtata(dopoLAnnullo.corpo), 'con l’ordine di prima annullato la chiave si libera').toBe(true);

    const nuovo = await ordina({ chiave: 'cod-maria-7-bis', fascia: ALLE_11 });
    expect(nuovo.res.status).toBe(200);
    expect(ordini().filter((o) => o.delivery_status !== 'CANCELED').map((o) => o.delivery_slot)).toEqual([ALLE_11]);
  });

  it('il ritiro in negozio al posto della consegna è un’altra consegna: 409', async () => {
    await ordina({ chiave: 'cod-maria-8', fascia: ALLE_9, gruppi: [AL_FORNO] });
    const ritiro = await ordina({ chiave: 'cod-maria-8', ritiro: true, gruppi: [AL_FORNO] });
    expect(ritiro.res.status).toBe(409);
    expect(ordini()).toHaveLength(1);
  });
});
