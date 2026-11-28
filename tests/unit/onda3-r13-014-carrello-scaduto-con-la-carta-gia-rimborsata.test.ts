import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoDatabase, type FintoDatabase } from './aiuti/finto-database-dei-pagamenti';

/**
 * 28/11/2026 (R13-014, onda 3) — CARRELLO SCADUTO CON LA CARTA GIÀ RIMBORSATA PER INTERO.
 *
 * Il pagamento arriva su una riserva già scaduta, ma la carta è già tornata al cliente (rimborso dal
 * cruscotto, o un primo passaggio di più di 24 ore fa, quando la chiave stabile non vale più). Il
 * rimborso automatico falliva con `charge_already_refunded` e LANCIAVA prima dell'avviso: Stripe
 * ripeteva l'evento per tre giorni, sempre uguale, e agli amministratori non arrivava niente. Ora
 * «già rimborsata» è un esito: l'avviso parte (una volta sola) e la risposta a Stripe è buona.
 *
 * Il gestore è quello vero (`handleCheckoutCompleted`); database e Stripe sono finti.
 */

const stato = vi.hoisted(() => ({
  db: null as unknown as FintoDatabase,
  rimborsi: [] as Array<{ chiave: string }>,
  rifiutoDelRimborso: null as null | { code: string; message: string },
  email: [] as unknown[],
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async (m: unknown) => (stato.email.push(m), { ok: true })) }));
vi.mock('@/lib/analytics/server', () => ({ contaAcquisto: vi.fn(async () => {}), analyticsConsentita: vi.fn(async () => false) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => ({
    refunds: {
      create: async (_p: unknown, o: { idempotencyKey: string }) => {
        if (stato.rifiutoDelRimborso) throw Object.assign(new Error(stato.rifiutoDelRimborso.message), { code: stato.rifiutoDelRimborso.code, type: 'StripeInvalidRequestError' });
        stato.rimborsi.push({ chiave: o.idempotencyKey });
        return { id: `re_${o.idempotencyKey}` };
      },
    },
    paymentIntents: { retrieve: async () => ({ latest_charge: { id: 'ch_1', amount: 2300, amount_refunded: 0, refunded: false, disputed: false } }) },
  }),
  isStripeConfigured: () => true,
  computeOrderSplit: () => ({ subtotalCents: 0, applicationFeeCents: 0, sellerPayoutCents: 0 }),
}));

import { handleCheckoutCompleted } from '@/lib/stripe/webhook/ordini';

const sessione = {
  id: 'cs_scaduto', client_reference_id: 'pc_scaduto', payment_status: 'paid', status: 'complete',
  amount_total: 2300, payment_intent: 'pi_scaduto', customer_email: 'cliente@example.com', metadata: {},
} as never;

const avvisi = () => stato.db.tabelle.notifications!.filter((n) => n.title === '⚠️ Pagamento su carrello scaduto');

beforeEach(() => {
  stato.rimborsi = [];
  stato.rifiutoDelRimborso = null;
  stato.email = [];
  stato.db = fintoDatabase({
    pending_checkouts: [{
      id: 'pc_scaduto', buyer_id: 'u1', status: 'EXPIRED', groups: [], coupon_code: null, delivery: {},
      pickup_in_store: false, total_cents: 2300, stripe_session_id: 'cs_scaduto', expires_at: null,
    }],
    orders: [],
    profiles: [{ id: 'admin1', role: 'admin' }],
    notifications: [],
  });
  stato.db.unici.notifications = [['id']];
  Object.assign(stato.db.client, {
    auth: { admin: { getUserById: async () => ({ data: { user: { email: 'cliente@example.com' } } }) } },
  });
});

describe('R13-014 — carrello scaduto, carta già rimborsata per intero', () => {
  it('IL CASO CHE ROMPEVA — il rimborso risponde «già rimborsata»: niente eccezione, e l\'avviso agli amministratori parte', async () => {
    stato.rifiutoDelRimborso = { code: 'charge_already_refunded', message: 'Charge ch_1 has already been refunded.' };
    await expect(handleCheckoutCompleted(sessione), 'Stripe ripeterebbe l\'evento per tre giorni').resolves.toBeUndefined();
    expect(avvisi(), 'agli amministratori non arriva niente').toHaveLength(1);
    expect(String(avvisi()[0].body)).toMatch(/già rimborsata per intero/);
  });

  it('IL CASO CHE ROMPEVA — la ripetizione dello stesso evento non manda un secondo avviso', async () => {
    stato.rifiutoDelRimborso = { code: 'charge_already_refunded', message: 'already refunded' };
    await handleCheckoutCompleted(sessione);
    await handleCheckoutCompleted(sessione);
    expect(avvisi()).toHaveLength(1);
  });

  it('carta contestata in banca: niente eccezione, l\'avviso dice di guardare su Stripe', async () => {
    stato.rifiutoDelRimborso = { code: 'charge_disputed', message: 'Charge ch_1 has been charged back.' };
    await expect(handleCheckoutCompleted(sessione)).resolves.toBeUndefined();
    expect(String(avvisi()[0].body)).toMatch(/contestata in banca/);
  });

  it('controprova: un guasto vero del rimborso lancia ancora (Stripe riprova), senza avviso', async () => {
    stato.rifiutoDelRimborso = { code: 'rate_limit', message: 'Too many requests' };
    await expect(handleCheckoutCompleted(sessione)).rejects.toThrow(/Too many requests/);
    expect(avvisi()).toHaveLength(0);
  });

  it('controprova: rimborso riuscito, «Rimborsato automaticamente», un avviso solo anche se l\'evento torna', async () => {
    await handleCheckoutCompleted(sessione);
    await handleCheckoutCompleted(sessione);
    expect(stato.rimborsi.map((r) => r.chiave)).toEqual(['refund_scaduto_pc_scaduto', 'refund_scaduto_pc_scaduto']);
    expect(avvisi()).toHaveLength(1);
    expect(String(avvisi()[0].body)).toMatch(/Rimborsato automaticamente/);
  });
});
