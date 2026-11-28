import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 28/11/2026 (onda 3, R18-004) — DOPO UN RESO GIÀ RIMBORSATO IL SERVER NON NE ACCETTA UN ALTRO.
 *
 * La pagina dell'ordine diceva che dopo un reso rimborsato non se ne chiede un altro; la rotta
 * (app/api/returns/create) bloccava solo i resi APERTI e rispondeva 201. Palestra S06-P050: caso B
 * (reso REFUNDED, la pagina lo nega, il server lo accetta) e caso A (ordine rimborsato per intero
 * senza nessun reso, payment_status REFUNDED: la pagina offriva ancora «Richiedi reso»). Il negozio
 * riceveva una richiesta inutile, e un reso aperto ferma il bonifico del resto. Adesso la regola è una
 * (lib/ordini/un-altro-reso.ts) e la leggono rotta, modulo e pagina. Un reso RIFIUTATO resta come oggi
 * (si può richiedere): è una scelta, scritta nel referto.
 */

const UUID_ORDINE = '11111111-1111-4111-8111-111111111111';
const ARTICOLO_A = '22222222-2222-4222-8222-222222222222';
const ARTICOLO_B = '33333333-3333-4333-8333-333333333333';

type Riga = Record<string, unknown>;
const db: { ordine: Riga; resi: Riga[]; inseriti: Riga[] } = { ordine: {}, resi: [], inseriti: [] };

vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit: (_o: unknown, h: (c: { user: { id: string }; req: Request }) => unknown) =>
    (req: Request) => h({ user: { id: 'buyer-1' }, req }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: vi.fn(async () => undefined) }));
vi.mock('@/lib/ordini/campanella', () => ({ scriviCampanella: vi.fn(async () => undefined) }));

/** Una lettura di `returns` coi filtri applicati davvero (eq / in), letta con await o con limit+maybeSingle. */
function resi() {
  const filtri: Array<(r: Riga) => boolean> = [];
  const q: Record<string, unknown> = {};
  const righe = () => db.resi.filter((r) => filtri.every((f) => f(r)));
  q.select = () => q;
  q.eq = (c: string, v: unknown) => (filtri.push((r) => r[c] === v), q);
  q.in = (c: string, vs: unknown[]) => (filtri.push((r) => vs.includes(r[c])), q);
  q.limit = () => q;
  q.maybeSingle = async () => ({ data: righe()[0] ?? null, error: null });
  q.then = (ok: (x: unknown) => unknown) => Promise.resolve({ data: righe(), error: null }).then(ok);
  return q;
}

vi.mock('@/lib/supabase/server', () => {
  const server = {
    from: (t: string) => {
      if (t === 'orders') return { select: () => ({ eq: () => ({ single: async () => ({ data: { ...db.ordine }, error: null }) }) }) };
      if (t === 'order_items') {
        const q: Record<string, unknown> = {};
        q.select = () => q;
        q.eq = () => q;
        q.maybeSingle = async () => ({ data: { id: 'riga' }, error: null });
        return q;
      }
      return resi();
    },
  };
  const admin = {
    from: (t: string) => ({
      insert: (r: Riga) => {
        if (t === 'returns') db.inseriti.push(r);
        return { select: () => ({ single: async () => ({ data: { id: 'reso-nuovo' }, error: null }) }) };
      },
    }),
    auth: { admin: { getUserById: async () => ({ data: { user: { email: 'negozio@esempio.it' } } }) } },
  };
  return { getServerSupabase: async () => server, getAdminSupabase: () => admin };
});

import { POST } from '@/app/api/returns/create/route';
import { statoDelReso } from '@/app/orders/[id]/stato-del-reso';
import { percheNonSiChiedeUnAltroReso } from '@/lib/ordini/un-altro-reso';

async function chiedi(corpo: Riga = {}): Promise<{ status: number; messaggio?: string }> {
  const res = (await (POST as unknown as (r: Request) => Promise<Response>)(
    new Request('http://localhost/api/returns/create', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orderId: UUID_ORDINE, reason: 'DAMAGED', ...corpo }),
    }),
  ));
  const j = (await res.json()) as { error?: { message?: string } };
  return { status: res.status, messaggio: j.error?.message };
}

beforeEach(() => {
  db.ordine = {
    id: UUID_ORDINE, user_id: 'buyer-1', seller_id: 'seller-1', delivery_status: 'DELIVERED',
    delivered_at: new Date(Date.now() - 2 * 86_400_000).toISOString(), created_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    total_price: 45, payment_status: 'PAID',
  };
  db.resi = [];
  db.inseriti = [];
});

describe('R18-004 · la rotta che crea il reso segue la regola della pagina', () => {
  it('caso B: un reso dell intero ordine già rimborsato → 409, nessun reso nuovo', async () => {
    db.resi = [{ id: 'r1', order_id: UUID_ORDINE, status: 'REFUNDED', order_item_id: null }];
    const r = await chiedi();
    expect(r.status).toBe(409);
    expect(r.messaggio).toMatch(/già stato rimborsato/);
    expect(db.inseriti).toEqual([]);
  });

  it('caso A: ordine rimborsato per intero senza nessun reso (payment_status REFUNDED) → 409', async () => {
    db.ordine.payment_status = 'REFUNDED';
    const r = await chiedi();
    expect(r.status).toBe(409);
    expect(r.messaggio).toMatch(/rimborsato per intero/);
    expect(db.inseriti).toEqual([]);
  });

  it('articolo A già reso e rimborsato: di nuovo A no, B sì', async () => {
    db.resi = [{ id: 'r1', order_id: UUID_ORDINE, status: 'REFUNDED', order_item_id: ARTICOLO_A }];
    expect((await chiedi({ orderItemId: ARTICOLO_A })).status).toBe(409);
    expect(db.inseriti).toEqual([]);
    expect((await chiedi({ orderItemId: ARTICOLO_B })).status).toBe(201);
    expect(db.inseriti).toHaveLength(1);
  });

  it('un reso rifiutato o ritirato non ferma una nuova richiesta (la regola di oggi)', async () => {
    db.resi = [
      { id: 'r1', order_id: UUID_ORDINE, status: 'REJECTED', order_item_id: null },
      { id: 'r2', order_id: UUID_ORDINE, status: 'CANCELED', order_item_id: null },
    ];
    expect((await chiedi()).status).toBe(201);
  });

  it('un reso aperto: lo stesso no di prima', async () => {
    db.resi = [{ id: 'r1', order_id: UUID_ORDINE, status: 'REQUESTED', order_item_id: null }];
    const r = await chiedi();
    expect(r.status).toBe(400);
    expect(r.messaggio).toMatch(/richiesta di reso aperta/);
  });
});

describe('R18-004 · pagina e regola dicono lo stesso', () => {
  it('la pagina dell ordine: rimborsato per intero senza resi → niente «Richiedi reso»', () => {
    expect(statoDelReso([], 'REFUNDED')).toMatchObject({ sePuoChiederne: false });
    expect(statoDelReso([], 'PAID')).toBeNull();
  });

  it('un rimborso vecchio dell intero ordine non lo riapre un rifiuto più recente', () => {
    const elenco = [
      { id: 'r1', status: 'REFUNDED', created_at: '2026-11-20T10:00:00Z', order_item_id: null },
      { id: 'r2', status: 'REJECTED', created_at: '2026-11-21T10:00:00Z', order_item_id: null },
    ];
    expect(statoDelReso(elenco)?.sePuoChiederne).toBe(false);
    expect(percheNonSiChiedeUnAltroReso({ resi: elenco })).not.toBeNull();
  });

  it('dopo un rifiuto la pagina offre di nuovo il reso, e la rotta lo accetta', () => {
    const elenco = [{ id: 'r1', status: 'REJECTED', created_at: '2026-11-21T10:00:00Z', order_item_id: null }];
    expect(statoDelReso(elenco)?.sePuoChiederne).toBe(true);
    expect(percheNonSiChiedeUnAltroReso({ resi: elenco })).toBeNull();
  });
});
