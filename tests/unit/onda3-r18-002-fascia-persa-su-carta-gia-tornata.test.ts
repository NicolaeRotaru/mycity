import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 28/11/2026 (onda 3, R18-002) — IL RIMBORSO DELLA FASCIA PERSA SU UNA CARTA GIÀ RIMBORSATA O CONTESTATA.
 *
 * Il carrello scaduto e la quadratura trattano già «carta già rimborsata» e «carta contestata» come
 * esiti (pagamento-senza-ordine.ts, R13-014/015). Il terzo rimborso automatico del webhook, quello della
 * fascia che non si può più servire, no: Nicola rimborsa dal cruscotto mentre il gestore è in errore,
 * al ritorno dell'evento `refunds.create` viene rifiutato, il gestore lancia e Stripe ripete l'avviso
 * per tre giorni. Nessun ordine nasceva, ma restavano ritentativi e rumore, e gli amministratori non
 * sapevano niente. Adesso: il carrello si chiude, gli amministratori leggono com'è andata, una volta,
 * e il cliente non legge «ti abbiamo rimborsato» per un rimborso che non abbiamo fatto noi.
 */

const reg = vi.hoisted(() => ({
  errore: null as unknown,
  rimborsi: 0,
  avvisi: [] as Array<{ titolo: string; corpo: string }>,
  campanelle: [] as Array<Record<string, unknown>>,
  email: 0,
  carrello: 'PENDING',
  rpc: [] as string[],
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => { reg.email += 1; return { ok: true }; }) }));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => ({
    refunds: {
      create: async () => {
        if (reg.errore) throw reg.errore;
        reg.rimborsi += 1;
        return { id: 're_1' };
      },
    },
  }),
}));
vi.mock('@/lib/stripe/webhook/comune', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  notifyAdmins: vi.fn(async (titolo: string, corpo: string) => { reg.avvisi.push({ titolo, corpo }); }),
  provaAMandare: async (_c: string, _t: unknown, f: () => Promise<unknown>) => { await f(); },
}));

import { rimborsaLaFasciaPersa } from '@/lib/stripe/webhook/fascia-al-pagamento';

function admin() {
  const q = (tabella: string) => {
    const s: Record<string, unknown> = {};
    let op = 'select';
    for (const k of ['eq', 'neq', 'is', 'in']) s[k] = () => s;
    s.select = () => s;
    s.update = (v: Record<string, unknown>) => {
      op = 'update';
      if (tabella === 'pending_checkouts' && reg.carrello === 'PENDING') reg.carrello = String(v.status);
      return s;
    };
    s.insert = async (r: Record<string, unknown>) => {
      if (tabella === 'notifications') reg.campanelle.push(r);
      return { error: null };
    };
    s.then = (ok: (x: unknown) => unknown) => {
      const data = tabella === 'orders'
        ? []
        : tabella === 'pending_checkouts' && op === 'update'
          ? [{ id: 'pc_1', groups: [{ items: [{ productId: 'p1', quantity: 1 }] }], coupon_code: null, delivery: {} }]
          : null;
      return Promise.resolve({ data, error: null }).then(ok);
    };
    return s;
  };
  return { from: q, rpc: async (nome: string) => { reg.rpc.push(nome); return { data: null, error: null }; } };
}

const sessione = { id: 'cs_1', payment_intent: 'pi_1', amount_total: 1800, customer_email: 'maria@esempio.it', customer_details: null } as never;
const persa = () =>
  rimborsaLaFasciaPersa(admin() as never, sessione, 'pc_1', 'Il negozio è chiuso alle 13:05.', { buyerId: 'buyer-1', fascia: 'Oggi · 13:00–16:30' });

beforeEach(() => {
  reg.errore = null;
  reg.rimborsi = 0;
  reg.avvisi = [];
  reg.campanelle = [];
  reg.email = 0;
  reg.carrello = 'PENDING';
  reg.rpc = [];
});

describe('R18-002 · fascia persa su una carta già tornata', () => {
  it.each([
    ['charge_already_refunded', /già rimborsata per intero/],
    ['charge_disputed', /contestata in banca/],
  ])('%s: niente eccezione (Stripe non ripete), carrello chiuso, merce di nuovo in vendita, avviso agli amministratori', async (codice, frase) => {
    reg.errore = Object.assign(new Error('rifiutato'), { type: 'StripeInvalidRequestError', code: codice });
    await expect(persa()).resolves.toBe(true);
    expect(reg.carrello).toBe('CANCELED');
    expect(reg.rpc).toContain('restore_stock');
    expect(reg.avvisi).toHaveLength(1);
    expect(reg.avvisi[0].corpo).toMatch(frase);
    expect(reg.campanelle, 'al cliente «ti abbiamo rimborsato» per un rimborso non fatto da noi').toEqual([]);
    expect(reg.email).toBe(0);
  });

  it('un guasto vero di Stripe resta da ritentare: si lancia, e il carrello non si chiude', async () => {
    reg.errore = Object.assign(new Error('Stripe giù'), { type: 'StripeConnectionError' });
    await expect(persa()).rejects.toThrow('Stripe giù');
    expect(reg.carrello).toBe('PENDING');
    expect(reg.avvisi).toEqual([]);
  });

  it('controprova: rimborso fatto adesso → il cliente lo sa, gli amministratori leggono «Rimborsato in automatico»', async () => {
    await expect(persa()).resolves.toBe(true);
    expect(reg.rimborsi).toBe(1);
    expect(reg.campanelle).toHaveLength(1);
    expect(reg.avvisi[0].corpo).toMatch(/Rimborsato in automatico/);
  });
});
