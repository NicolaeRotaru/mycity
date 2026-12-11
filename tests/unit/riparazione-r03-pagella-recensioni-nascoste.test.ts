import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R03 — La pagella del negozio non conta le recensioni nascoste dallo staff.
 * La rotta legge col client di servizio (salta la regola di lettura): il filtro su nascosta_il
 * deve metterlo lei. Il database finto qui sotto applica davvero il filtro `.is('nascosta_il', null)`.
 */
const db = vi.hoisted(() => ({
  recensioni: [] as Array<{ rating: number; nascosta_il: string | null }>,
  senzaColonna: false,
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/api/middleware', () => ({
  withSellerAnchePendingRateLimit: (_o: unknown, gestore: (ctx: Record<string, unknown>) => unknown) =>
    (req: Request) => gestore({ user: { id: 'negozio-1' }, profile: {}, req, params: {} }),
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      let soloVisibili = false;
      let singola = false;
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        neq: () => q,
        in: () => q,
        order: () => q,
        limit: () => q,
        is: (k: string) => { if (k === 'nascosta_il') soloVisibili = true; return q; },
        maybeSingle: () => { singola = true; return q; },
        then: (ok: (v: unknown) => unknown) => {
          if (singola) return Promise.resolve({ data: { role: 'seller', visibile_senza_abbonamento: true, approval_status: 'approved', approved_at: '2026-11-01T00:00:00Z' }, error: null }).then(ok);
          if (tabella === 'store_reviews') {
            if (soloVisibili && db.senzaColonna) {
              return Promise.resolve({ data: null, error: { code: '42703', message: 'column store_reviews.nascosta_il does not exist' } }).then(ok);
            }
            const righe = db.recensioni.filter((r) => !soloVisibili || r.nascosta_il === null).map((r) => ({ rating: r.rating }));
            return Promise.resolve({ data: righe, error: null, count: righe.length }).then(ok);
          }
          return Promise.resolve({ data: [], error: null, count: 0 }).then(ok);
        },
      };
      return q;
    },
  }),
}));

async function numeri() {
  const { GET } = await import('@/app/api/seller/pagella/route');
  const r = await GET(new Request('https://mycity.example/api/seller/pagella') as never);
  const json = await r.json();
  return (json.data ?? json).numeri as { recensioni: number | null; votoMedio: number | null };
}

describe('pagella: le recensioni nascoste non contano', () => {
  beforeEach(() => {
    vi.resetModules();
    db.senzaColonna = false;
    db.recensioni = [
      { rating: 5, nascosta_il: null },
      { rating: 5, nascosta_il: null },
      { rating: 1, nascosta_il: '2026-12-01T10:00:00Z' },
    ];
  });

  it('conta e fa la media solo sulle recensioni visibili', async () => {
    const n = await numeri();
    expect(n.recensioni).toBe(2);
    expect(n.votoMedio).toBe(5);
  });

  it('se la colonna non c\'è ancora legge come prima, senza cadere', async () => {
    db.senzaColonna = true;
    const n = await numeri();
    expect(n.recensioni).toBe(3);
  });
});
