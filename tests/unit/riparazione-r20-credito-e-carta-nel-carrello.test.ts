import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * R20-001 — Il caso della voce: pane 18 € tutto a credito MyCity, frutta 13 € con la carta, stesso
 * carrello. Il forno rifiuta: alla frutta la consegna si rifà (13 € → 15 €) e il pane cede 2 € di
 * consegna. La voce temeva che la carta rendesse 0 € e il credito 18 €: 2 € in più al cliente, e la
 * frutta incassata a 13 € invece di 15.
 *
 * Qui il caso si rifà col `refundOrder` VERO (non un finto che accetta qualunque cifra): solo il
 * database e Stripe sono finti. Il rimborso di 0 € sulla carta `refundOrder` lo rifiuta («importo
 * rimborso non valido», lib/stripe/payout.ts), prima che il credito si muova: l'annullo risponde
 * RIMBORSO_FALLITO e il carrello torna com'era; il giro degli scaduti lascia l'ordine annullato a una
 * persona. Con un `refundOrder` finto che accetta 0 € questa prova rifà le cifre della voce e cade.
 *
 * La regola che si guarda è quella dei soldi, qualunque sia l'esito: quello che il cliente ha pagato
 * al netto (carta incassata meno carta resa, credito speso meno credito reso) non scende mai sotto il
 * lordo degli ordini rimasti vivi, cioè nessun euro regalato; per l'annullo, che rimette tutto com'era,
 * è esattamente quello. Oggi poi la cassa non mette il credito sulla carta (ultimo caso qui sotto).
 */

const rimborsiStripe: number[] = [];
vi.mock('@/lib/stripe/client', async (orig) => ({
  ...(await orig<object>()),
  isStripeConfigured: () => true,
  getStripe: () => ({
    refunds: {
      create: vi.fn(async (p: { amount: number }) => (rimborsiStripe.push(p.amount), { id: `re_${rimborsiStripe.length}`, amount: p.amount, status: 'succeeded', metadata: {} })),
      list: vi.fn(async () => ({ data: [] })),
    },
  }),
}));
vi.mock('@/lib/stripe/rimborsi-da-dividere', () => ({ ilCarrelloAspettaLaDivisione: async () => false }));
vi.mock('@/lib/stripe/pausa-della-divisione', async (orig) => ({ ...(await orig<object>()), ilCarrelloAspettaLaDivisione: async () => false }));
vi.mock('@/lib/stripe/webhook/comune', async (orig) => ({ ...(await orig<object>()), notifyAdmins: vi.fn(async () => undefined) }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true, id: 'e1' })) }));
vi.mock('@/lib/api/middleware', () => ({ withCronAuth: (h: unknown) => h }));
let db: ReturnType<typeof finto>;
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => db }));

import { finto, carrello, type Riga } from './carrello-finto';
import { conLaFunzioneDelGiro } from './riparazione-r05-giro-in-transazione';
import { notifyAdmins } from '@/lib/stripe/webhook/comune';

const ROOT = join(__dirname, '..', '..');
const ADESSO = '2026-12-04T10:00:00.000Z';
const SCADUTO = '2026-12-03T08:00:00.000Z';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(ADESSO), toFake: ['Date'] });
  rimborsiStripe.length = 0;
});
afterEach(() => vi.useRealTimers());

/** Pane 18 € tutto a credito, frutta 13 € con la carta: il carrello della voce. */
function carrelloDellaVoce(o: { con620?: boolean; creati?: string[] } = {}) {
  const ordini = carrello(['pane', 'frutta'], [1500, 1200], 'card', { creati: o.creati });
  const [pane, frutta] = ordini;
  pane.wallet_applied_cents = pane.gross_total_cents;
  pane.total_price = 0;
  const chiamate: Array<{ nome: string; args: Record<string, unknown> }> = [];
  db = finto({ orders: ordini });
  db.rpc = (async (nome: string, args?: Record<string, unknown>) => (chiamate.push({ nome, args: args ?? {} }), { data: null, error: null })) as never;
  if (o.con620) conLaFunzioneDelGiro(db);
  return { pane, frutta, chiamate, cartaIncassata: Math.round(Number(frutta.total_price) * 100), creditoSpeso: Number(pane.wallet_applied_cents) };
}

const lordo = (r: Riga) => Number(r.gross_total_cents);

/** Quello che il cliente ha pagato al netto, e il lordo degli ordini rimasti vivi. */
function iConti(chiamate: Array<{ nome: string; args: Record<string, unknown> }>, cartaIncassata: number, creditoSpeso: number) {
  const creditoReso = chiamate.filter((c) => c.nome === 'wallet_credit').reduce((s, c) => s + Number(c.args.p_cents), 0);
  const cartaResa = rimborsiStripe.reduce((s, x) => s + x, 0);
  const vivi = db.tabelle.orders.filter((r) => r.delivery_status !== 'CANCELED');
  return {
    creditoReso,
    nettoPagato: cartaIncassata - cartaResa + (creditoSpeso - creditoReso),
    lordoVivo: vivi.reduce((s, r) => s + lordo(r), 0),
    detto: `carta resa ${cartaResa}, credito reso ${creditoReso}, ordini vivi ${vivi.map((r) => `${r.id} ${lordo(r)}`).join(', ')}`,
  };
}

describe('R20-001 · pane a credito e frutta con la carta, il forno rifiuta', () => {
  it('il carrello è quello della voce: pane 18 € di credito, frutta 13 € sulla carta', () => {
    const { pane, frutta } = carrelloDellaVoce();
    expect(lordo(pane)).toBe(1800);
    expect(lordo(frutta)).toBe(1300);
  });

  it.each([
    ['senza la 620 (una riga alla volta)', false],
    ['con la 620 (in una transazione)', true],
  ])('annullaERimborsa %s: al cliente non torna un euro in più (refundOrder vero)', async (_nome, con620) => {
    const { pane, chiamate, cartaIncassata, creditoSpeso } = carrelloDellaVoce({ con620 });
    const { annullaERimborsa } = await import('@/lib/ordini/annulla');

    const esito = await annullaERimborsa(db as never, { ...pane } as never, {
      reason: 'Il negozio ha rifiutato l’ordine',
      metadata: { source: 'seller_reject' },
    });

    const c = iConti(chiamate, cartaIncassata, creditoSpeso);
    expect(c.nettoPagato, `esito ${JSON.stringify(esito)}: ${c.detto}`).toBe(c.lordoVivo);
    // Il caso della voce, detto con le sue cifre: mai 18 € di credito con la frutta salita a 15 €.
    const frutta = db.tabelle.orders.find((r) => r.id === 'frutta') as Riga;
    expect(c.creditoReso === 1800 && lordo(frutta) === 1500).toBe(false);
  });

  it('il giro degli ordini scaduti, sullo stesso carrello: neanche lì torna un euro in più', async () => {
    const { chiamate, cartaIncassata, creditoSpeso } = carrelloDellaVoce({ creati: [SCADUTO, ADESSO] });
    const { POST } = await import('@/app/api/cron/expire-stale-orders/route');
    vi.mocked(notifyAdmins).mockClear();

    await (POST as unknown as () => Promise<Response>)();

    // Il giro non rimette in coda un ordine che non si può rimborsare («il credito MyCity copriva
    // tutto»): lo lascia annullato e lo passa a una persona, col conto nuovo del carrello. Niente esce
    // da solo, quindi il cliente non riceve più del dovuto (gli resta da avere, a mano, il pane).
    const c = iConti(chiamate, cartaIncassata, creditoSpeso);
    expect(c.nettoPagato, c.detto).toBeGreaterThanOrEqual(c.lordoVivo);
    expect(c.creditoReso).toBe(0);
    expect(vi.mocked(notifyAdmins).mock.calls.map((x) => x[0])).toContain('Ordine annullato da chiudere a mano');
  });

  it('la carta, oggi, non spende credito: il carrello carta con credito non nasce dalla cassa', () => {
    // Il credito si applica solo ai contanti (app/checkout/page.tsx) e la rotta della carta non lo legge.
    const cassa = readFileSync(join(ROOT, 'app', 'checkout', 'page.tsx'), 'utf8');
    const rottaCarta = readFileSync(join(ROOT, 'app', 'api', 'stripe', 'checkout', 'route.ts'), 'utf8');
    const rivedi = 'la carta ora spende il credito MyCity: rivedi in lib/ordini/annulla.ts il caso pane a credito + frutta con la carta';
    expect(cassa, rivedi).toMatch(/usaCredito:\s*paymentMethod === 'cod' && useCredit/);
    expect(rottaCarta, rivedi).not.toMatch(/wallet/i);
  });
});
