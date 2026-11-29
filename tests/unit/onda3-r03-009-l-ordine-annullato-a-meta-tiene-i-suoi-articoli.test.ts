import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FASCE_DI_DOMANI } from '@/lib/quando-arriva';

/**
 * Onda 3, R03-009 — Se la cancellazione dell'ordine fallisce, l'ordine non resta senza articoli.
 *
 * Spesa in contanti da due negozi: l'ordine del forno nasce con i suoi articoli, al fioraio la merce
 * manca e la cassa annulla l'ordine del forno. Prima si cancellavano gli articoli e poi l'ordine, con
 * due scritture: se la seconda cadeva, l'ordine restava in piedi SENZA articoli. La sua merce, scalata
 * e lasciata legata a lui, non tornava più: `restore_stock_for_order`, che la rimette quando l'ordine
 * poi si annulla, la ricava dagli articoli. Adesso si cancella l'ordine e basta: gli articoli vanno con
 * lui (ON DELETE CASCADE), o restano tutti con lui.
 *
 * Il database finto è quello della prova sorella (contanti-se-l-annullamento-fallisce-la-chiave-resta),
 * con in più gli articoli scritti davvero e la cancellazione a cascata della chiave esterna vera.
 */

const FORNO = 'aaaaaaaa-0000-4000-8000-000000000001';
const FIORAIO = 'bbbbbbbb-0000-4000-8000-000000000002';
const PANE = '11111111-1111-4111-8111-111111111111';
const FIORI = '22222222-2222-4222-8222-222222222222';
const PIACENZA = { lat: 45.0526, lng: 9.6929 };

type Riga = Record<string, unknown>;
const stato = vi.hoisted(() => ({
  ordini: [] as Riga[],
  articoli: [] as Riga[],
  tentativi: [] as Riga[],
  negozi: [] as Riga[],
  cancellaOrdineFallisce: false,
  riservaFallisceAl: 0,
  riserve: 0,
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit:
    (_o: unknown, h: (ctx: { user: Riga; profile: unknown; req: unknown }) => unknown) =>
    (req: unknown) =>
      h({
        user: { id: 'cliente-1', email: 'cliente@test.it', email_confirmed_at: '2026-01-01T00:00:00Z' },
        profile: { role: 'buyer', is_approved: true },
        req,
      }),
  assertCanPurchase: vi.fn(() => null),
}));
vi.mock('@/lib/store-hours', () => ({
  negozioPuoServire: vi.fn((orari: unknown) => orari !== 'chiuso'),
  motivoNegozioChiuso: vi.fn((n: string) => `${n} è chiuso.`),
}));
vi.mock('@/lib/promotions', () => ({
  fetchActiveDiscounts: vi.fn(async () => new Map()),
  discountedUnitCents: vi.fn((prezzo: number) => Math.round(prezzo * 100)),
}));
vi.mock('@/lib/coupons', () => ({ validateCoupon: vi.fn(async () => ({ ok: false, reason: 'nessun codice' })) }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/api/dopo-la-risposta', () => ({ dopoLaRisposta: vi.fn() }));
vi.mock('@/lib/shipping-coordinate', () => ({ coordinateDaIndirizziSalvati: vi.fn(async () => ({ lat: 45.0526, lng: 9.6929 })) }));
vi.mock('@/lib/geocodifica', () => ({ coordinateDiUnIndirizzo: vi.fn(async () => null) }));

vi.mock('@/lib/supabase/server', () => {
  const prodotti: Riga[] = [
    { id: '11111111-1111-4111-8111-111111111111', seller_id: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'Pane', price: 4, stock: 50, has_variants: false, images: [], status: 'available', express_enabled: false },
    { id: '22222222-2222-4222-8222-222222222222', seller_id: 'bbbbbbbb-0000-4000-8000-000000000002', name: 'Fiori', price: 9, stock: 50, has_variants: false, images: [], status: 'available', express_enabled: false },
  ];
  const colonne: Record<string, string[]> = {
    orders: ['id', 'user_id', 'payment_method', 'created_at'],
    order_items: ['order_id'],
    cod_checkout_attempts: ['chiave', 'user_id'],
    seller_public_profiles: ['id'],
    products: ['id'],
  };
  const righeDi = (nome: string): Riga[] => {
    if (nome === 'orders') return stato.ordini;
    if (nome === 'order_items') return stato.articoli;
    if (nome === 'cod_checkout_attempts') return stato.tentativi;
    if (nome === 'seller_public_profiles') return stato.negozi;
    if (nome === 'products') return prodotti;
    return [];
  };
  const togli = (tutte: Riga[], via: (r: Riga) => boolean) => {
    for (let i = tutte.length - 1; i >= 0; i--) if (via(tutte[i])) tutte.splice(i, 1);
  };
  const tavola = (nome: string) => {
    const filtri: Array<(r: Riga) => boolean> = [];
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let valori: Riga[] = [];
    const tieni = (c: string, f: (r: Riga) => boolean) => {
      if ((colonne[nome] ?? []).includes(c)) filtri.push(f);
    };
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'order', 'limit', 'is', 'gt', 'lt', 'lte', 'filter', 'not', 'or', 'upsert', 'neq']) b[m] = () => b;
    b.eq = (c: string, v: unknown) => (tieni(c, (r) => r[c] === v), b);
    b.in = (c: string, v: unknown[]) => (tieni(c, (r) => v.includes(r[c])), b);
    b.gte = (c: string, v: unknown) => (tieni(c, (r) => String(r[c]) >= String(v)), b);
    b.insert = (v: Riga | Riga[]) => ((op = 'insert'), (valori = Array.isArray(v) ? v : [v]), b);
    b.update = (v: Riga) => ((op = 'update'), (valori = [v]), b);
    b.delete = () => ((op = 'delete'), b);
    const scelte = () => righeDi(nome).filter((r) => filtri.every((f) => f(r)));
    const esegui = (): { data: unknown; error: unknown } => {
      if (op === 'insert') {
        if (nome === 'orders') {
          const riga = valori[0];
          const id = (riga.id as string | undefined) ?? `ord-${stato.ordini.length + 1}`;
          if (stato.ordini.some((o) => o.id === id)) return { data: null, error: { code: '23505', message: 'duplicate key orders_pkey' } };
          stato.ordini.push({ ...riga, id, created_at: new Date().toISOString() });
          return { data: { id }, error: null };
        }
        if (nome === 'order_items') {
          stato.articoli.push(...valori.map((r) => ({ ...r })));
          return { data: null, error: null };
        }
        if (nome === 'cod_checkout_attempts') {
          if (stato.tentativi.some((t) => t.chiave === valori[0].chiave)) return { data: null, error: { code: '23505', message: 'duplicate key' } };
          stato.tentativi.push({ ...valori[0], created_at: new Date().toISOString() });
        }
        return { data: null, error: null };
      }
      if (op === 'update') {
        for (const r of scelte()) Object.assign(r, valori[0]);
        return { data: null, error: null };
      }
      if (op === 'delete') {
        if (nome === 'orders' && stato.cancellaOrdineFallisce) return { data: null, error: { message: 'cancellazione caduta' } };
        const via = new Set(scelte());
        togli(righeDi(nome), (r) => via.has(r));
        // La chiave esterna vera: order_items.order_id REFERENCES orders ON DELETE CASCADE (migrazione 001).
        if (nome === 'orders') togli(stato.articoli, (a) => [...via].some((o) => o.id === a.order_id));
        return { data: null, error: null };
      }
      return { data: scelte(), error: null };
    };
    const uno = () => {
      const e = esegui();
      return Array.isArray(e.data) ? { data: e.data[0] ?? null, error: e.error } : e;
    };
    b.single = () => Promise.resolve(uno());
    b.maybeSingle = () => Promise.resolve(uno());
    b.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(esegui()).then(ok, ko);
    return b;
  };
  return {
    getAdminSupabase: () => ({
      from: tavola,
      rpc: (nome: string) => {
        if (nome === 'reserve_stock') {
          stato.riserve++;
          if (stato.riservaFallisceAl === stato.riserve) return Promise.resolve({ data: null, error: { message: 'stock insufficiente' } });
        }
        return Promise.resolve({ data: null, error: null });
      },
      auth: { admin: { getUserById: async () => ({ data: { user: { email: 'negozio@test.it' } } }) } },
    }),
    getServerSupabase: async () => ({ from: tavola }),
  };
});

const AL_FORNO = { sellerId: FORNO, items: [{ productId: PANE, quantity: 2 }] };
const AL_FIORAIO = { sellerId: FIORAIO, items: [{ productId: FIORI, quantity: 1 }] };

async function ordina(chiave: string) {
  const { POST } = await import('@/app/api/orders/cod/route');
  const req = new Request('http://localhost/api/orders/cod', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': chiave },
    body: JSON.stringify({
      groups: [AL_FORNO, AL_FIORAIO],
      delivery: { fullName: 'Maria Rossi', address: 'Via Emilia 1', city: 'Piacenza', zip: '29121', phone: '3331234567' },
      pickupInStore: false,
      deliverySlot: FASCE_DI_DOMANI[0],
      useCredit: false,
    }),
  });
  return (POST as unknown as (r: never) => Promise<Response>)(req as never);
}

const ordineDelForno = () => stato.ordini.find((o) => o.seller_id === FORNO);
const articoliDi = (id: unknown) => stato.articoli.filter((a) => a.order_id === id);

beforeEach(() => {
  stato.ordini.length = 0;
  stato.articoli.length = 0;
  stato.tentativi.length = 0;
  stato.negozi.length = 0;
  stato.negozi.push(
    { id: FORNO, store_name: 'Pane Quotidiano', store_lat: PIACENZA.lat, store_lng: PIACENZA.lng, store_hours: null },
    { id: FIORAIO, store_name: 'Fiori di Via Roma', store_lat: PIACENZA.lat, store_lng: PIACENZA.lng, store_hours: null },
  );
  stato.cancellaOrdineFallisce = false;
  stato.riservaFallisceAl = 2;
  stato.riserve = 0;
});

describe('onda 3 · R03-009 — l ordine annullato a metà non resta senza articoli', () => {
  it('IL CASO CHE ROMPEVA — la cancellazione dell ordine del forno cade: l ordine resta con i suoi articoli', async () => {
    stato.cancellaOrdineFallisce = true;
    const res = await ordina('cod-r03-009-caduta');
    expect(res.ok).toBe(false);
    const forno = ordineDelForno();
    expect(forno, 'la prova non ricrea il caso: il forno non ha un ordine rimasto').toBeTruthy();
    expect(
      articoliDi(forno!.id).map((a) => [a.product_id, a.quantity]),
      'l ordine rimasto in piedi ha perso gli articoli: la sua merce non tornerà più',
    ).toEqual([[PANE, 2]]);
  });

  it('controprova: se la cancellazione riesce, se ne vanno l ordine e i suoi articoli', async () => {
    const res = await ordina('cod-r03-009-riuscita');
    expect(res.status).toBe(409);
    expect(ordineDelForno()).toBeUndefined();
    expect(stato.articoli).toHaveLength(0);
  });
});
