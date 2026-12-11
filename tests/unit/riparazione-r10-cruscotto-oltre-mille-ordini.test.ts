/** @vitest-environment jsdom */
/**
 * R10 — Il cruscotto del negozio legge gli ordini di trenta giorni a pagine: oltre mille ordini
 * i riquadri «oggi / 7 giorni / 30 giorni» non si fermano più al millesimo. Il database finto ha
 * il tetto vero di mille righe per richiesta.
 */
import { describe, it, expect, afterEach } from 'vitest';
import type { ComponentType } from 'react';
import { monta } from './aiuti/monta-componente';
import { accendi } from './aiuti/schermo';
import { creaPostgrestColTetto, type Riga } from './aiuti/riparazione-r06-postgrest-col-tetto';
import { chiudiIlCruscotto } from './aiuti/cruscotto-del-negozio';

const g = globalThis as Record<string, unknown>;

function ordini(n: number): Riga[] {
  const adesso = Date.now();
  return Array.from({ length: n }, (_, i) => ({
    id: `o-${String(i).padStart(5, '0')}`,
    seller_id: 'negozio-1',
    // Tutti entro oggi, a un secondo l'uno dall'altro.
    created_at: new Date(adesso - 60_000 - i * 1000).toISOString(),
    total_price: 10,
    delivery_status: 'DELIVERED',
    payment_status: 'PAID',
    payment_method: 'card',
    application_fee_cents: 100,
    shipping_cost: 0,
    delivery_fee_cents: 0,
    refunded_amount_cents: 0,
    wallet_applied_cents: 0,
    seller_payout_cents: 900,
    seller_payout_reversed_cents: 0,
  }));
}

/**
 * `arrivaUnOrdine`: un ordine nuovo arriva fra la prima e la seconda pagina, come al negozio vero mentre il
 * cruscotto legge. Gli ordini vecchi scendono di un posto, e l'ultimo della prima pagina torna in cima alla seconda.
 */
async function leggiLeStatistiche(n: number, arrivaUnOrdine = false) {
  const tabelle = { orders: ordini(n) };
  const db = creaPostgrestColTetto(tabelle);
  let arrivato = false;
  const from = (tabella: string) => {
    const q = db.client.from(tabella);
    if (tabella !== 'orders' || !arrivaUnOrdine) return q;
    const range = q.range;
    q.range = (da: number, a: number) => {
      if (da > 0 && !arrivato) {
        arrivato = true;
        tabelle.orders.push({ ...ordini(1)[0], id: 'o-nuovo', created_at: new Date().toISOString() });
      }
      return range(da, a);
    };
    return q;
  };
  g.__CLIENT_SUPABASE__ = { from, rpc: async () => ({ data: null, error: null }) };
  g.__UTENTE__ = { id: 'negozio-1' };
  g.__PROFILO__ = { isSeller: true, profile: { id: 'negozio-1', store_name: 'Pane Quotidiano' } };
  g.__OPZIONI_QUERY__ = [];
  const mod = await monta('app/seller/dashboard/page.tsx');
  const s = accendi(mod.default as ComponentType);
  const opzioni = (g.__OPZIONI_QUERY__ as { queryKey?: unknown[]; queryFn?: () => Promise<Record<string, number>> }[])
    .find((o) => o.queryKey?.[0] === 'seller' && o.queryKey?.[1] === 'stats');
  const stats = await opzioni!.queryFn!();
  s.smonta();
  return stats;
}

afterEach(() => {
  chiudiIlCruscotto();
  delete g.__CLIENT_SUPABASE__;
  delete g.__UTENTE__;
  delete g.__OPZIONI_QUERY__;
});

describe('R10 — il cruscotto conta tutti gli ordini dei trenta giorni', () => {
  it('con 2.300 ordini i totali sono 2.300, non 1.000', async () => {
    const stats = await leggiLeStatistiche(2300);
    expect(stats.ordini30).toBe(2300);
    expect(stats.revenue30).toBe(2300 * 9);
  });

  it('un ordine nuovo che arriva fra una pagina e l\'altra non fa contare due volte un ordine vecchio', async () => {
    const stats = await leggiLeStatistiche(1500, true);
    // L'ordine nuovo arriva dopo che la prima pagina e' gia' letta: si contano i 1.500 di prima, ognuno una volta.
    expect(stats.ordini30, 'un ordine vecchio e\' stato contato due volte').toBe(1500);
    expect(stats.revenue30).toBe(1500 * 9);
  });

  it('con pochi ordini non cambia niente', async () => {
    const stats = await leggiLeStatistiche(40);
    expect(stats.ordini30).toBe(40);
  });
});
