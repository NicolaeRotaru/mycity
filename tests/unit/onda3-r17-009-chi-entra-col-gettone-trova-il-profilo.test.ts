/**
 * onda3 R17-009 — OTTO ROTTE DI NEGOZIO E FATTORINO LEGGEVANO IL PROFILO DAL COOKIE INVECE CHE DAL
 * GETTONE: CHI ENTRA SOLO COL GETTONE RICEVEVA «PROFILO NON TROVATO».
 *
 * Il portiere (lib/api/middleware.ts) prova prima il gettone Bearer e costruisce `supaUtente` con quel
 * gettone; il cookie serve solo se il gettone manca. Queste rotte però leggevano profilo, ordine o
 * prodotto con `getServerSupabase()`, che usa SOLO i cookie: chi chiamava col gettone e senza cookie
 * era anonimo per le regole del database, e la riga non si trovava. Adesso leggono con il client che
 * il portiere passa (`supaUtente`), quello di chi ha chiamato, comunque sia entrato.
 *
 * Qui gira il portiere VERO sulla strada del gettone; il client del cookie è quello di un anonimo
 * (le regole per riga non gli mostrano niente), quello col gettone è la persona.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mondo = vi.hoisted(() => ({
  ruolo: 'seller' as string,
  /** Le righe che la persona vede con il suo gettone, tabella per tabella. */
  righe: {} as Record<string, Record<string, unknown>>,
  /** Chi ha letto cosa: «persona:<tabella>» o «cookie:<tabella>». */
  letture: [] as string[],
}));

const IL_FORNO = 'f1700900-0000-4000-8000-000000000001';
const GETTONE = 'gettone-del-forno';

/** Un client finto: la persona trova le sue righe, l'anonimo del cookie non trova niente. */
const clientFinto = vi.hoisted(() => (chi: 'persona' | 'cookie') => ({
  auth: {
    getUser: async (gettone?: string) =>
      gettone === 'gettone-del-forno'
        ? { data: { user: { id: 'f1700900-0000-4000-8000-000000000001', email: 'forno@esempio.it' } }, error: null }
        : { data: { user: null }, error: { message: 'invalid token' } },
  },
  from(tabella: string) {
    mondo.letture.push(`${chi}:${tabella}`);
    const riga = chi === 'persona' ? (mondo.righe[tabella] ?? null) : null;
    const uno = async () =>
      riga ? { data: riga, error: null } : { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } };
    const catena: Record<string, unknown> = {
      single: uno,
      maybeSingle: async () => ({ data: riga, error: null }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: riga ? [riga] : [], error: null }).then(ok),
    };
    for (const f of ['select', 'eq', 'or', 'limit', 'order', 'in', 'is']) catena[f] = () => catena;
    return catena;
  },
}));

vi.mock('@/lib/supabase/anonimo', () => ({
  creaClientAnonimo: (opzioni?: { gettone?: string }) => clientFinto(opzioni?.gettone === GETTONE ? 'persona' : 'cookie'),
}));
vi.mock('@/lib/supabase/server', () => ({
  getCurrentUser: async () => null,
  getServerSupabase: async () => clientFinto('cookie'),
  getAdminSupabase: () => ({
    from: () => {
      const c: Record<string, unknown> = {
        single: async () => ({ data: { id: IL_FORNO, role: mondo.ruolo, is_approved: true }, error: null }),
      };
      for (const f of ['select', 'eq']) c[f] = () => c;
      return c;
    },
  }),
}));
vi.mock('@/lib/rate-limit', () => ({
  rateLimitAsync: async () => ({ allowed: true, retryAfterSec: 0, remaining: 99 }),
  getClientIp: () => '203.0.113.7',
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/funzioni-al-lancio', async (orig) => ({
  ...(await orig<typeof import('@/lib/funzioni-al-lancio')>()),
  ABBONAMENTO_NEGOZI_ACCESO: true,
  // Le sponsorizzate hanno un interruttore loro (separato dall'abbonamento da 50 €).
  SPONSORIZZATE_ACCESE: true,
}));
vi.mock('@/lib/stripe/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/stripe/client')>()),
  isStripeConfigured: () => true,
  createConnectLoginLink: async () => ({ url: 'https://connect.stripe.com/express/login' }),
  createConnectOnboardingLink: async () => ({ url: 'https://connect.stripe.com/setup/e/acct' }),
  getStripe: () => ({
    billingPortal: { sessions: { create: async () => ({ url: 'https://billing.stripe.com/p/session' }) } },
  }),
}));
vi.mock('@/lib/shipping-etichetta/label', () => ({ buildShippingLabel: async () => Buffer.from('%PDF-1.4 finto') }));

import { POST as loginConto } from '@/app/api/stripe/connect/login/route';
import { POST as collegaConto } from '@/app/api/stripe/connect/onboarding/route';
import { POST as statoDelConto } from '@/app/api/stripe/connect/refresh-status/route';
import { POST as collegaContoFattorino } from '@/app/api/stripe/connect/rider-onboarding/route';
import { POST as cassaAbbonamento } from '@/app/api/seller/subscription/checkout/route';
import { POST as portaleAbbonamento } from '@/app/api/seller/subscription/portal/route';
import { POST as cassaSponsorizzata } from '@/app/api/sponsored/checkout/route';
import { GET as etichetta } from '@/app/api/seller/orders/[id]/label/route';

type Rotta = (req: never, ctx: never) => Promise<Response>;

/** Una chiamata col solo gettone, senza cookie: un'app, un'integrazione, una prova automatica. */
async function colGettone(rotta: unknown, metodo: string, percorso: string, corpo?: unknown, params: Record<string, string> = {}) {
  const req = new Request(`http://localhost${percorso}`, {
    method: metodo,
    headers: { authorization: `Bearer ${GETTONE}`, 'content-type': 'application/json' },
    ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
  });
  const r = await (rotta as Rotta)(req as never, { params: Promise.resolve(params) } as never);
  const testo = await r.text();
  return { status: r.status, testo };
}

const NON_TROVATO = /Profilo non trovato|Area riservata ai venditori|Prodotto non valido|Ordine non trovato/;

beforeEach(() => {
  mondo.ruolo = 'seller';
  mondo.righe = {};
  mondo.letture = [];
});

describe('onda3 R17-009 · chi entra col gettone trova il suo profilo', () => {
  it('il collegamento alla dashboard Stripe (login)', async () => {
    mondo.righe.profiles = { stripe_account_id: 'acct_1Forno' };
    const r = await colGettone(loginConto, 'POST', '/api/stripe/connect/login');
    expect(r.testo).not.toMatch(NON_TROVATO);
    expect(r.status).toBe(200);
    expect(mondo.letture).toContain('persona:profiles');
    expect(mondo.letture).not.toContain('cookie:profiles');
  });

  it('il collegamento del conto del negozio (onboarding)', async () => {
    mondo.righe.profiles = { approval_status: 'approved', stripe_account_id: null, store_name: 'Il Forno' };
    const r = await colGettone(collegaConto, 'POST', '/api/stripe/connect/onboarding');
    expect(r.testo).not.toMatch(NON_TROVATO);
    expect(r.status).toBe(200);
  });

  it('lo stato del collegamento (refresh-status)', async () => {
    mondo.righe.profiles = { stripe_account_id: null };
    const r = await colGettone(statoDelConto, 'POST', '/api/stripe/connect/refresh-status');
    expect(r.testo).not.toMatch(NON_TROVATO);
    expect(r.status).toBe(200);
    expect(JSON.parse(r.testo)).toMatchObject({ connected: false });
  });

  it('il collegamento del conto del fattorino (rider-onboarding)', async () => {
    mondo.ruolo = 'rider';
    mondo.righe.profiles = { stripe_account_id: null };
    const r = await colGettone(collegaContoFattorino, 'POST', '/api/stripe/connect/rider-onboarding');
    expect(r.testo).not.toMatch(NON_TROVATO);
    expect(r.status).toBe(200);
  });

  it('il portale dell’abbonamento', async () => {
    mondo.righe.profiles = { stripe_customer_id: 'cus_1Forno', subscription_status: 'active' };
    const r = await colGettone(portaleAbbonamento, 'POST', '/api/seller/subscription/portal');
    expect(r.status).toBe(200);
    expect(JSON.parse(r.testo)).toMatchObject({ url: 'https://billing.stripe.com/p/session' });
  });

  it('la cassa dell’abbonamento legge il profilo del negozio', async () => {
    mondo.righe.profiles = { role: 'seller', is_approved: true, stripe_customer_id: 'cus_1Forno', subscription_status: 'active' };
    const r = await colGettone(cassaAbbonamento, 'POST', '/api/seller/subscription/checkout');
    expect(r.testo, 'il negozio entrato col gettone risulta «non venditore»').not.toMatch(NON_TROVATO);
    // Letto il profilo vero: l'abbonamento c'è già, la cassa non si apre.
    expect(r.status).toBe(400);
    expect(r.testo).toContain('Abbonamento già attivo');
  });

  it('la cassa della sponsorizzazione legge il prodotto del negozio', async () => {
    mondo.righe.products = { id: 'p1', name: 'Pane', seller_id: IL_FORNO, status: 'sold_out' };
    const r = await colGettone(cassaSponsorizzata, 'POST', '/api/sponsored/checkout', {
      productId: '00000000-0000-4000-8000-0000000000a1',
      weeks: 1,
    });
    expect(r.testo, 'il prodotto del negozio entrato col gettone risulta «non valido»').not.toMatch(NON_TROVATO);
    expect(r.status).toBe(400);
    expect(r.testo).toContain('in vendita');
  });

  it('l’etichetta di spedizione legge l’ordine del negozio', async () => {
    mondo.righe.orders = {
      id: '0a170900-1111-4111-8111-000000000001',
      seller_id: IL_FORNO,
      total_price: 12.5,
      payment_method: 'cod',
      delivery_full_name: 'Maria Rossi',
      delivery_address: 'Via Roma 1',
      delivery_zip: '29121',
      delivery_city: 'Piacenza',
      delivery_phone: '3330000000',
      delivery_notes: null,
      delivery_slot: null,
      created_at: '2026-11-28T09:00:00Z',
      pickup_in_store: false,
      profiles: { store_name: 'Il Forno' },
    };
    const r = await colGettone(etichetta, 'GET', '/api/seller/orders/0a170900-1111-4111-8111-000000000001/label', undefined, {
      id: '0a170900-1111-4111-8111-000000000001',
    });
    expect(r.testo).not.toMatch(NON_TROVATO);
    expect(r.status).toBe(200);
    expect(mondo.letture).toContain('persona:orders');
  });
});
