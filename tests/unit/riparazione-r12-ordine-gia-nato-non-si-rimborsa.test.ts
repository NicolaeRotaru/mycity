import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoDatabase, type FintoDatabase } from './aiuti/finto-database-dei-pagamenti';

/**
 * R12 — SE L'ORDINE È GIÀ NATO, IL RIMBORSO AUTOMATICO NON PARTE.
 *
 * Due rimborsi automatici del webhook (carrello scaduto: `pagatoSuCarrelloScaduto`; fascia di
 * consegna non più possibile: `rimborsaLaFasciaPersa`) guardano prima se dalla stessa sessione sono
 * già nati degli ordini, e in quel caso non rimborsano. Le loro prove giravano tutte con zero ordini
 * nel database: tolto il controllo, restavano verdi.
 *
 * Il caso: sabato alle 9:58 Maria paga 24 € di pane. Il primo passaggio del webhook crea l'ordine e
 * muore prima di segnare il carrello COMPLETED; il giro dei carrelli scaduti lo segna EXPIRED; Stripe
 * riconsegna l'avviso. Senza il controllo Maria è rimborsata in automatico, e `charge.refunded`
 * annulla l'ordine che il forno sta preparando (se era già consegnato, la merce è regalata).
 *
 * Qui il finto database applica davvero il filtro sulla sessione: c'è sempre anche l'ordine di
 * un'ALTRA sessione, che non deve fermare il rimborso (controprova).
 */

const stato = vi.hoisted(() => ({
  db: null as unknown as FintoDatabase,
  rimborsi: [] as Array<{ payment_intent: string; chiave: string | undefined }>,
  avvisiAdmin: [] as string[],
}));

const stripeFinto = vi.hoisted(() => ({
  refunds: {
    create: async (p: { payment_intent: string }, o?: { idempotencyKey?: string }) => {
      stato.rimborsi.push({ payment_intent: p.payment_intent, chiave: o?.idempotencyKey });
      return { id: `re_${stato.rimborsi.length}` };
    },
  },
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => stripeFinto,
}));
vi.mock('@/lib/stripe/webhook/comune', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  notifyAdmins: vi.fn(async (titolo: string) => { stato.avvisiAdmin.push(titolo); }),
  provaAMandare: async (_c: string, _t: unknown, f: () => Promise<unknown>) => { await f(); },
}));

import { pagatoSuCarrelloScaduto } from '@/lib/stripe/webhook/pagamento-senza-ordine';
import { rimborsaLaFasciaPersa } from '@/lib/stripe/webhook/fascia-al-pagamento';

const sessione = { id: 'cs_maria', payment_intent: 'pi_maria', amount_total: 2400, customer_email: null, customer_details: null } as never;
const ordineDiUnAltraSessione = { id: 'ordine-altro', stripe_session_id: 'cs_altro', seller_id: 'negozio-x', status: 'NEW' };
const ordineDiMaria = { id: 'ordine-maria', stripe_session_id: 'cs_maria', seller_id: 'pane-quotidiano', status: 'NEW' };

function database(statoCarrello: 'EXPIRED' | 'PENDING', ordini: Array<Record<string, unknown>>) {
  stato.db = fintoDatabase({
    orders: ordini,
    pending_checkouts: [{
      id: 'pc_maria', buyer_id: 'maria', status: statoCarrello, total_cents: 2400, coupon_code: null, delivery: {},
      groups: [{ sellerId: 'pane-quotidiano', items: [{ productId: 'pane-1', quantity: 2 }] }],
    }],
    notifications: [],
  });
}

const campanelleAMaria = () => stato.db.tabelle.notifications!.filter((n) => n.user_id === 'maria');
const statoDelCarrello = () => stato.db.tabelle.pending_checkouts![0].status;

beforeEach(() => {
  stato.rimborsi = [];
  stato.avvisiAdmin = [];
});

describe('carrello scaduto (pagamento-senza-ordine.ts)', () => {
  const scaduto = () =>
    pagatoSuCarrelloScaduto(stato.db.client as never, stripeFinto as never, sessione,
      { id: 'pc_maria', buyer_id: 'maria', status: 'EXPIRED', total_cents: 2400 }, 'pc_maria');

  it('l ordine di quella sessione è già nato: nessun rimborso, e gli amministratori lo guardano a mano', async () => {
    database('EXPIRED', [ordineDiUnAltraSessione, ordineDiMaria]);
    await scaduto();
    expect(stato.rimborsi, 'Maria rimborsata mentre il forno prepara il suo ordine').toEqual([]);
    expect(stato.avvisiAdmin).toEqual(['Carrello scaduto con ordini gia creati']);
    expect(campanelleAMaria(), 'a Maria «ti abbiamo rimborsato»').toEqual([]);
  });

  it('controprova: nessun ordine di quella sessione (solo di un altra): il rimborso parte', async () => {
    database('EXPIRED', [ordineDiUnAltraSessione]);
    await scaduto();
    expect(stato.rimborsi).toEqual([{ payment_intent: 'pi_maria', chiave: 'refund_scaduto_pc_maria' }]);
    expect(stato.avvisiAdmin).toEqual(['Pagamento su carrello scaduto']);
    expect(campanelleAMaria()).toHaveLength(1);
  });
});

describe('fascia di consegna non più possibile (fascia-al-pagamento.ts)', () => {
  const persa = () =>
    rimborsaLaFasciaPersa(stato.db.client as never, sessione, 'pc_maria', 'Il negozio è chiuso alle 13:05.',
      { buyerId: 'maria', fascia: 'Oggi · 13:00–16:30' });

  it('l ordine di quella sessione è già nato: nessun rimborso, il carrello resta e il gestore prosegue', async () => {
    database('PENDING', [ordineDiUnAltraSessione, ordineDiMaria]);
    await expect(persa(), 'false = non rimborsato, il gestore va avanti').resolves.toBe(false);
    expect(stato.rimborsi, 'Maria rimborsata mentre il forno prepara il suo ordine').toEqual([]);
    expect(statoDelCarrello()).toBe('PENDING');
    expect(stato.db.rpc.map((r) => r.nome), 'merce rimessa in vendita mentre è nell ordine').toEqual([]);
    expect(campanelleAMaria()).toEqual([]);
    expect(stato.avvisiAdmin, 'gli amministratori lo guardano a mano').toEqual(['Fascia persa dopo il pagamento, con ordini già creati']);
  });

  it('controprova: nessun ordine di quella sessione (solo di un altra): il rimborso parte e il carrello si chiude', async () => {
    database('PENDING', [ordineDiUnAltraSessione]);
    await expect(persa()).resolves.toBe(true);
    expect(stato.rimborsi).toEqual([{ payment_intent: 'pi_maria', chiave: 'refund_fascia_pc_maria' }]);
    expect(statoDelCarrello()).toBe('CANCELED');
    expect(campanelleAMaria()).toHaveLength(1);
    expect(stato.avvisiAdmin).toEqual(['⚠️ Pagamento rimborsato: fascia non più possibile']);
  });
});
