import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { creaLibro, creaStripe, ordineConCarta, DIECI_MINUTI, type Libro, type StripeFinto } from './aiuti/riparazione-r17-libro-dei-rimborsi-finto';

/**
 * Onda 3, R14-018 — Un rimborso ripreso dopo un tentativo morto manda «rimborso emesso» al cliente.
 *
 * Il negozio approva il reso di Anna con il rimborso da 30 € sulla carta: Stripe rimborsa, l'ordine lo
 * conta, e il tentativo muore prima dell'email (che sta in fondo a `refundOrder`). Il negozio chiude il
 * reso coi passi normali: `refundOrder` riconosce il rimborso della chiave già uscito e già contato, e
 * usciva presto, senza email, anche con `notifyBuyer`. Anna non sapeva che i soldi erano tornati.
 * L'email adesso parte, con la chiave del rimborso: se il primo tentativo l'aveva già mandata, Resend
 * riconosce la chiave e non la rispedisce.
 */

const stato: { libro: Libro; stripe: StripeFinto } = { libro: creaLibro({}), stripe: creaStripe() };
const posta = vi.hoisted(() => ({ inviate: [] as Array<Record<string, unknown>> }));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({
  sendEmail: vi.fn(async (m: Record<string, unknown>) => {
    posta.inviate.push(m);
    return { ok: true, id: `msg-${posta.inviate.length}` };
  }),
}));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.libro.client }));
vi.mock('@/lib/stripe/client', () => ({ isStripeConfigured: () => true, getStripe: () => stato.stripe.client() }));

import { refundOrder } from '@/lib/stripe/payout';

const ordine = () => stato.libro.db.tabelle.orders!.find((r) => r.id === 'o1')!;
const resoRimborsato = () =>
  refundOrder({ orderId: 'o1', amountCents: 3000, reason: 'reso', metadata: { return_id: 'r1' }, idempotencyKey: 'return_r1', notifyBuyer: true });
const allaCliente = () => posta.inviate.filter((m) => m.to === 'anna@esempio.it');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-20T10:00:00.000Z'));
  posta.inviate = [];
  stato.stripe = creaStripe();
  stato.libro = creaLibro({
    orders: [ordineConCarta({ user_id: 'anna', total_price: 30, gross_total_cents: 3000, seller_payout_cents: 2700 })],
    profiles: [{ id: 'admin1', role: 'admin' }],
    notifications: [],
  });
});
afterEach(() => vi.useRealTimers());

describe('onda 3 · R14-018 — la ripresa del rimborso manda «rimborso emesso»', () => {
  it('IL CASO CHE ROMPEVA — il tentativo di prima è morto dopo i soldi e prima dell email: la ripresa la manda', async () => {
    // Quello che ha lasciato il tentativo morto: rimborso uscito su Stripe, prenotazione nel libro,
    // ordine rimborsato, quota del negozio stornata; nessuna email.
    stato.stripe.suStripe.push({
      id: 're_1', amount: 3000, status: 'succeeded', chiave: 'return_r1',
      metadata: { order_id: 'o1', return_id: 'r1', chiave_rimborso: 'return_r1', libro_dei_rimborsi: 'chiave' },
    });
    stato.libro.prenotazioni.push({ order_id: 'o1', chiave: 'return_r1', centesimi: 3000, preso_il: Date.now() - 2 * DIECI_MINUTI });
    Object.assign(ordine(), {
      refunded_amount_cents: 3000, payment_status: 'REFUNDED', payout_status: 'REVERSED',
      stripe_refund_id: 're_1', seller_payout_reversed_cents: 2700,
    });

    const esito = await resoRimborsato();

    expect(esito.refundId).toBe('re_1');
    expect(stato.stripe.creati, 'la ripresa non deve rifare il rimborso').toEqual([]);
    expect(allaCliente(), 'la cliente non riceve «rimborso emesso»').toHaveLength(1);
    expect(allaCliente()[0].idempotencyKey).toBe('rimborso-emesso:o1:re_1');
  });

  it('il rimborso fatto in una volta usa la stessa chiave: la ripresa dopo un guasto non fa arrivare due email', async () => {
    await resoRimborsato();
    expect(allaCliente()).toHaveLength(1);
    expect(allaCliente()[0].idempotencyKey).toBe('rimborso-emesso:o1:re_1');
    // La scrittura sul reso cade e il negozio riprova: l'email ripartita ha la stessa chiave, e Resend
    // (con la stessa chiave entro 24 ore) non la rispedisce.
    await resoRimborsato();
    expect(new Set(allaCliente().map((m) => m.idempotencyKey))).toEqual(new Set(['rimborso-emesso:o1:re_1']));
  });

  it('controprova: senza notifyBuyer la ripresa non manda niente', async () => {
    stato.stripe.suStripe.push({
      id: 're_1', amount: 3000, status: 'succeeded', chiave: 'return_r1',
      metadata: { order_id: 'o1', return_id: 'r1', chiave_rimborso: 'return_r1', libro_dei_rimborsi: 'chiave' },
    });
    stato.libro.prenotazioni.push({ order_id: 'o1', chiave: 'return_r1', centesimi: 3000, preso_il: Date.now() - 2 * DIECI_MINUTI });
    Object.assign(ordine(), { refunded_amount_cents: 3000, payment_status: 'REFUNDED', stripe_refund_id: 're_1' });
    await refundOrder({ orderId: 'o1', amountCents: 3000, reason: 'reso', metadata: { return_id: 'r1' }, idempotencyKey: 'return_r1' });
    expect(allaCliente()).toHaveLength(0);
  });
});
