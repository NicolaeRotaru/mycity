import { describe, it, expect, vi, beforeEach } from 'vitest';
import { creaLibro, ordineConCarta, type Libro } from './aiuti/riparazione-r17-libro-dei-rimborsi-finto';

/**
 * Onda 3, R14-007 (collaudo 3) — la prova del revisore, tenuta com'era scritta.
 *
 * La divisione dello storno su più bonifici scattava per qualunque errore di Stripe: con la risposta
 * persa (lo storno fatto davvero) il bonifico di partenza aveva meno del richiesto proprio per quello
 * storno, e si stornava di nuovo con chiavi nuove. (a) contestazione vinta, quota di 15 €: 27 € ripresi;
 * (b) un solo bonifico da 27 €, quota di 18 €: 27 € ripresi, 9 € registrati. Qui il finto Stripe non
 * sa elencare gli storni e rifiuta l'importo con un errore qualunque: basta non dividere sugli errori
 * che non sono il rifiuto di Stripe per l'importo. La sorella con l'elenco degli storni e il rifiuto
 * vero è onda3-r14-007-storno-pieno-dopo-la-contestazione-parziale-vinta.test.ts.
 */

type Bonifico = { id: string; amount: number; amount_reversed: number; destination: string; transfer_group: string; metadata: Record<string, string> };
const stato: { libro: Libro; bonifici: Bonifico[]; storni: Array<{ transfer: string; amount: number }>; avvisi: string[]; contoChiuso: boolean; rispostaPersa: boolean } = {
  libro: creaLibro({}), bonifici: [], storni: [], avvisi: [], contoChiuso: false, rispostaPersa: false,
};

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.libro.client }));
vi.mock('@/lib/stripe/webhook/comune', async (originale) => ({
  ...(await originale<typeof import('@/lib/stripe/webhook/comune')>()),
  notifyAdmins: vi.fn(async (titolo: string) => {
    stato.avvisi.push(titolo);
    return 'mandato';
  }),
}));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({
    refunds: {
      create: async (p: { amount: number }) => ({ id: 're_1', amount: p.amount, status: 'succeeded', metadata: {} }),
      list: async () => ({ data: [], has_more: false }),
    },
    transfers: {
      retrieve: async (id: string) => ({ ...stato.bonifici.find((b) => b.id === id)! }),
      list: async (q: { transfer_group: string }) => ({ data: stato.bonifici.filter((b) => b.transfer_group === q.transfer_group).map((b) => ({ ...b })) }),
      createReversal: async (id: string, p: { amount: number }) => {
        if (stato.contoChiuso) throw new Error('This account cannot receive reversals');
        const b = stato.bonifici.find((x) => x.id === id)!;
        if (p.amount > b.amount - b.amount_reversed) throw new Error(`Amount ${p.amount} exceeds the unreversed amount of the transfer`);
        b.amount_reversed += p.amount;
        stato.storni.push({ transfer: id, amount: p.amount });
        if (stato.rispostaPersa) { stato.rispostaPersa = false; throw new Error('Request timed out (connection reset)'); }
        return { id: `trr_${stato.storni.length}` };
      },
    },
  }),
}));

import { reverseOrderTransfer } from '@/lib/stripe/payout';

const ordine = () => stato.libro.db.tabelle.orders!.find((r) => r.id === 'o1')!;
const ripresoAlForno = () => stato.storni.reduce((t, s) => t + s.amount, 0);

beforeEach(() => {
  stato.storni = [];
  stato.avvisi = [];
  stato.contoChiuso = false;
  stato.bonifici = [
    // Il bonifico di partenza: 9 € stornati all'apertura della contestazione, mai «restituiti» su questo.
    { id: 'tr_1', amount: 2700, amount_reversed: 900, destination: 'acct_forno', transfer_group: 'order_o1', metadata: { order_id: 'o1', tentativo: '0' } },
    // La restituzione della contestazione vinta: un bonifico nuovo al forno.
    { id: 'tr_restituzione', amount: 900, amount_reversed: 0, destination: 'acct_forno', transfer_group: 'order_o1', metadata: { order_id: 'o1', kind: 'dispute_won_restore', dispute_id: 'dp_1' } },
    // Il compenso del fattorino, stesso gruppo: non è del negozio.
    { id: 'tr_rider', amount: 300, amount_reversed: 0, destination: 'acct_rider', transfer_group: 'order_o1', metadata: { order_id: 'o1', kind: 'rider_fee' } },
  ];
  stato.libro = creaLibro({
    orders: [ordineConCarta({ total_price: 30, gross_total_cents: 3000, seller_payout_cents: 2700, seller_payout_reversed_cents: 0, stripe_transfer_id: 'tr_1', payout_tentativo: 1 })],
    profiles: [{ id: 'admin1', role: 'admin' }],
    notifications: [],
  });
});


describe('onda 3 · R14-007 — la prova del collaudo 3, com era scritta: lo storno eseguito su Stripe con la risposta persa', () => {
  it('quota di 15 € da riprendere: Stripe la storna da tr_1 ma la risposta si perde → non si deve stornare altro', async () => {
    stato.rispostaPersa = true;
    let errore: unknown = null;
    try { await reverseOrderTransfer(ordine() as never, 1500); } catch (e) { errore = e; }
    // Dovuti al forno: 15 €. La divisione su più bonifici scatta perché ora tr_1 ha 3 € (< 15):
    expect(ripresoAlForno(), `storni: ${JSON.stringify(stato.storni)} errore: ${String(errore)}`).toBe(1500);
  });

  it('anche senza contestazione: un solo bonifico da 27 €, quota di 18 € con la risposta persa → si stornano 27', async () => {
    stato.bonifici = [{ id: 'tr_1', amount: 2700, amount_reversed: 0, destination: 'acct_forno', transfer_group: 'order_o1', metadata: { order_id: 'o1', tentativo: '0' } }];
    stato.rispostaPersa = true;
    let errore: unknown = null;
    try { await reverseOrderTransfer(ordine() as never, 1800); } catch (e) { errore = e; }
    expect(ripresoAlForno(), `storni: ${JSON.stringify(stato.storni)} errore: ${String(errore)} db: ${ordine().seller_payout_reversed_cents}`).toBe(1800);
  });
});
