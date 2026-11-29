import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FASCE_DI_DOMANI } from '@/lib/quando-arriva';
import {
  AL_FIORAIO, AL_FORNO, CLIENTE, FIORI, PANE, mondo, nuovoMondo, ordina, type Riga,
} from './aiuti/onda3-r19-cassa-contanti-finta';

/**
 * Onda 3 (R19-007) — LA SPESA ORDINATA IN CONTANTI ESCE DAL CARRELLO SALVATO SUL SERVER.
 *
 * Anna riempie il carrello dal computer di casa (2 pagnotte, un mazzo di fiori, un litro di latte)
 * e la mattina dopo ordina pane e fiori dal telefono, in contanti. La risposta si perde sul
 * telefono (o lei chiude la scheda): il browser non arriva a svuotare il carrello, e la copia sul
 * server (`user_carts`) restava piena. La sera il computer la ritrovava, e il tocco su «Ordina» la
 * faceva comprare due volte. Il webhook della carta la toglie già (R10-006); la rotta dei contanti
 * no. Qui la rotta vera, contro un database finto che legge e scrive `user_carts` con la
 * scrittura condizionata di lib/carrello-sul-server.ts.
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

const DOMANI = FASCE_DI_DOMANI[0];
const PANE_NEL_CARRELLO = { id: PANE, name: 'Pane', price: 4, quantity: 2, sellerId: 'forno' };
const FIORI_NEL_CARRELLO = { id: FIORI, name: 'Fiori', price: 9, quantity: 1, sellerId: 'fioraio' };
const LATTE_NEL_CARRELLO = { id: '33333333-3333-4333-8333-333333333333', name: 'Latte', price: 1.5, quantity: 1, sellerId: 'latteria' };
const IERI_SERA = '2026-11-27T21:00:00.000Z';

const salvato = () => (mondo.tabelle.user_carts ?? []).find((r) => r.user_id === CLIENTE) as Riga | undefined;
const righe = () => ((salvato()?.items as Array<{ id: string; quantity: number }> | undefined) ?? []).map((r) => `${r.id}×${r.quantity}`);

beforeEach(() => {
  nuovoMondo({
    user_carts: [{ user_id: CLIENTE, items: [PANE_NEL_CARRELLO, FIORI_NEL_CARRELLO, LATTE_NEL_CARRELLO], updated_at: IERI_SERA }],
  });
});

describe('R19-007 · dopo un ordine in contanti la spesa ordinata esce dal carrello salvato', () => {
  it('IL CASO DELLA VOCE — pane e fiori ordinati escono dalla copia sul server; il latte, non ordinato, resta', async () => {
    const { res, ids } = await ordina({ chiave: 'cod-anna-1', gruppi: [AL_FORNO, AL_FIORAIO], fascia: DOMANI });

    expect(res.status).toBe(200);
    expect(ids).toHaveLength(2);
    expect(righe(), 'la spesa appena ordinata è rimasta nel carrello salvato').toEqual([`${LATTE_NEL_CARRELLO.id}×1`]);
    expect(salvato()?.updated_at, 'la copia cambiata deve avere una data nuova: gli altri dispositivi la prendono da lì').not.toBe(IERI_SERA);
  });

  it('si toglie la quantità ordinata, non la riga: un pezzo in più aggiunto intanto resta', async () => {
    mondo.tabelle.user_carts[0].items = [{ ...PANE_NEL_CARRELLO, quantity: 3 }, LATTE_NEL_CARRELLO];

    const { res } = await ordina({ chiave: 'cod-anna-2', gruppi: [AL_FORNO], fascia: DOMANI });

    expect(res.status).toBe(200);
    expect(righe()).toEqual([`${PANE}×1`, `${LATTE_NEL_CARRELLO.id}×1`]);
  });

  it('un ordine che non nasce (negozio chiuso) non tocca il carrello salvato', async () => {
    mondo.tabelle.seller_public_profiles[0].store_hours = {
      mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [],
    };

    const { res } = await ordina({ chiave: 'cod-anna-3', gruppi: [AL_FORNO], fascia: DOMANI });

    expect(res.status).toBe(409);
    expect(righe()).toEqual([`${PANE}×2`, `${FIORI}×1`, `${LATTE_NEL_CARRELLO.id}×1`]);
    expect(salvato()?.updated_at).toBe(IERI_SERA);
  });

  it('lo stesso invio ripetuto (risposta persa) non toglie una seconda volta: il pane rimesso dopo resta', async () => {
    await ordina({ chiave: 'cod-anna-4', gruppi: [AL_FORNO], fascia: DOMANI });
    // Anna rimette il pane nel carrello (dal computer) e il telefono ritocca «Ordina» con la stessa chiave.
    mondo.tabelle.user_carts[0].items = [PANE_NEL_CARRELLO, LATTE_NEL_CARRELLO];

    const ripetuto = await ordina({ chiave: 'cod-anna-4', gruppi: [AL_FORNO], fascia: DOMANI });

    expect(ripetuto.res.status).toBe(200);
    expect(mondo.tabelle.orders, 'il ritocco ha fatto un secondo ordine').toHaveLength(1);
    expect(righe()).toEqual([`${PANE}×2`, `${LATTE_NEL_CARRELLO.id}×1`]);
  });
});
