import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FASCE_DI_DOMANI } from '@/lib/quando-arriva';
import { AL_FORNO, mondo, nuovoMondo, ordina } from './aiuti/onda3-r19-cassa-contanti-finta';

/**
 * Onda 3 (R19-003) — COL RITIRO IN NEGOZIO ACCESO, LA ROTTA DEI CONTANTI GUARDA GLI ORARI DEL NEGOZIO.
 *
 * La voce (nata il 26/11, quando il ritiro era spento): il controllo degli orari girava solo per la
 * consegna (`!body.pickupInStore`), e se il ritiro si riaccendeva quel ramo restava senza. Il ritiro
 * si è riacceso al lancio (R12-009, 5fbffc86a) e insieme è arrivato il suo controllo: il ritiro non ha
 * fascia, quindi non c'è un orario della fascia da guardare, ma un negozio che in settimana non apre
 * mai (in ferie) non si ritira (`motivoRitiroRifiutato`, app/api/orders/cod/route.ts nel ramo
 * `body.pickupInStore`). La regola era provata solo da sola (riparazione-onda2-r12-009-ritiro-acceso);
 * qui la rotta vera la applica.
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

const IN_FERIE = { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] };
/** Aperto solo la domenica mattina presto: oggi, a quest'ora, quasi sempre chiuso. */
const QUASI_SEMPRE_CHIUSO = { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [['06:00', '07:00']] };

beforeEach(() => nuovoMondo());

describe('R19-003 · il ritiro in negozio in contanti passa dal controllo degli orari', () => {
  it('negozio in ferie (settimana tutta chiusa): il ritiro non nasce, col nome del negozio', async () => {
    mondo.tabelle.seller_public_profiles[0].store_hours = IN_FERIE;
    const { res, corpo } = await ordina({ chiave: 'cod-ritiro-1', ritiro: true, gruppi: [AL_FORNO] });
    expect(res.status).toBe(409);
    expect(corpo.error?.message).toMatch(/Pane Quotidiano/);
    expect(corpo.error?.message).toMatch(/ritiro/);
    expect(mondo.tabelle.orders).toHaveLength(0);
  });

  it('negozio che apre almeno un giorno: il ritiro nasce anche se adesso è chiuso, senza fascia', async () => {
    mondo.tabelle.seller_public_profiles[0].store_hours = QUASI_SEMPRE_CHIUSO;
    const { res } = await ordina({ chiave: 'cod-ritiro-2', ritiro: true, gruppi: [AL_FORNO] });
    expect(res.status).toBe(200);
    expect(mondo.tabelle.orders).toHaveLength(1);
    expect(mondo.tabelle.orders[0]).toMatchObject({ pickup_in_store: true, delivery_slot: null });
  });

  it('la consegna allo stesso negozio in ferie resta rifiutata dalla regola della fascia', async () => {
    mondo.tabelle.seller_public_profiles[0].store_hours = IN_FERIE;
    const { res } = await ordina({ chiave: 'cod-ritiro-3', fascia: FASCE_DI_DOMANI[0], gruppi: [AL_FORNO] });
    expect(res.status).toBe(409);
  });
});
