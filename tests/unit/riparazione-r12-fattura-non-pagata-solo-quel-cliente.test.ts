import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoDatabase, type FintoDatabase } from './aiuti/finto-database-dei-pagamenti';

/**
 * R12 — LA FATTURA RIFIUTATA DI UN NEGOZIO TOCCA SOLO QUEL NEGOZIO.
 *
 * `handleInvoicePaymentFailed` segna «in ritardo» e manda la campanella «Pagamento abbonamento non
 * riuscito» a ogni profilo che l'aggiornamento restituisce. A delimitarlo c'è solo il filtro sul
 * cliente Stripe (`.eq('stripe_customer_id', …)`). Le prove degli abbonamenti giravano con un solo
 * profilo nel database: togliendo il filtro restavano verdi, mentre nel sito vero la fattura da 50 €
 * di un negozio metteva «in ritardo» e avvisava TUTTI i profili (negozi, clienti, fattorini).
 *
 * Qui il finto database ha più profili e applica davvero i filtri sulle righe: la fattura del negozio
 * A deve cambiare e avvisare solo A, e quella di B solo B.
 */

const stato = vi.hoisted(() => ({
  db: null as unknown as FintoDatabase,
  /** Com'è ogni abbonamento su Stripe adesso. */
  suStripe: {} as Record<string, string>,
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => ({
    subscriptions: {
      retrieve: async (id: string) => ({ id, status: stato.suStripe[id] ?? 'active', current_period_end: 1_800_000_000 }),
    },
  }),
}));

import { handleInvoicePaymentFailed } from '@/lib/stripe/webhook/abbonamenti';

const NEGOZI = {
  A: { id: 'negozio-a', cliente: 'cus_A', abbonamento: 'sub_A' },
  B: { id: 'negozio-b', cliente: 'cus_B', abbonamento: 'sub_B' },
} as const;

beforeEach(() => {
  stato.db = fintoDatabase({
    profiles: [
      { id: 'negozio-a', role: 'seller', stripe_customer_id: 'cus_A', stripe_subscription_id: 'sub_A', subscription_status: 'active' },
      { id: 'negozio-b', role: 'seller', stripe_customer_id: 'cus_B', stripe_subscription_id: 'sub_B', subscription_status: 'active' },
      { id: 'cliente-1', role: 'buyer', stripe_customer_id: null, stripe_subscription_id: null, subscription_status: null },
      { id: 'fattorino-1', role: 'rider', stripe_customer_id: null, stripe_subscription_id: null, subscription_status: null },
    ],
    notifications: [],
    abbonamenti_servizi: [],
  });
  stato.suStripe = { sub_A: 'active', sub_B: 'active' };
});

const statoDi = (id: string) => stato.db.tabelle.profiles!.find((r) => r.id === id)!.subscription_status;
const avvisiNonRiuscito = () =>
  stato.db.tabelle.notifications!.filter((n) => n.title === 'Pagamento abbonamento non riuscito').map((n) => n.user_id);

describe('fattura dell abbonamento rifiutata: solo il negozio di quel cliente Stripe', () => {
  for (const [chi, altro] of [['A', 'B'], ['B', 'A']] as const) {
    for (const [come, fattura] of [
      ['con l abbonamento sulla fattura', { subscription: NEGOZI[chi].abbonamento }],
      ['senza l abbonamento sulla fattura (si cerca quello del negozio)', {}],
    ] as const) {
      it(`fattura di ${chi} ${come}: «in ritardo» e avviso solo a ${chi}`, async () => {
        stato.suStripe[NEGOZI[chi].abbonamento] = 'past_due';

        await handleInvoicePaymentFailed({ id: `in_${chi}`, customer: NEGOZI[chi].cliente, ...fattura } as never);

        expect(statoDi(NEGOZI[chi].id), 'il negozio della fattura rifiutata').toBe('past_due');
        expect(statoDi(NEGOZI[altro].id), `il negozio ${altro} ha pagato: non è «in ritardo»`).toBe('active');
        expect(statoDi('cliente-1'), 'un cliente non ha abbonamenti').toBeNull();
        expect(statoDi('fattorino-1'), 'un fattorino non ha abbonamenti').toBeNull();

        expect(avvisiNonRiuscito(), '«aggiorna il metodo di pagamento» solo a chi non ha pagato').toEqual([NEGOZI[chi].id]);

        const scrittureSuiProfili = stato.db.scritture.filter((s) => s.tabella === 'profiles' && s.operazione === 'update');
        expect(scrittureSuiProfili.map((s) => s.righe), 'una sola riga dei profili cambiata').toEqual([1]);
      });
    }
  }

  it('controprova: un cliente Stripe che non è di nessun negozio non cambia e non avvisa nessuno', async () => {
    await handleInvoicePaymentFailed({ id: 'in_x', customer: 'cus_sconosciuto' } as never);
    expect(stato.db.tabelle.profiles!.map((r) => r.subscription_status)).toEqual(['active', 'active', null, null]);
    expect(avvisiNonRiuscito()).toEqual([]);
  });
});
