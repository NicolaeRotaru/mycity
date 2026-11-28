import { describe, it, expect, vi, beforeEach } from 'vitest';
import type Stripe from 'stripe';
import { fintoDatabase, type FintoDatabase } from './aiuti/finto-database-dei-pagamenti';

/**
 * Onda 3, R14-004 — Quando un pagamento viene rimborsato perché l'importo (quadratura) o la fascia non
 * tornano, il codice di benvenuto torna disponibile E la sua rivendicazione si chiude.
 *
 * Il caso: Giulia paga con BENVENUTO, il webhook trova l'incasso diverso dal preventivo (o la fascia
 * ormai passata), rimborsa e chiude il carrello. `release_coupon` rimetteva l'uso nel contatore, ma la
 * rivendicazione di Giulia (`coupon_redemptions.released_at` vuoto, migrazione 361) restava aperta:
 * riprovando subito la cassa le diceva che il benvenuto era già in uso, per il resto dei due minuti.
 * Il carrello scaduto la chiude già (R08-002); queste due strade no.
 */

const stato: { db: FintoDatabase } = { db: fintoDatabase() };

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({ refunds: { create: vi.fn(async () => ({ id: 're_fascia' })) } }),
}));
vi.mock('@/lib/stripe/webhook/comune', async (originale) => ({
  ...(await originale<typeof import('@/lib/stripe/webhook/comune')>()),
  notifyAdmins: vi.fn(async () => 'mandato'),
}));

import { chiudiIlCarrelloPerQuadratura } from '@/lib/stripe/webhook/quadratura';
import { rimborsaLaFasciaPersa } from '@/lib/stripe/webhook/fascia-al-pagamento';

const rivendicazione = (id: string) => stato.db.tabelle.coupon_redemptions!.find((r) => r.id === id)!;

beforeEach(() => {
  stato.db = fintoDatabase({
    pending_checkouts: [
      {
        id: 'pc-1', status: 'PENDING', coupon_code: 'BENVENUTO', buyer_id: 'giulia',
        groups: [{ items: [{ productId: 'p1', quantity: 1 }] }],
        delivery: { rivendicazione: 'red-giulia' },
      },
    ],
    coupon_redemptions: [
      { id: 'red-giulia', user_id: 'giulia', code: 'BENVENUTO', released_at: null },
      { id: 'red-altro', user_id: 'giulia', code: 'BENVENUTO', released_at: null },
    ],
    orders: [],
    notifications: [],
    profiles: [{ id: 'admin1', role: 'admin' }],
  });
});

describe('onda 3 · R14-004 — il codice restituito chiude anche la rivendicazione del carrello', () => {
  it('IL CASO CHE ROMPEVA — carrello chiuso per quadratura: codice restituito e rivendicazione di questo carrello chiusa', async () => {
    await chiudiIlCarrelloPerQuadratura(stato.db.client as never, 'pc-1');

    expect(stato.db.rpc.map((r) => r.nome)).toContain('release_coupon');
    expect(rivendicazione('red-giulia').released_at, 'la rivendicazione resta aperta: il benvenuto resta bloccato').not.toBeNull();
    expect(rivendicazione('red-altro').released_at, 'si chiude solo quella di questo carrello').toBeNull();
  });

  it('IL CASO CHE ROMPEVA — fascia non più possibile al pagamento: codice restituito e rivendicazione chiusa', async () => {
    const session = { id: 'cs_1', payment_intent: 'pi_1', amount_total: 2500 } as unknown as Stripe.Checkout.Session;
    const rimborsato = await rimborsaLaFasciaPersa(stato.db.client as never, session, 'pc-1', 'fascia passata', {
      buyerId: 'giulia',
      fascia: 'Oggi · 13:00–16:30',
    });

    expect(rimborsato).toBe(true);
    expect(stato.db.rpc.map((r) => r.nome)).toContain('release_coupon');
    expect(rivendicazione('red-giulia').released_at, 'la rivendicazione resta aperta: il benvenuto resta bloccato').not.toBeNull();
    expect(rivendicazione('red-altro').released_at).toBeNull();
  });

  it('controprova: se il codice non torna (release_coupon rifiutata) la rivendicazione resta com era', async () => {
    stato.db.rispostaRpc = (nome) => (nome === 'release_coupon' ? { data: null, error: { message: 'rifiutata' } } : { data: null, error: null });
    await chiudiIlCarrelloPerQuadratura(stato.db.client as never, 'pc-1');
    expect(rivendicazione('red-giulia').released_at).toBeNull();
  });

  it('controprova: Stripe che riconsegna l evento non rifà niente (il carrello non è più in attesa)', async () => {
    await chiudiIlCarrelloPerQuadratura(stato.db.client as never, 'pc-1');
    const chiusaIl = rivendicazione('red-giulia').released_at;
    await chiudiIlCarrelloPerQuadratura(stato.db.client as never, 'pc-1');
    expect(stato.db.rpc.filter((r) => r.nome === 'release_coupon')).toHaveLength(1);
    expect(rivendicazione('red-giulia').released_at).toBe(chiusaIl);
  });
});
