/**
 * onda3 R17-006 — CHI SPEGNE GLI AGGIORNAMENTI D'ORDINE NON PERDE GLI AVVISI DELL'ABBONAMENTO.
 *
 * Gli avvisi dell'abbonamento del negozio (attivo, pagamento non riuscito, due abbonamenti, servizi
 * non pagati) si scrivevano con `category: 'order'`. Il giro delle push chiede `vuole_notifica(utente,
 * categoria)` e per 'order' legge `notif_order_updates` (migrazione 115): il negoziante che spegneva
 * «Aggiornamenti ordini» non riceveva più «Pagamento abbonamento non riuscito», cioè l'avviso che la
 * vetrina sta per fermarsi. Adesso sono 'system', gli avvisi di servizio che non si spengono.
 *
 * I gestori veri dell'abbonamento sul database finto dei pagamenti; Stripe finto.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoDatabase, type FintoDatabase } from './aiuti/finto-database-dei-pagamenti';

const stato = vi.hoisted(() => ({ db: null as unknown as FintoDatabase, suStripe: {} as Record<string, string> }));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => ({
    subscriptions: {
      retrieve: async (id: string) => ({ id, status: stato.suStripe[id] ?? 'active', current_period_end: 1_802_000_000 }),
    },
  }),
  isStripeConfigured: () => true,
}));

import {
  fatturaServiziRifiutata,
  handleInvoicePaymentFailed,
  handleSellerSubscription,
} from '@/lib/stripe/webhook/abbonamenti';

const avvisi = () => stato.db.tabelle.notifications ?? [];

beforeEach(() => {
  stato.suStripe = {};
  stato.db = fintoDatabase({
    profiles: [
      {
        id: 's1', role: 'seller', is_approved: true, notif_order_updates: false,
        stripe_customer_id: 'cus_1', stripe_subscription_id: null, subscription_status: null, subscription_renews_at: null,
      },
    ],
    abbonamenti_servizi: [{ seller_id: 's1', fascia: 'base', stripe_subscription_id: 'sub_servizi', stato: 'active' }],
    notifications: [],
  });
});

describe('onda3 R17-006 · gli avvisi dell’abbonamento sono avvisi di servizio', () => {
  it('«Abbonamento attivo» non è un aggiornamento d’ordine', async () => {
    await handleSellerSubscription({
      id: 'cs_1', mode: 'subscription', customer: 'cus_1', subscription: 'sub_1',
      metadata: { kind: 'seller_subscription', seller_id: 's1' },
    } as never);

    const attivo = avvisi().find((n) => /Abbonamento attivo/.test(String(n.title)));
    expect(attivo, 'l’avviso dell’abbonamento attivo non è stato scritto').toBeTruthy();
    expect(attivo!.category).toBe('system');
  });

  it('«Pagamento abbonamento non riuscito» arriva anche a chi ha spento gli aggiornamenti d’ordine', async () => {
    stato.db.tabelle.profiles![0].stripe_subscription_id = 'sub_1';
    stato.db.tabelle.profiles![0].subscription_status = 'active';
    stato.suStripe.sub_1 = 'past_due';

    await handleInvoicePaymentFailed({ id: 'in_1', customer: 'cus_1', subscription: 'sub_1' } as never);

    const rifiutato = avvisi().find((n) => /non riuscito/.test(String(n.title)));
    expect(rifiutato, 'l’avviso del pagamento rifiutato non è stato scritto').toBeTruthy();
    expect(rifiutato!.category, 'con «Aggiornamenti ordini» spento non arriva sul telefono').toBe('system');
  });

  it('il pagamento rifiutato dell’abbonamento dei servizi', async () => {
    stato.suStripe.sub_servizi = 'past_due';

    expect(await fatturaServiziRifiutata('sub_servizi')).toBe(true);

    const rifiutato = avvisi().find((n) => /non riuscito/.test(String(n.title)));
    expect(rifiutato).toBeTruthy();
    expect(rifiutato!.category).toBe('system');
  });

  it('nessun avviso dell’abbonamento resta nella categoria degli ordini', async () => {
    await handleSellerSubscription({
      id: 'cs_2', mode: 'subscription', customer: 'cus_1', subscription: 'sub_2',
      metadata: { kind: 'seller_subscription', seller_id: 's1' },
    } as never);
    stato.suStripe.sub_servizi = 'past_due';
    await fatturaServiziRifiutata('sub_servizi');

    expect(avvisi().length).toBeGreaterThan(0);
    expect(avvisi().filter((n) => n.category === 'order')).toEqual([]);
  });
});
