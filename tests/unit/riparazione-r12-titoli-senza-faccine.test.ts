import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fintoDatabase, type FintoDatabase } from './aiuti/finto-database-dei-pagamenti';

/**
 * R12 — I titoli delle notifiche scritte dal codice del sito non portano faccine (regola dei testi: niente
 * emoji). Il rimborso della fascia persa si prova per comportamento (titolo all'amministrazione e alla
 * cliente); l'ordine fantasma e le richieste di reso, che hanno bisogno di mezzo sito intorno, si provano
 * leggendo i titoli scritti nel file.
 */
const FACCINE = /[\u{1F000}-\u{1FFFF}\u{2190}-\u{21FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

const stato = vi.hoisted(() => ({ db: null as unknown as FintoDatabase, avvisiAdmin: [] as string[] }));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/stripe/client', () => ({ getStripe: () => ({ refunds: { create: async () => ({ id: 're_1' }) } }) }));
vi.mock('@/lib/stripe/webhook/comune', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  notifyAdmins: vi.fn(async (titolo: string) => { stato.avvisiAdmin.push(titolo); }),
  provaAMandare: async (_c: string, _t: unknown, f: () => Promise<unknown>) => { await f(); },
}));

import { rimborsaLaFasciaPersa } from '@/lib/stripe/webhook/fascia-al-pagamento';

beforeEach(() => {
  stato.avvisiAdmin = [];
  stato.db = fintoDatabase({
    orders: [],
    pending_checkouts: [{
      id: 'pc_maria', buyer_id: 'maria', status: 'PENDING', total_cents: 2400, coupon_code: null, delivery: {},
      groups: [{ sellerId: 'pane-quotidiano', items: [{ productId: 'pane-1', quantity: 2 }] }],
    }],
    notifications: [],
  });
});

describe('R12 — fascia persa: i titoli degli avvisi', () => {
  it('l\'avviso all\'amministrazione e quello alla cliente non hanno faccine', async () => {
    const sessione = { id: 'cs_maria', payment_intent: 'pi_maria', amount_total: 2400, customer_email: null, customer_details: null } as never;
    await rimborsaLaFasciaPersa(stato.db.client as never, sessione, 'pc_maria', 'Il negozio è chiuso alle 13:05.',
      { buyerId: 'maria', fascia: 'Oggi · 13:00–16:30' });
    expect(stato.avvisiAdmin).toEqual(['Pagamento rimborsato: fascia non più possibile']);
    const alla = stato.db.tabelle.notifications!.filter((n) => n.user_id === 'maria');
    expect(alla).toHaveLength(1);
    expect(alla[0].title).toBe('Pagamento rimborsato: nessun ordine creato');
    for (const t of [...stato.avvisiAdmin, String(alla[0].title)]) expect(t).not.toMatch(FACCINE);
  });
});

describe('R12 — i titoli scritti nei file', () => {
  const leggi = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
  it('ordine fantasma: il titolo non ha faccine', () => {
    const src = leggi('lib/stripe/webhook/ordini.ts');
    expect(src).toContain("'Ordine fantasma da ripulire a mano'");
    expect(src).not.toMatch(/['"`][^'"`\n]*⚠️?\s*Ordine fantasma/u);
  });
  it('richiesta di reso: titolo al negozio, ripiego e avviso all\'amministrazione non hanno faccine', () => {
    const src = leggi('app/api/returns/create/route.ts');
    const titoli = [...src.matchAll(/['"`]([^'"`\n]*Nuova richiesta di reso[^'"`\n]*)['"`]/g)].map((m) => m[1]);
    expect(titoli).toHaveLength(3);
    for (const t of titoli) expect(t).not.toMatch(FACCINE);
  });
  it('annulla, rifiuta e contanti: nessuna faccina nei titoli delle notifiche', () => {
    for (const p of ['app/api/orders/[id]/cancel/route.ts', 'app/api/seller/orders/[id]/reject/route.ts']) {
      const righe = leggi(p).split('\n').filter((r) => /\b(title|titolo)\s*:/.test(r) || /notifyAdmins\(\s*['"`]/.test(r));
      for (const r of righe) expect(r, `${p}: ${r}`).not.toMatch(FACCINE);
    }
    const cod = leggi('app/api/orders/cod/route.ts').split('\n').filter((r) => /\b(title|titolo)\s*:/.test(r));
    for (const r of cod) expect(r).not.toMatch(FACCINE);
  });
});
