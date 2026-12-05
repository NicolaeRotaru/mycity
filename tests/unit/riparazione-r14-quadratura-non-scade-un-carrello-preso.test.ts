import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoDatabase, type FintoDatabase, type Riga } from './aiuti/finto-database-dei-pagamenti';

/**
 * R14-008 — LA QUADRATURA NON RIMETTE A SCAFFALE UN CARRELLO GIÀ PRESO DAL PAGAMENTO.
 *
 * Il webhook della carta, prima di creare gli ordini, PRENDE il carrello: scrive `processed_at` su un
 * carrello ancora PENDING (lib/stripe/webhook/ordini.ts, «carrello preso dal pagamento»). Stripe può
 * consegnare lo stesso evento due volte insieme: la prima consegna ha preso il carrello e sta creando
 * l'ordine dell'ultima torta, la seconda trova la carta già tornata (o l'incasso che non quadra) e chiude
 * il carrello per quadratura. Prima la chiusura guardava solo lo stato PENDING: il carrello diventava
 * MISMATCH e la torta tornava a scaffale mentre l'ordine pagato nasceva — l'ultimo pezzo, venduto due volte.
 *
 * La funzione è quella vera, sul finto database dei pagamenti (che applica davvero `eq` e `is`).
 */

const stato = vi.hoisted(() => ({ db: null as unknown as FintoDatabase }));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.db.client }));

import { chiudiIlCarrelloPerQuadratura } from '@/lib/stripe/webhook/quadratura';

function carrello(extra: Riga = {}): Riga {
  return {
    id: 'pc_torta', buyer_id: 'cliente1', status: 'PENDING', coupon_code: null, stripe_session_id: 'cs_torta',
    expires_at: '2026-12-09T17:00:00.000Z', processed_at: null, delivery: {},
    groups: [{
      sellerId: 'pane-quotidiano', storeName: 'Pane Quotidiano',
      items: [{ productId: 'torta', variantId: null, quantity: 1, name: 'Torta', unitAmountCents: 2000 }],
    }],
    ...extra,
  };
}

const riga = () => stato.db.tabelle.pending_checkouts![0];
const pezziAScaffale = () => Number(stato.db.tabelle.products!.find((p) => p.id === 'torta')!.stock);

function preparaIlDatabase(c: Riga) {
  stato.db = fintoDatabase({
    pending_checkouts: [c],
    // L'ultima torta: la riserva del carrello l'ha già tolta dallo scaffale.
    products: [{ id: 'torta', stock: 0 }],
    profiles: [{ id: 'admin1', role: 'admin' }],
    notifications: [],
  });
  stato.db.rispostaRpc = (nome, argomenti) => {
    if (nome === 'restore_stock') {
      for (const it of (argomenti.p_items ?? []) as Array<{ product_id: string; qty: number }>) {
        const p = stato.db.tabelle.products!.find((r) => r.id === it.product_id);
        if (p) p.stock = Number(p.stock) + it.qty;
      }
    }
    return { data: null, error: null };
  };
}

describe('R14-008 — la chiusura per quadratura e il carrello preso dal pagamento', () => {
  beforeEach(() => preparaIlDatabase(carrello()));

  it('IL CASO CHE ROMPEVA — carrello già preso da un\'altra consegna (processed_at valorizzato): resta PENDING e la torta non torna a scaffale', async () => {
    preparaIlDatabase(carrello({ processed_at: '2026-12-09T16:59:59.000Z' }));

    await chiudiIlCarrelloPerQuadratura(stato.db.client as never, 'pc_torta');

    expect(riga().status, 'la quadratura ha chiuso un carrello il cui ordine pagato sta nascendo').toBe('PENDING');
    expect(pezziAScaffale(), 'la torta di un ordine che sta nascendo è tornata in vendita: venduta due volte').toBe(0);
    expect(stato.db.rpc.map((c) => c.nome)).not.toContain('restore_stock');
  });

  it('controprova: carrello che nessun pagamento ha preso — si chiude per quadratura e la torta torna in vendita', async () => {
    await chiudiIlCarrelloPerQuadratura(stato.db.client as never, 'pc_torta');

    expect(riga().status).toBe('MISMATCH');
    expect(pezziAScaffale()).toBe(1);
  });
});
