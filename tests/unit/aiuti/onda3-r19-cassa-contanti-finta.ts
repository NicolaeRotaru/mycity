/**
 * Onda 3 (R19) — Il database finto delle prove della rotta dei contanti di R19.
 *
 * Preso dalla prova sorella contanti-lo-stesso-carrello-giorni-dopo-e-un-ordine-nuovo: chiave
 * primaria vera sugli ordini e sulle chiavi del tentativo, filtri veri sulle colonne che contano.
 * In più conosce il carrello salvato (`user_carts`, con la scrittura condizionata a `updated_at`
 * di lib/carrello-sul-server.ts) e la rubrica (`user_addresses`). Le prove montano i loro
 * `vi.mock` e prendono il client da qui (`clientFinto`).
 */
export type Riga = Record<string, unknown>;

export const CLIENTE = 'cliente-1';
export const FORNO = 'aaaaaaaa-0000-4000-8000-000000000001';
export const FIORAIO = 'bbbbbbbb-0000-4000-8000-000000000002';
export const PANE = '11111111-1111-4111-8111-111111111111';
export const FIORI = '22222222-2222-4222-8222-222222222222';
/** Piazza Cavalli, Piacenza. */
export const PIACENZA = { lat: 45.0526, lng: 9.6929 };

export const mondo = {
  tabelle: {} as Record<string, Riga[]>,
  /** Le scritture viste, tabella per tabella (per le prove che guardano chi ha scritto cosa). */
  scritture: [] as Array<{ tabella: string; op: string; valori: Riga; filtri: Array<[string, unknown]> }>,
};

const PRODOTTI: Riga[] = [
  { id: PANE, seller_id: FORNO, name: 'Pane', price: 4, stock: 50, has_variants: false, images: [], status: 'available' },
  { id: FIORI, seller_id: FIORAIO, name: 'Fiori', price: 9, stock: 50, has_variants: false, images: [], status: 'available' },
];

/** Le colonne su cui ogni tabella filtra davvero: le altre condizioni non toccano questi dati. */
const COLONNE: Record<string, string[]> = {
  orders: ['id', 'user_id', 'payment_method', 'created_at', 'delivery_slot'],
  order_items: ['order_id'],
  cod_checkout_attempts: ['chiave', 'user_id'],
  profiles: ['id'],
  seller_public_profiles: ['id'],
  products: ['id'],
  user_carts: ['user_id', 'updated_at'],
  user_addresses: ['user_id', 'id', 'lat', 'lng'],
};

export function nuovoMondo(iniziali: Record<string, Riga[]> = {}): void {
  mondo.tabelle = {
    orders: [],
    order_items: [],
    cod_checkout_attempts: [],
    profiles: [],
    notifications: [],
    seller_public_profiles: [
      { id: FORNO, store_name: 'Pane Quotidiano', store_lat: PIACENZA.lat, store_lng: PIACENZA.lng, store_hours: null },
      { id: FIORAIO, store_name: 'Fiori di Via Roma', store_lat: PIACENZA.lat, store_lng: PIACENZA.lng, store_hours: null },
    ],
    products: PRODOTTI.map((p) => ({ ...p })),
    user_carts: [],
    user_addresses: [],
    ...iniziali,
  };
  mondo.scritture = [];
}

function tavola(nome: string) {
  const filtri: Array<(r: Riga) => boolean> = [];
  const filtriVisti: Array<[string, unknown]> = [];
  let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
  let valori: Riga[] = [];
  let conRighe = false;
  const righe = () => (mondo.tabelle[nome] ??= []);
  const tieni = (c: string, f: (r: Riga) => boolean, v: unknown) => {
    filtriVisti.push([c, v]);
    if ((COLONNE[nome] ?? []).includes(c)) filtri.push(f);
  };
  const b: Record<string, unknown> = {};
  for (const m of ['order', 'limit', 'gt', 'lt', 'lte', 'filter', 'not', 'or', 'upsert', 'neq']) b[m] = () => b;
  b.select = () => ((conRighe = true), b);
  b.eq = (c: string, v: unknown) => (tieni(c, (r) => r[c] === v, v), b);
  b.is = (c: string, v: unknown) => (tieni(c, (r) => (r[c] ?? null) === v, v), b);
  b.in = (c: string, v: unknown[]) => (tieni(c, (r) => v.includes(r[c]), v), b);
  b.gte = (c: string, v: unknown) => (tieni(c, (r) => String(r[c]) >= String(v), v), b);
  b.insert = (v: Riga | Riga[]) => ((op = 'insert'), (valori = Array.isArray(v) ? v : [v]), b);
  b.update = (v: Riga) => ((op = 'update'), (valori = [v]), b);
  b.delete = () => ((op = 'delete'), b);
  const scelte = () => righe().filter((r) => filtri.every((f) => f(r)));
  const esegui = (): { data: unknown; error: unknown; count?: number } => {
    if (op !== 'select') mondo.scritture.push({ tabella: nome, op, valori: valori[0] ?? {}, filtri: filtriVisti });
    if (op === 'insert') {
      const nate: Riga[] = [];
      for (const v of valori) {
        if (nome === 'orders') {
          const id = (v.id as string | undefined) ?? `ord-${righe().length + 1}`;
          if (righe().some((o) => o.id === id)) return { data: null, error: { code: '23505', message: 'duplicate key orders_pkey' } };
          const riga = { ...v, id, created_at: new Date().toISOString() };
          righe().push(riga);
          nate.push(riga);
          continue;
        }
        if (nome === 'cod_checkout_attempts' && righe().some((t) => t.chiave === v.chiave)) {
          return { data: null, error: { code: '23505', message: 'duplicate key' } };
        }
        const riga = { ...v, created_at: (v.created_at as string | undefined) ?? new Date().toISOString() };
        righe().push(riga);
        nate.push(riga);
      }
      return { data: conRighe ? nate : null, error: null };
    }
    if (op === 'update') {
      const toccate = scelte();
      for (const r of toccate) Object.assign(r, valori[0]);
      return { data: conRighe ? toccate.map((r) => ({ ...r })) : null, error: null, count: toccate.length };
    }
    if (op === 'delete') {
      const via = new Set(scelte());
      const tutte = righe();
      for (let i = tutte.length - 1; i >= 0; i--) if (via.has(tutte[i])) tutte.splice(i, 1);
      return { data: null, error: null };
    }
    const lette = scelte().map((r) => ({ ...r }));
    return { data: lette, error: null, count: lette.length };
  };
  const uno = () => {
    const e = esegui();
    return Array.isArray(e.data) ? { data: e.data[0] ?? null, error: e.error } : e;
  };
  b.single = () => Promise.resolve(uno());
  b.maybeSingle = () => Promise.resolve(uno());
  b.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(esegui()).then(ok, ko);
  return b;
}

/** Il modulo finto di `@/lib/supabase/server`. */
export function moduloSupabaseFinto() {
  return {
    getAdminSupabase: () => ({
      from: tavola,
      rpc: () => Promise.resolve({ data: null, error: null }),
      auth: { admin: { getUserById: async () => ({ data: { user: { email: 'negozio@test.it' } } }) } },
    }),
    getServerSupabase: async () => ({ from: tavola }),
  };
}

/** Il modulo finto di `@/lib/api/middleware`: il cliente collegato, con l'email confermata. */
export function moduloMiddlewareFinto() {
  return {
    withAuthRateLimit:
      (_o: unknown, h: (ctx: { user: Riga; profile: unknown; req: unknown }) => unknown) =>
      (req: unknown) =>
        h({
          user: { id: CLIENTE, email: 'cliente@test.it', email_confirmed_at: '2026-01-01T00:00:00Z' },
          profile: { role: 'buyer', is_approved: true },
          req,
        }),
    assertCanPurchase: () => null,
  };
}

export const AL_FORNO = { sellerId: FORNO, items: [{ productId: PANE, quantity: 2 }] };
export const AL_FIORAIO = { sellerId: FIORAIO, items: [{ productId: FIORI, quantity: 1 }] };

export type Consegna = { fullName: string; address: string; city: string; zip: string; phone: string };
export const A_CASA_DI_MARIA: Consegna = { fullName: 'Maria Rossi', address: 'Via Emilia 1', city: 'Piacenza', zip: '29121', phone: '3331234567' };

/** Un «Ordina» in contanti, con la rotta vera. */
export async function ordina(opzioni: {
  chiave?: string;
  gruppi?: Array<{ sellerId: string; items: Array<{ productId: string; quantity: number }> }>;
  fascia?: string;
  consegna?: Consegna;
  ritiro?: boolean;
}) {
  const { POST } = await import('@/app/api/orders/cod/route');
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opzioni.chiave) headers['idempotency-key'] = opzioni.chiave;
  const req = new Request('http://localhost/api/orders/cod', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      groups: opzioni.gruppi ?? [AL_FORNO],
      delivery: opzioni.consegna ?? A_CASA_DI_MARIA,
      pickupInStore: opzioni.ritiro ?? false,
      deliverySlot: opzioni.ritiro ? null : opzioni.fascia,
      useCredit: false,
    }),
  });
  const res = await (POST as unknown as (r: never) => Promise<Response>)(req as never);
  const corpo = (await res.json()) as Riga & { data?: { orderIds?: string[] }; orderIds?: string[]; error?: { message?: string } };
  return { res, corpo, ids: corpo.data?.orderIds ?? corpo.orderIds ?? [] };
}
