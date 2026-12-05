import { describe, it, expect, vi, beforeEach } from 'vitest';

/** R16-003 — la pagella del negozio non conta le recensioni nascoste dallo staff. */
type Riga = Record<string, unknown>;
const db = vi.hoisted(() => ({ recensioni: [] as Riga[], senzaColonna: false }));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/api/middleware', () => ({
  withSellerAnchePendingRateLimit: (_o: unknown, h: (c: Record<string, unknown>) => unknown) =>
    (req: Request) => h({ user: { id: 'negozio-1' }, profile: {}, req, params: {} }),
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      const filtri: Array<(r: Riga) => boolean> = [];
      let nomina = false;
      let singola = false;
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = (c: string, v: unknown) => { filtri.push((r) => !(c in r) || r[c] === v); return q; };
      q.neq = () => q;
      q.is = (c: string, v: unknown) => { if (c === 'nascosta_il') nomina = true; filtri.push((r) => (r[c] ?? null) === v); return q; };
      q.in = () => q; q.order = () => q; q.limit = () => q;
      q.maybeSingle = () => { singola = true; return q; };
      q.then = (ok: (v: unknown) => unknown) => {
        if (singola) return Promise.resolve({ data: { role: 'seller', visibile_senza_abbonamento: true, approval_status: 'approved', approved_at: '2026-11-01T00:00:00Z' }, error: null }).then(ok);
        if (tabella === 'store_reviews') {
          if (db.senzaColonna && nomina) return Promise.resolve({ data: null, error: { code: '42703', message: 'column store_reviews.nascosta_il does not exist' } }).then(ok);
          const righe = db.recensioni.filter((r) => filtri.every((f) => f(r)));
          return Promise.resolve({ data: righe, error: null, count: righe.length }).then(ok);
        }
        return Promise.resolve({ data: [], error: null, count: 0 }).then(ok);
      };
      return q;
    },
  }),
}));

beforeEach(() => {
  vi.resetModules();
  db.senzaColonna = false;
  db.recensioni = [
    { store_id: 'negozio-1', rating: 5, nascosta_il: null },
    { store_id: 'negozio-1', rating: 1, nascosta_il: '2026-12-03T00:00:00Z' },
    { store_id: 'negozio-1', rating: 1, nascosta_il: '2026-12-03T00:00:00Z' },
  ];
});

const leggi = async () => {
  const { GET } = await import('@/app/api/seller/pagella/route');
  const r = await GET(new Request('https://mycity.example/api/seller/pagella') as never);
  return (await r.json()) as { data: { numeri: { recensioni: number | null; votoMedio: number | null } } };
};

describe('R16-003 · la pagella e le recensioni nascoste', () => {
  it('le nascoste non entrano né nel conto né nella media', async () => {
    const { data } = await leggi();
    expect(data.numeri.recensioni).toBe(1);
    expect(data.numeri.votoMedio).toBe(5);
  });

  it('senza la colonna nuova si legge come prima', async () => {
    db.senzaColonna = true;
    const { data } = await leggi();
    expect(data.numeri.recensioni).toBe(3);
  });
});
