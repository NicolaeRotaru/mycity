import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoDatabase, type FintoDatabase } from './aiuti/finto-database-dei-pagamenti';

/**
 * 28/11/2026 (R13-015, onda 3) — INCASSO DIVERSO DAL PREVENTIVO CON LA CARTA GIÀ TORNATA.
 *
 * L'avviso «Incasso diverso dal preventivo» partiva PRIMA del rimborso. Con la carta già
 * rimborsata (o contestata) il rimborso falliva e lanciava: Stripe ripeteva l'evento, e a ogni
 * ripetizione l'avviso arrivava di nuovo agli amministratori, mentre il carrello non si chiudeva
 * mai. Ora prima il rimborso (dove «già rimborsata» e «contestata» sono esiti), poi l'avviso con la
 * chiave del carrello, una volta sola.
 *
 * Il gestore è quello vero (`handleCheckoutCompleted`); database e Stripe sono finti.
 */

const stato = vi.hoisted(() => ({
  db: null as unknown as FintoDatabase,
  rimborsi: [] as string[],
  rifiutoDelRimborso: null as null | { code: string; message: string },
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/analytics/server', () => ({ contaAcquisto: vi.fn(async () => {}), analyticsConsentita: vi.fn(async () => false) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => ({
    refunds: {
      create: async (_p: unknown, o: { idempotencyKey: string }) => {
        if (stato.rifiutoDelRimborso) throw Object.assign(new Error(stato.rifiutoDelRimborso.message), { code: stato.rifiutoDelRimborso.code });
        stato.rimborsi.push(o.idempotencyKey);
        return { id: `re_${o.idempotencyKey}` };
      },
    },
    paymentIntents: { retrieve: async () => ({ latest_charge: 'ch_1' }) },
  }),
  isStripeConfigured: () => true,
  computeOrderSplit: () => ({ subtotalCents: 0, applicationFeeCents: 0, sellerPayoutCents: 0 }),
}));

import { handleCheckoutCompleted } from '@/lib/stripe/webhook/ordini';

// Il preventivo era 23,00 €, Stripe ha incassato 25,00 €.
const sessione = {
  id: 'cs_q', client_reference_id: 'pc_q', payment_status: 'paid', status: 'complete',
  amount_total: 2500, payment_intent: 'pi_q', customer_email: 'cliente@example.com', metadata: {},
} as never;

const avvisi = () => stato.db.tabelle.notifications!.filter((n) => n.title === '⚠️ Incasso diverso dal preventivo');
const carrello = () => stato.db.tabelle.pending_checkouts![0];

beforeEach(() => {
  stato.rimborsi = [];
  stato.rifiutoDelRimborso = null;
  stato.db = fintoDatabase({
    pending_checkouts: [{
      id: 'pc_q', buyer_id: 'u1', status: 'PENDING', groups: [{ sellerId: 's1', items: [] }], coupon_code: null, delivery: {},
      pickup_in_store: false, total_cents: 2300, stripe_session_id: 'cs_q', expires_at: null,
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

describe('R13-015 — quadratura fallita con la carta già rimborsata o contestata', () => {
  it('IL CASO CHE ROMPEVA — carta già rimborsata: niente eccezione, un avviso, il carrello si chiude', async () => {
    stato.rifiutoDelRimborso = { code: 'charge_already_refunded', message: 'already refunded' };
    await expect(handleCheckoutCompleted(sessione), 'Stripe ripeterebbe l\'evento').resolves.toBeUndefined();
    expect(avvisi()).toHaveLength(1);
    expect(String(avvisi()[0].body)).toMatch(/già rimborsata per intero/);
    expect(carrello().status, 'il carrello resta aperto e il giro si ripete').not.toBe('PENDING');
  });

  it('IL CASO CHE ROMPEVA — l\'avviso parte DOPO il rimborso: un guasto vero del rimborso non lascia avvisi', async () => {
    stato.rifiutoDelRimborso = { code: 'api_connection_error', message: 'socket hang up' };
    await expect(handleCheckoutCompleted(sessione)).rejects.toThrow(/socket hang up/);
    expect(avvisi(), 'avviso mandato per un rimborso che non c\'è').toHaveLength(0);
    // Stripe ripete, il rimborso riesce: un avviso solo, non due.
    stato.rifiutoDelRimborso = null;
    await handleCheckoutCompleted(sessione);
    expect(avvisi()).toHaveLength(1);
    expect(stato.rimborsi).toEqual(['refund_quadratura_pc_q']);
  });

  it('carta contestata: niente eccezione, l\'avviso dice di guardare su Stripe', async () => {
    stato.rifiutoDelRimborso = { code: 'charge_disputed', message: 'charged back' };
    await expect(handleCheckoutCompleted(sessione)).resolves.toBeUndefined();
    expect(String(avvisi()[0].body)).toMatch(/contestata in banca/);
  });
});
