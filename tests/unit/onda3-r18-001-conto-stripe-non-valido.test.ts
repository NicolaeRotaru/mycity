import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fintoDatabase, type FintoDatabase, type Riga } from './aiuti/finto-database-dei-pagamenti';

/**
 * 28/11/2026 (onda 3, R18-001) — UN CONTO STRIPE CHE NON ESISTE PIÙ NON FA RITENTARE IL BONIFICO OGNI 15 MINUTI.
 *
 * Un collaudo con le chiavi di prova lascia sul profilo di Pane Quotidiano un conto di prova con i
 * versamenti attivi. Con le chiavi vere quel conto non esiste: ogni ordine consegnato (22,50 € di netto)
 * tentava il bonifico, Stripe rispondeva «No such destination», l'ordine tornava HELD e il giro ci
 * riprovava ogni 15 minuti; «Aggiorna stato» rispondeva 500 «Errore Stripe» e il forno leggeva
 * «collegato». Adesso: l'ordine aspetta in PENDING_SELLER_ONBOARDING, i flag del profilo si spengono
 * (il negozio rivede «Collega Stripe»), e «Aggiorna stato» dice «non collegato». Mai con una chiave di
 * prova (il freno di R05-009): lì i flag non si toccano. Nessun soldo esce in nessun caso.
 */

const stato: { db: FintoDatabase; bonifici: number; errore: unknown; conto: 'esiste' | 'sconosciuto' } = {
  db: fintoDatabase({}),
  bonifici: 0,
  errore: null,
  conto: 'sconosciuto',
};

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({
    transfers: {
      create: async () => {
        if (stato.errore) throw stato.errore;
        stato.bonifici += 1;
        return { id: `tr_${stato.bonifici}` };
      },
      list: async () => ({ data: [] }),
    },
    accounts: {
      retrieve: async (id: string) => {
        if (stato.conto === 'sconosciuto') {
          throw Object.assign(new Error(`No such account: '${id}'`), { code: 'resource_missing', statusCode: 404 });
        }
        return { id, charges_enabled: true, payouts_enabled: true, details_submitted: true, requirements: {} };
      },
    },
  }),
}));
vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit: (_o: unknown, h: (c: Record<string, unknown>) => unknown) => async () =>
    h({ user: { id: 'negozio1' }, supaUtente: stato.db.client }),
}));

import { releaseOrderPayout } from '@/lib/stripe/payout';
import { POST as aggiornaStato } from '@/app/api/stripe/connect/refresh-status/route';

const ordine = () => stato.db.tabelle.orders!.find((r) => r.id === 'o1')!;
const negozio = () => stato.db.tabelle.profiles!.find((r) => r.id === 'negozio1')!;
const nessunaDestinazione = () =>
  Object.assign(new Error("No such destination: 'acct_di_prova'"), { type: 'StripeInvalidRequestError', code: 'resource_missing', param: 'destination', statusCode: 400 });

function ordineConsegnato(extra: Riga = {}): Riga {
  return {
    id: 'o1', seller_id: 'negozio1', payout_status: 'HELD', seller_payout_cents: 2250, seller_payout_reversed_cents: 0,
    payout_tentativo: 0, payout_claimed_at: null, stripe_charge_id: 'ch_1', stripe_transfer_group: 'order_o1',
    stripe_transfer_id: null, delivery_status: 'DELIVERED', payment_method: 'card', delivered_at: '2026-11-15T08:00:00.000Z',
    ...extra,
  };
}

beforeEach(() => {
  stato.bonifici = 0;
  stato.errore = null;
  stato.conto = 'sconosciuto';
  stato.db = fintoDatabase({
    orders: [ordineConsegnato()],
    profiles: [{
      id: 'negozio1', stripe_account_id: 'acct_di_prova',
      stripe_charges_enabled: true, stripe_payouts_enabled: true, stripe_details_submitted: true,
    }],
  });
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_finta');
});
afterEach(() => vi.unstubAllEnvs());

describe('R18-001 · il bonifico verso un conto che Stripe non conosce', () => {
  it('chiavi vere: «No such destination» → PENDING_SELLER_ONBOARDING, flag spenti, niente giro infinito', async () => {
    stato.errore = nessunaDestinazione();
    const esito = await releaseOrderPayout('o1');

    expect(esito).toMatchObject({ ok: false, code: 'SELLER_NOT_READY' });
    expect(ordine().payout_status, 'rimesso HELD: il giro lo ritenta ogni 15 minuti').toBe('PENDING_SELLER_ONBOARDING');
    expect(negozio()).toMatchObject({ stripe_account_id: 'acct_di_prova', stripe_payouts_enabled: false, stripe_charges_enabled: false });
    expect(stato.bonifici).toBe(0);

    // Il giro dopo: il negozio non è pronto, nessun tentativo verso Stripe.
    stato.errore = null;
    expect(await releaseOrderPayout('o1')).toMatchObject({ ok: false, code: 'SELLER_NOT_READY' });
    expect(stato.bonifici).toBe(0);
  });

  it('chiave di prova: l ordine aspetta, ma i flag di un conto forse vero non si toccano', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_finta');
    stato.errore = nessunaDestinazione();
    await releaseOrderPayout('o1');
    expect(ordine().payout_status).toBe('PENDING_SELLER_ONBOARDING');
    expect(negozio().stripe_payouts_enabled).toBe(true);
  });

  it('un guasto qualunque (Stripe giù) resta un guasto da ritentare: HELD e flag intatti, come prima', async () => {
    stato.errore = Object.assign(new Error('An error occurred with our connection to Stripe'), { type: 'StripeConnectionError' });
    await releaseOrderPayout('o1');
    expect(ordine().payout_status).toBe('HELD');
    expect(negozio().stripe_payouts_enabled).toBe(true);
  });

  it('«No such charge» sull addebito di partenza non è un conto sbagliato', async () => {
    stato.errore = Object.assign(new Error("No such charge: 'ch_1'"), { code: 'resource_missing', param: 'source_transaction' });
    await releaseOrderPayout('o1');
    expect(ordine().payout_status).toBe('HELD');
    expect(negozio().stripe_payouts_enabled).toBe(true);
  });
});

describe('R18-001 · «Aggiorna stato» su un conto che Stripe non conosce', () => {
  const chiama = async () => {
    const r = await (aggiornaStato as unknown as () => Promise<Response>)();
    return { status: r.status, corpo: (await r.json()) as Record<string, unknown> };
  };

  it('chiavi vere: niente 500 «Errore Stripe», risponde «non collegato» e spegne i flag', async () => {
    const r = await chiama();
    expect(r.status).toBe(200);
    expect(r.corpo).toMatchObject({ connected: false, payouts_enabled: false, conto_non_valido: true });
    expect(String(r.corpo.messaggio)).toMatch(/Collega Stripe/);
    expect(negozio()).toMatchObject({ stripe_payouts_enabled: false, stripe_account_id: 'acct_di_prova' });
  });

  it('chiave di prova: la frase di R05-009 (409) e i flag restano', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_finta');
    const r = await chiama();
    expect(r.status).toBe(409);
    expect(negozio().stripe_payouts_enabled).toBe(true);
  });

  it('controprova: un conto che esiste si legge come prima', async () => {
    stato.conto = 'esiste';
    const r = await chiama();
    expect(r.status).toBe(200);
    expect(r.corpo).toMatchObject({ connected: true, payouts_enabled: true });
  });
});
