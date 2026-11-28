import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 28/11/2026 (onda 3, R18-005, collaudo 3) — IL GIRO DEGLI ORDINI SCADUTI NON RIMETTE IN CODA UN ORDINE LA
 * CUI MERCE È GIÀ TORNATA IN VENDITA.
 *
 * Il giro annulla l'ordine pagato con la carta che il negozio non ha accettato in tempo, poi chiede il
 * rimborso; se il rimborso cade, lo rimetteva in coda (NEW) guardando solo che fosse ancora CANCELED.
 * Ma se intanto la sua merce è tornata in vendita (rimessa da `refundOrder` prima di cadere, o da
 * un'altra strada) l'ordine rientrava vivo col segno `stock_restored_at` già messo: il negozio lo
 * accettava, il fattorino lo consegnava, e in vetrina restava un pezzo fantasma. Adesso la condizione
 * sta nella stessa scrittura, e l'ordine resta annullato con l'avviso agli amministratori, come fa
 * l'annullo (lib/ordini/annulla.ts). Il database finto applica davvero filtri e scritture.
 */
const refundOrder = vi.fn(async (_a: { orderId: string; amountCents: number }) => ({ refundId: 're_1' }));
vi.mock('@/lib/stripe/payout', () => ({ refundOrder: (a: { orderId: string; amountCents: number }) => refundOrder(a) }));
vi.mock('@/lib/stripe/client', async (orig) => ({ ...(await orig<object>()), isStripeConfigured: () => true }));
vi.mock('@/lib/stripe/rimborsi-da-dividere', () => ({ ilCarrelloAspettaLaDivisione: async () => false }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: vi.fn(async () => undefined) }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/api/middleware', () => ({ withCronAuth: (h: unknown) => h }));
let db: ReturnType<typeof finto>;
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => db }));

import { finto, carrello } from './carrello-finto';
import { notifyAdmins } from '@/lib/stripe/webhook/comune';

const scaduto = '2026-10-20T08:00:00Z';
const avvisi = () => vi.mocked(notifyAdmins).mock.calls.map((c) => `${c[0]} ${c[1]}`);
async function giro(): Promise<Record<string, unknown>> {
  const { POST } = await import('@/app/api/cron/expire-stale-orders/route');
  return (await (POST as unknown as () => Promise<Response>)()).json();
}
const riga = () => db.tabelle.orders[0] as Record<string, unknown>;

beforeEach(() => {
  refundOrder.mockReset();
  vi.mocked(notifyAdmins).mockClear();
  db = finto({ orders: carrello(['pane'], [1500], 'card', { creati: [scaduto] }) });
  db.rpc = (async () => ({ data: null, error: null })) as never;
});

describe('R18-005 · il giro degli scaduti e la merce già tornata in vendita', () => {
  it('rimborso caduto dopo che la merce è tornata in vendita: l ordine resta annullato e gli amministratori lo sanno', async () => {
    refundOrder.mockImplementationOnce(async () => {
      // Mentre Stripe risponde, la merce di quest'ordine torna sugli scaffali (il segno della 160).
      riga().stock_restored_at = '2026-11-28T10:00:00Z';
      throw new Error('stripe 503');
    });
    const j = await giro();
    expect(riga().delivery_status, 'rimesso in coda con la merce già in vendita: si venderebbe due volte').toBe('CANCELED');
    expect(avvisi().some((a) => /NON rimborsato/.test(a) && /merce è già tornata in vendita/.test(a))).toBe(true);
    expect(j.daChiudereAMano).toBe(1);
  });

  it('controprova: rimborso caduto con la merce non ancora in vendita → l ordine torna in coda, come prima', async () => {
    refundOrder.mockImplementationOnce(async () => { throw new Error('stripe 503'); });
    const j = await giro();
    expect(riga().delivery_status).toBe('NEW');
    expect(riga().canceled_at).toBeNull();
    expect(j.daChiudereAMano ?? 0).toBe(0);
  });
});
