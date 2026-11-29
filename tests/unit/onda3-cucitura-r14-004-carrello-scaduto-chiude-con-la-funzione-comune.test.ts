import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * CUC-R14-004 — il carrello scaduto chiudeva la rivendicazione del benvenuto con una sua copia della
 * chiusura, che lanciava se la scrittura cadeva per strada (rete): il webhook rispondeva 500, Stripe
 * riprovava, il carrello era già EXPIRED e la rivendicazione restava aperta lo stesso. Ora usa la
 * stessa funzione delle due strade che rimborsano (rivendicazione-del-codice.ts), che non lancia.
 */
type Riga = Record<string, unknown>;
const tab: Record<string, Riga[]> = {};
let scritturaRivendicazioneLancia = false;

function from(t: string) {
  const righe = (tab[t] ??= []);
  const filtri: Array<(r: Riga) => boolean> = [];
  let valori: Riga | null = null;
  const q: Record<string, unknown> = {};
  Object.assign(q, {
    select: () => q, limit: () => q,
    eq: (c: string, v: unknown) => (filtri.push((r) => r[c] === v), q),
    is: (c: string, v: unknown) => (filtri.push((r) => (r[c] ?? null) === v), q),
    update: (v: Riga) => ((valori = v), q),
    then: (ok: (x: unknown) => unknown, ko?: (e: unknown) => unknown) => {
      if (t === 'coupon_redemptions' && scritturaRivendicazioneLancia) {
        return Promise.reject(new Error('fetch failed')).then(ok, ko);
      }
      const prese = righe.filter((r) => filtri.every((f) => f(r)));
      if (valori) for (const r of prese) Object.assign(r, valori);
      return Promise.resolve({ data: prese.map((r) => ({ ...r })), error: null }).then(ok, ko);
    },
  });
  return q;
}
const client = { from, rpc: async () => ({ data: true, error: null }) };
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => client }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: vi.fn(async () => {}) }));

const carrello = (): Riga => ({
  id: 'pc_1', status: 'PENDING', coupon_code: 'BENVENUTO5',
  groups: [{ items: [{ productId: 'p1', quantity: 1, variantId: null }] }],
  delivery: { rivendicazione: 'riv_mia' },
});

async function sessioneScaduta() {
  const { handleCheckoutExpired } = await import('@/lib/stripe/webhook/carrello-scaduto');
  return handleCheckoutExpired({ id: 'cs_1', client_reference_id: 'pc_1', metadata: {} } as never);
}

beforeEach(() => {
  for (const k of Object.keys(tab)) delete tab[k];
  scritturaRivendicazioneLancia = false;
  tab.orders = [];
  tab.pending_checkouts = [carrello()];
  tab.coupon_redemptions = [{ id: 'riv_mia', released_at: null }];
});

describe('CUC-R14-004 — il carrello scaduto usa la chiusura comune della rivendicazione', () => {
  it('una scrittura caduta per strada non fa fallire il webhook (il carrello è già EXPIRED, riprovare non serve)', async () => {
    scritturaRivendicazioneLancia = true;
    await expect(sessioneScaduta()).resolves.toBeUndefined();
    expect(tab.pending_checkouts[0].status).toBe('EXPIRED');
  });

  it('nel caso normale la rivendicazione di questo carrello si chiude come prima', async () => {
    await sessioneScaduta();
    expect(tab.coupon_redemptions[0].released_at).not.toBeNull();
  });

  it('il modulo non ha più una sua copia della scrittura su coupon_redemptions', async () => {
    const { readFileSync } = await import('node:fs');
    const sorgente = readFileSync('lib/stripe/webhook/carrello-scaduto.ts', 'utf8');
    expect(sorgente).toContain('chiudiLaRivendicazioneDelCarrello(admin, pending, pid)');
    expect(sorgente).not.toMatch(/from\('coupon_redemptions'\)/);
  });
});
