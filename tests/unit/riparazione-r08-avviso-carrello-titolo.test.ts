import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fintoDatabase, type FintoDatabase } from './aiuti/finto-database-dei-pagamenti';

/**
 * R08 — Il titolo dell'avviso del giro dei carrelli scaduti dipende da quanti ordini sono nati davvero.
 */
const stato = vi.hoisted(() => ({ db: null as unknown as FintoDatabase }));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/api/dopo-la-risposta', () => ({ dopoLaRisposta: () => {} }));
vi.mock('@/lib/api/middleware', () => ({ withCronAuth: (h: (r: unknown) => unknown) => (r: unknown) => h(r) }));
vi.mock('@/lib/cron/fermo-dei-lavori', () => ({ chiamataDelCalendarioFerma: () => false, rispostaDelFermo: () => null }));

import { POST } from '@/app/api/cron/expire-checkouts/route';

const carrello = (extra: Record<string, unknown>) => ({
  id: 'pc_1', buyer_id: 'c1', status: 'PENDING', coupon_code: null, pickup_in_store: true, total_cents: 2000,
  stripe_session_id: 'cs_1', expires_at: '2026-12-09T15:00:00.000Z', processed_at: null, delivery: null,
  groups: [{ sellerId: 's1', storeName: 'Negozio', subtotalCents: 2000, shippingCents: 0, deliveryFeeCents: 0,
    couponPortionCents: 0, pickupPortionCents: 0, totalCents: 2000,
    items: [{ productId: 'p1', variantId: null, quantity: 1, name: 'Torta', unitAmountCents: 2000 }] }],
  ...extra,
});

function giro(carrelli: Record<string, unknown>[], ordini: Record<string, unknown>[]) {
  stato.db = fintoDatabase({
    pending_checkouts: carrelli,
    products: [{ id: 'p1', stock: 0 }],
    orders: ordini,
    order_items: [],
    profiles: [{ id: 'admin1', role: 'admin' }],
    notifications: [],
    operational_alert_log: [],
  });
  stato.db.unici.notifications = [['id']];
  return (POST as unknown as (r: Request) => Promise<Response>)(new Request('http://x/api/cron/expire-checkouts', { method: 'POST' }));
}
const titoli = () => (stato.db.tabelle.notifications ?? []).map((n) => n.title);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-09T17:00:01.000Z'));
});
afterEach(() => vi.useRealTimers());

describe('R08 titolo dell avviso dei carrelli scaduti', () => {
  it('pagamento arrivato da tempo ma 0 ordini nati: il titolo non dice «con ordini»', async () => {
    await giro([carrello({ processed_at: '2026-12-09T15:10:00.000Z' })], []);
    expect(titoli()).toHaveLength(1);
    expect(titoli()[0]).not.toContain('con ordini');
    expect(titoli()[0]).toBe('Carrello scaduto senza ordini creati');
    const testo = String((stato.db.tabelle.notifications ?? [])[0].body);
    expect(testo).not.toContain('hanno gia');
    expect(testo).toContain("pagamento arrivato e l'ordine non e' ancora nato");
  });

  it('almeno un ordine nato davvero: il titolo di prima', async () => {
    await giro([carrello({})], [{ id: 'o1', stripe_session_id: 'cs_1', seller_id: 's1' }]);
    expect(titoli()).toEqual(['Carrello scaduto con ordini gia creati']);
    expect(String((stato.db.tabelle.notifications ?? [])[0].body)).toContain("hanno gia' degli ordini");
  });
});
