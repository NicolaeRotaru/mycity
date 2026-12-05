/**
 * @vitest-environment jsdom
 */
/**
 * R04 — Chi ritira in negozio e paga in contanti al banco non legge più «paghi al fattorino».
 *
 * `statoPagamento` non riceveva `pickup_in_store`: su un ritiro in contanti (cod, PENDING, non
 * consegnato) diceva «contanti-da-pagare» e la pagina dell'ordine scriveva «Paghi X € in contanti
 * al fattorino alla consegna», anche in READY sotto «Pronto in negozio · passa a ritirarlo». Nello
 * stesso riepilogo la riga regalata diceva «Consegna MyCity · Gratis» e la testata «Consegna stimata
 * · 30-60 min dalla conferma». Qui la pagina vera, montata, con un database finto.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { monta, testoVisibile } from './aiuti/monta-componente';
import { accendi } from './aiuti/schermo';
import { riepilogoOrdine, statoPagamento } from '@/lib/ordini/riepilogo-ordine';

const aspetta = async () => { for (let i = 0; i < 15; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const globali = globalThis as Record<string, unknown>;
const ORDINE = 'dddddddd-7007-4007-8007-dddddddddddd';

/** Giulia: 2 focacce da Pane Quotidiano, 12,00 €, ritiro in negozio, contanti. */
const ordine = (p: Record<string, unknown> = {}) => ({
  id: ORDINE, total_price: 12, shipping_cost: 0, delivery_fee_cents: 0, discount_amount: 0, wallet_applied_cents: 0,
  pickup_in_store: true, delivery_slot: null, delivery_status: 'READY', payment_status: 'PENDING', payment_method: 'cod',
  stripe_refund_id: null, refunded_amount_cents: null, created_at: '2026-12-08T08:30:00Z',
  accepted_at: '2026-12-08T08:35:00Z', ready_at: '2026-12-08T08:50:00Z', picked_up_at: null, delivered_at: null,
  canceled_at: null,
  delivery_full_name: 'Giulia', delivery_phone: null, delivery_address: 'Via Roma 1', delivery_city: 'Piacenza', delivery_zip: '29121',
  delivery_notes: null, delivery_lat: null, delivery_lng: null, rider_lat: null, rider_lng: null,
  rider_position_updated_at: null, rider_id: null, seller_id: 'negozio-1', user_id: 'u-1',
  order_items: [{ id: 'r1', quantity: 2, unit_price: 6, product_id: 'p1', product_name: 'Focaccia', product_image: null, variant_id: null, variant_label: null, products: { name: 'Focaccia', images: null } }],
  ...p,
});

let riga: Record<string, unknown> = ordine();

function client() {
  const catena = (tavola: string) => {
    const risposta = () => {
      if (tavola === 'orders') return { data: riga, error: null };
      if (tavola === 'returns' || tavola === 'disputes' || tavola === 'order_delivery_codes') return { data: [], error: null };
      if (tavola.includes('nomi')) return { data: [], error: null };
      return { data: [{ id: 'negozio-1', store_name: 'Pane Quotidiano', store_logo: null, store_phone: null, store_address: null, store_lat: null, store_lng: null }], error: null };
    };
    const c: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'order', 'limit', 'is', 'neq']) c[m] = () => c;
    c.maybeSingle = async () => risposta();
    c.single = async () => risposta();
    c.then = (ok: (x: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(risposta()).then(ok, ko);
    return c;
  };
  return { from: catena, rpc: async () => ({ data: null, error: null }) };
}

async function apriOrdine() {
  globali.__CLIENT_SUPABASE__ = client();
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false, refetchOnWindowFocus: false } } });
  const mod = await monta('app/orders/[id]/page.tsx', { veri: ['@tanstack/react-query'] });
  const Pagina = mod.default as (p: unknown) => unknown;
  const Guscio = () => createElement(QueryClientProvider, { client: qc }, createElement(Pagina as never, { params: { id: ORDINE } }));
  const s = accendi(Guscio);
  await aspetta();
  return s;
}

afterEach(() => {
  globali.__CLIENT_SUPABASE__ = undefined;
  riga = ordine();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('R04 · il ritiro in negozio in contanti: la regola del pagamento', () => {
  for (const stato of ['NEW', 'ACCEPTED', 'READY']) {
    it(`in ${stato} si paga al banco, non al fattorino`, () => {
      const p = statoPagamento({ payment_method: 'cod', payment_status: 'PENDING', delivery_status: stato, pickup_in_store: true }, 1200);
      expect(p).toEqual({ tipo: 'contanti-al-banco', centesimi: 1200 });
    });
  }
  it('con la consegna resta «al fattorino»', () => {
    const p = statoPagamento({ payment_method: 'cod', payment_status: 'PENDING', delivery_status: 'READY', pickup_in_store: false }, 1200);
    expect(p).toEqual({ tipo: 'contanti-da-pagare', centesimi: 1200 });
  });
  it('il riepilogo del ritiro non scrive una consegna regalata, e torna', () => {
    const r = riepilogoOrdine({ total_price: 12, shipping_cost: 0, delivery_fee_cents: 0, discount_amount: 0, wallet_applied_cents: 0, pickup_in_store: true }, 1200);
    expect(r.voci.map((v) => v.etichetta).join(' · ')).not.toMatch(/Consegna/);
    expect(r.voci.map((v) => v.etichetta)).toContain('Ritiro in negozio');
    expect(r.torna).toBe(true);
  });
});

describe('R04 · la pagina dell ordine di Giulia (ritiro, contanti, 12,00 €)', () => {
  it('pronto in negozio: paga al banco, niente fattorino, niente «Consegna stimata»', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-08T09:00:00Z'));
    const s = await apriOrdine();
    const testo = testoVisibile(document.body);
    expect(testo, 'la pagina non si è montata: la prova girerebbe a vuoto').toContain('passa a ritirarlo');
    expect(testo).toMatch(/Paghi 12,00\s€ in contanti in negozio, quando ritiri/);
    expect(testo).not.toContain('al fattorino alla consegna');
    expect(testo).not.toContain('Consegna MyCity');
    expect(testo).not.toContain('Consegna stimata');
    expect(testo).not.toContain('30-60 min');
    expect(testo).not.toContain('in consegna a breve');
    expect(testo).toContain('Ritiro in negozio');
    s.smonta();
  }, 60000);

  it('appena accettato: stessa frase sul pagamento', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-08T08:40:00Z'));
    riga = ordine({ delivery_status: 'ACCEPTED', ready_at: null });
    const s = await apriOrdine();
    const testo = testoVisibile(document.body);
    expect(testo).toMatch(/in contanti in negozio, quando ritiri/);
    expect(testo).not.toContain('al fattorino alla consegna');
    expect(testo).not.toContain('30-60 min');
    s.smonta();
  }, 60000);

  it('con la consegna a casa la pagina continua a parlare del fattorino', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-08T08:40:00Z'));
    riga = ordine({ pickup_in_store: false, delivery_status: 'ACCEPTED', ready_at: null });
    const s = await apriOrdine();
    const testo = testoVisibile(document.body);
    expect(testo).toContain('al fattorino alla consegna');
    expect(testo).toContain('Consegna stimata');
    expect(testo).not.toContain('in contanti in negozio');
    s.smonta();
  }, 60000);
});
