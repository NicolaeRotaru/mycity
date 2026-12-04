import { describe, it, expect, vi, beforeEach } from 'vitest';
import type Stripe from 'stripe';
import { formatPriceFromCents } from '@/lib/format';

/**
 * R11-001 — Carrello pagato con carta: Pane Quotidiano 30 € più la salumeria 20 €, un solo
 * pagamento da 50 €. Il Pane Quotidiano rifiuta l'ordine e il sito rimborsa i 30 €. Il cliente
 * contesta in banca i 20 € rimasti: la banca li toglie tutti a MyCity.
 *
 * All'apertura la parte contestata si contava sul lordo PIENO (20 / 50 = 0,4): alla salumeria
 * (netto 18 €) si riprendevano 7,20 € e al fattorino il 40% del compenso. Alla chiusura persa,
 * l'ordine stornato solo in parte non compariva nell'avviso: nessuno lo sapeva.
 */

type Riga = Record<string, unknown> & { id: string };

const stato = vi.hoisted(() => ({
  ordini: [] as Array<Record<string, unknown> & { id: string }>,
  alNegozio: {} as Record<string, number>,
  alFattorino: {} as Record<string, number>,
  avvisi: [] as Array<{ titolo: string; testo: string }>,
  /** Gli storni sui bonifici, come li elenca Stripe, e i bonifici nuovi (la restituzione alla vittoria). */
  storni: [] as Array<{ id: string; transfer: string; amount: number; created: number; metadata: Record<string, string> }>,
  bonifici: [] as Array<{ amount: number; ordine: string }>,
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/stripe/client', () => ({
  getStripe: () => ({
    transfers: {
      listReversals: async (tr: string) => ({ data: stato.storni.filter((s) => s.transfer === tr) }),
      list: async () => ({ data: [] }),
      create: async (p: { amount: number; metadata: Record<string, string> }) => {
        stato.bonifici.push({ amount: p.amount, ordine: p.metadata.order_id });
        return { id: `tr_rest_${stato.bonifici.length}` };
      },
    },
  }),
}));
// Come il vero: si prende al massimo quello che resta, e senza importo tutto quello che resta; lo storno resta sulla riga.
vi.mock('@/lib/stripe/payout', () => ({
  reverseOrderTransfer: async (o: Riga, importo?: number) => {
    if (o.payout_status !== 'TRANSFERRED') return { reversalId: null, reversedCents: 0 };
    const resta = Math.max(0, Number(o.seller_payout_cents ?? 0) - Number(o.seller_payout_reversed_cents ?? 0));
    const preso = Math.min(importo ?? resta, resta);
    stato.alNegozio[o.id] = (stato.alNegozio[o.id] ?? 0) + preso;
    if (preso > 0) {
      stato.storni.push({ id: `trr_${stato.storni.length + 1}`, transfer: String(o.stripe_transfer_id), amount: preso, created: 1_900_000_200, metadata: { order_id: o.id } });
      Object.assign(stato.ordini.find((r) => r.id === o.id)!, {
        seller_payout_reversed_cents: Number(o.seller_payout_reversed_cents ?? 0) + preso, ...(preso >= resta ? { payout_status: 'REVERSED' } : {}),
      });
    }
    return { reversalId: preso > 0 ? `trr_${o.id}` : null, reversedCents: preso };
  },
  reverseRiderTransfer: async (o: Riga, importo?: number) => {
    if (o.rider_payout_status !== 'TRANSFERRED') return { reversalId: null, reversedCents: 0 };
    const resta = Math.max(0, Number(o.rider_fee_cents ?? 0) - Number(o.rider_payout_reversed_cents ?? 0));
    const preso = Math.min(importo ?? resta, resta);
    stato.alFattorino[o.id] = (stato.alFattorino[o.id] ?? 0) + preso;
    if (preso > 0) {
      Object.assign(stato.ordini.find((r) => r.id === o.id)!, {
        rider_payout_reversed_cents: Number(o.rider_payout_reversed_cents ?? 0) + preso, ...(preso >= resta ? { rider_payout_status: 'REVERSED' } : {}),
      });
    }
    return { reversalId: preso > 0 ? `trr_rider_${o.id}` : null, reversedCents: preso };
  },
}));
vi.mock('@/lib/stripe/webhook/comune', () => ({
  findOrdersForDispute: async () => stato.ordini.map((o) => ({ ...o })),
  notifyAdmins: vi.fn(async (titolo: string, testo: string) => {
    stato.avvisi.push({ titolo, testo });
  }),
}));
// Il database finto scrive davvero sulle righe: il ripasso legge quello che ha lasciato il primo passaggio.
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    rpc: async () => ({ data: null, error: null }),
    from: (tabella: string) => {
      let valori: Record<string, unknown> | null = null;
      const filtri: Array<(r: Record<string, unknown>) => boolean> = [];
      const c: Record<string, unknown> = {};
      c.update = (v: Record<string, unknown>) => { valori = v; return c; };
      c.select = () => c;
      c.in = (col: string, vals: unknown[]) => { filtri.push((r) => vals.includes(r[col])); return c; };
      c.eq = (col: string, val: unknown) => { filtri.push((r) => r[col] === val); return c; };
      c.maybeSingle = async () => ({ data: tabella === 'profiles' ? { stripe_account_id: 'acct_negozio' } : null, error: null });
      (c as { then: unknown }).then = (ok: (v: unknown) => void) => {
        if (tabella === 'orders' && valori) for (const r of stato.ordini) if (filtri.every((f) => f(r))) Object.assign(r, valori);
        ok({ data: null, error: null });
      };
      return c;
    },
  }),
}));

import { handleDisputeClosed, handleDisputeCreated } from '@/lib/stripe/webhook/dispute';

/** Il Pane Quotidiano: 30 €, rifiutato e rimborsato per intero, bonifico già ripreso dal rimborso. */
const pane = (): Riga => ({
  id: 'pane-ord-0001', seller_id: 'neg-pane', gross_total_cents: 3000, total_price: 30, refunded_amount_cents: 3000, wallet_applied_cents: 0,
  payment_status: 'REFUNDED', delivery_status: 'CANCELED', dispute_status: null,
  payout_status: 'REVERSED', stripe_transfer_id: 'tr_pane', stripe_reversal_id: 'trr_reso',
  seller_payout_cents: 2700, seller_payout_reversed_cents: 2700, dispute_seller_reversed_cents: 0,
  rider_id: null, rider_transfer_id: null, rider_payout_status: null, rider_fee_cents: null, shipping_cost: 0,
  rider_payout_reversed_cents: 0, dispute_rider_reversed_cents: 0,
});
/** La salumeria: 20 €, consegnata, negozio (18 €) e fattorino (5 €) già pagati. */
const salumi = (): Riga => ({
  id: 'salumi-ord-0002', seller_id: 'neg-salumi', gross_total_cents: 2000, total_price: 20, refunded_amount_cents: 0, wallet_applied_cents: 0,
  payment_status: 'PAID', delivery_status: 'DELIVERED', dispute_status: null,
  payout_status: 'TRANSFERRED', stripe_transfer_id: 'tr_salumi', stripe_reversal_id: null,
  seller_payout_cents: 1800, seller_payout_reversed_cents: 0, dispute_seller_reversed_cents: 0,
  rider_id: 'rider-1', rider_transfer_id: 'tr_rider', rider_payout_status: 'TRANSFERRED', rider_fee_cents: 500, shipping_cost: 5,
  rider_payout_reversed_cents: 0, dispute_rider_reversed_cents: 0,
});

const contestazione = (amount: number, status: string) =>
  ({ id: 'dp_carrello', amount, status, payment_intent: 'pi_carrello', charge: 'ch_carrello', created: 1_900_000_000 }) as unknown as Stripe.Dispute;

beforeEach(() => {
  stato.ordini = [pane(), salumi()];
  stato.alNegozio = {};
  stato.alFattorino = {};
  stato.avvisi = [];
  stato.storni = [];
  stato.bonifici = [];
});

describe('R11-001 — apertura: la parte si conta su quello che resta, non sul lordo pieno', () => {
  it('contestati i 20 € rimasti: alla salumeria si riprendono tutti i suoi 18 € e tutto il compenso del fattorino', async () => {
    await handleDisputeCreated(contestazione(2000, 'needs_response'));
    expect(stato.alNegozio['salumi-ord-0002'], 'la banca ha tolto 20 € a MyCity, al negozio se ne riprendono 7,20').toBe(1800);
    expect(stato.alFattorino['salumi-ord-0002'], 'al fattorino solo il 40%').toBe(500);
    expect(stato.alNegozio['pane-ord-0001'] ?? 0, 'l ordine già rimborsato non perde altro').toBe(0);
  });

  it('contestati 10 € dei 20 rimasti: alla salumeria la metà (9 €), al fattorino la metà (2,50 €)', async () => {
    await handleDisputeCreated(contestazione(1000, 'needs_response'));
    expect(stato.alNegozio['salumi-ord-0002']).toBe(900);
    expect(stato.alFattorino['salumi-ord-0002']).toBe(250);
  });

  it('senza rimborsi il conto resta quello di prima: 20 € su 50 tolgono il 40% a ciascuno', async () => {
    stato.ordini = [
      { ...pane(), refunded_amount_cents: 0, payment_status: 'PAID', payout_status: 'TRANSFERRED', seller_payout_reversed_cents: 0 },
      salumi(),
    ];
    await handleDisputeCreated(contestazione(2000, 'needs_response'));
    expect(stato.alNegozio).toEqual({ 'pane-ord-0001': 1080, 'salumi-ord-0002': 720 });
    expect(stato.alFattorino['salumi-ord-0002']).toBe(200);
  });
});

describe('R11-001 — chiusura persa: l ordine stornato solo in parte va nell avviso, con la differenza', () => {
  it('aperta col conto vecchio (7,20 € e 2 € ripresi), persa: l avviso dice che restano 10,80 € al negozio e 3 € al fattorino', async () => {
    stato.ordini = [
      { ...pane(), dispute_status: 'OPEN' },
      {
        ...salumi(), dispute_status: 'OPEN', seller_payout_reversed_cents: 720, dispute_seller_reversed_cents: 720,
        stripe_reversal_id: 'trr_disp', rider_payout_reversed_cents: 200, dispute_rider_reversed_cents: 200,
      },
    ];
    await handleDisputeClosed(contestazione(2000, 'lost'));
    const avviso = stato.avvisi.find((a) => a.titolo === 'Chargeback perso');
    expect(avviso, 'la contestazione persa non avvisa').toBeDefined();
    expect(avviso!.testo, 'la salumeria stornata solo in parte non compare').toContain('salumi-o');
    expect(avviso!.testo).toContain(formatPriceFromCents(1080));
    expect(avviso!.testo).toContain(formatPriceFromCents(300));
  });

  it('stornata per intero all apertura: niente da riprendere', async () => {
    stato.ordini = [
      { ...pane(), dispute_status: 'OPEN' },
      {
        ...salumi(), dispute_status: 'OPEN', payout_status: 'REVERSED', seller_payout_reversed_cents: 1800, dispute_seller_reversed_cents: 1800,
        rider_payout_status: 'REVERSED', rider_payout_reversed_cents: 500, dispute_rider_reversed_cents: 500,
      },
    ];
    await handleDisputeClosed(contestazione(2000, 'lost'));
    const avviso = stato.avvisi.find((a) => a.titolo === 'Chargeback perso');
    expect(avviso!.testo).not.toContain('salumi-o');
  });
});

/** Un ordine qualunque del carrello, consegnato e col negozio già pagato. */
const ordine = (id: string, lordo: number, netto: number, extra: Partial<Riga> = {}): Riga => ({
  ...salumi(), id, seller_id: `neg-${id}`, gross_total_cents: lordo, total_price: lordo / 100, stripe_transfer_id: `tr_${id}`,
  seller_payout_cents: netto, rider_id: null, rider_transfer_id: null, rider_payout_status: null, rider_fee_cents: null, shipping_cost: 0,
  ...extra,
});
const riga = (id: string) => stato.ordini.find((o) => o.id === id)!;

describe('R11-001 — collaudo: la contestazione già aperta e ripassata (charge.dispute.funds_withdrawn, o Stripe che ritrasmette)', () => {
  it('aperta col conto vecchio (7,20 € e 2 € ripresi alla salumeria), ripassata: non si riprende altro e il promemoria resta; vinta, tornano i 7,20 €', async () => {
    stato.ordini = [
      { ...pane(), dispute_status: 'OPEN' },
      {
        ...salumi(), dispute_status: 'OPEN', seller_payout_reversed_cents: 720, dispute_seller_reversed_cents: 720, stripe_reversal_id: 'trr_disp',
        rider_payout_reversed_cents: 200, dispute_rider_reversed_cents: 200,
      },
    ];
    stato.storni = [{ id: 'trr_disp', transfer: 'tr_salumi', amount: 720, created: 1_900_000_100, metadata: { order_id: 'salumi-ord-0002' } }];
    await handleDisputeCreated(contestazione(2000, 'needs_response'));
    expect(stato.alNegozio['salumi-ord-0002'] ?? 0, 'al ripasso si riprendevano altri 10,80 € al negozio').toBe(0);
    expect(stato.alFattorino['salumi-ord-0002'] ?? 0, 'e altri 3 € al fattorino').toBe(0);
    expect(riga('salumi-ord-0002').dispute_seller_reversed_cents, 'il promemoria diventava 10,80 €').toBe(720);
    expect(riga('salumi-ord-0002').dispute_rider_reversed_cents, 'e quello del fattorino 3 €').toBe(200);

    await handleDisputeClosed(contestazione(2000, 'won'));
    expect(stato.bonifici, 'vinta, la salumeria deve riavere quello che le è stato tolto').toEqual([{ amount: 720, ordine: 'salumi-ord-0002' }]);
  });

  it('rimborso parziale (A 30 € con 10 rimborsati, B 20 €, contestati 20 €), aperta col conto vecchio: il ripasso non fa un secondo storno; vinta, A riavrà 10,80 €', async () => {
    stato.ordini = [
      ordine('reso-ord-0003', 3000, 2700, {
        refunded_amount_cents: 1000, payment_status: 'PARTIALLY_REFUNDED', dispute_status: 'OPEN',
        seller_payout_reversed_cents: 900 + 1080, dispute_seller_reversed_cents: 1080, stripe_reversal_id: 'trr_a_disp',
      }),
      {
        ...salumi(), dispute_status: 'OPEN', seller_payout_reversed_cents: 720, dispute_seller_reversed_cents: 720, stripe_reversal_id: 'trr_b_disp',
        rider_payout_reversed_cents: 200, dispute_rider_reversed_cents: 200,
      },
    ];
    stato.storni = [
      { id: 'trr_reso', transfer: 'tr_reso-ord-0003', amount: 900, created: 1_899_000_000, metadata: { order_id: 'reso-ord-0003' } },
      { id: 'trr_a_disp', transfer: 'tr_reso-ord-0003', amount: 1080, created: 1_900_000_100, metadata: { order_id: 'reso-ord-0003' } },
      { id: 'trr_b_disp', transfer: 'tr_salumi', amount: 720, created: 1_900_000_100, metadata: { order_id: 'salumi-ord-0002' } },
    ];
    await handleDisputeCreated(contestazione(2000, 'needs_response'));
    expect(stato.alNegozio['reso-ord-0003'] ?? 0, 'ad A si toglievano in tutto 18 € invece di 10,80').toBe(0);
    expect(stato.alNegozio['salumi-ord-0002'] ?? 0, 'a B 16,20 € invece di 7,20').toBe(0);
    expect(riga('reso-ord-0003').dispute_seller_reversed_cents).toBe(1080);
    expect(riga('salumi-ord-0002').dispute_seller_reversed_cents).toBe(720);

    await handleDisputeClosed(contestazione(2000, 'won'));
    expect(stato.bonifici, 'vinta, A riceveva 7,20 € invece di quello che gli era stato tolto').toEqual([
      { amount: 1080, ordine: 'reso-ord-0003' },
      { amount: 720, ordine: 'salumi-ord-0002' },
    ]);
  });

  it('aperta e ripassata col conto nuovo: alla salumeria 18 € e al fattorino 5 € una volta sola, promemoria interi', async () => {
    await handleDisputeCreated(contestazione(2000, 'needs_response'));
    await handleDisputeCreated(contestazione(2000, 'needs_response'));
    expect(stato.alNegozio['salumi-ord-0002']).toBe(1800);
    expect(stato.alFattorino['salumi-ord-0002']).toBe(500);
    expect(riga('salumi-ord-0002').dispute_seller_reversed_cents).toBe(1800);
    expect(riga('salumi-ord-0002').dispute_rider_reversed_cents).toBe(500);
  });
});

describe('R11-001 — collaudo: la parte pagata col credito MyCity la banca non la contesta', () => {
  const carrello = () => [ordine('credito-ord-01', 3000, 2700, { wallet_applied_cents: 1000 }), salumi()];

  it('A 30 € (10 di credito, netto 27) e B 20 €: contestati i 40 € della carta, ad A si riprendono 18 €, non 27; con 39,99 € lo stesso', async () => {
    const adA: Record<number, number> = {};
    for (const contestati of [4000, 3999]) {
      stato.ordini = carrello();
      stato.alNegozio = {};
      await handleDisputeCreated(contestazione(contestati, 'needs_response'));
      adA[contestati] = stato.alNegozio['credito-ord-01'];
      expect(stato.alNegozio['salumi-ord-0002'], `contestati ${contestati}: alla salumeria il suo netto`).toBe(1800);
    }
    expect(adA[4000], 'si riprendeva anche la parte pagata col credito (27 €)').toBe(1800);
    expect(Math.abs(adA[4000] - adA[3999]), 'un centesimo in più contestato costava 9 € al negozio').toBeLessThanOrEqual(1);
  });

  it('contestati i 40 €, ad A ripresi i suoi 18 €, persa: l avviso non chiede di riprendergli i 9 € del credito', async () => {
    stato.ordini = [
      {
        ...salumi(), dispute_status: 'OPEN', payout_status: 'REVERSED', seller_payout_reversed_cents: 1800, dispute_seller_reversed_cents: 1800,
        rider_payout_status: 'REVERSED', rider_payout_reversed_cents: 500, dispute_rider_reversed_cents: 500,
      },
      ordine('credito-ord-01', 3000, 2700, {
        wallet_applied_cents: 1000, dispute_status: 'OPEN', seller_payout_reversed_cents: 1800, dispute_seller_reversed_cents: 1800,
      }),
    ];
    await handleDisputeClosed(contestazione(4000, 'lost'));
    const avviso = stato.avvisi.find((a) => a.titolo === 'Chargeback perso');
    expect(avviso!.testo).not.toContain('credito-');
  });
});

describe('R11-001 — collaudo: l avviso della contestazione persa non nomina l ordine che la banca non poteva toccare', () => {
  it('A pagato tutto col credito (30 €), contestati i 20 € di B, persa: ad A non si toglie niente e l avviso non chiede di riprendergli 27 €', async () => {
    stato.ordini = [salumi(), ordine('credito-ord-01', 3000, 2700, { wallet_applied_cents: 3000 })];
    await handleDisputeCreated(contestazione(2000, 'needs_response'));
    expect(stato.alNegozio['credito-ord-01'] ?? 0).toBe(0);
    expect(stato.alNegozio['salumi-ord-0002']).toBe(1800);

    await handleDisputeClosed(contestazione(2000, 'lost'));
    const avviso = stato.avvisi.find((a) => a.titolo === 'Chargeback perso');
    expect(avviso, 'la contestazione persa non avvisa').toBeDefined();
    expect(avviso!.testo, 'l avviso chiedeva di riprendere a mano la quota di A').not.toContain('credito-');
  });
});

/*
 * NOTA (collaudo, c'era già prima di R11-001, fuori da questi file): vinta una contestazione PARZIALE, la fetta tolta al
 * fattorino non torna. contestazione-parziale-vinta.ts restituisce solo al negozio, e dispute.ts ripaga solo i fattorini
 * a 'REVERSED'. Il primo caso del ripasso lo mostra: alla vittoria tornano i 7,20 € alla salumeria, i 2 € al fattorino no.
 */
