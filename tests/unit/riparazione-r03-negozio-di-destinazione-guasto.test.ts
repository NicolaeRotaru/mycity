import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R03-008 — Caricare o spostare un prodotto per un negozio vero, con il database che non risponde, non deve dire
 * «Negozio di destinazione non valido»: il guasto si distingue (500 «riprova», con un log), il negozio che non è
 * un venditore resta 400.
 */
const stato = vi.hoisted(() => ({
  profilo: { data: null as unknown, error: null as null | { message: string } },
  errori: [] as unknown[][],
}));

vi.mock('@/lib/audit', () => ({ writeAudit: vi.fn(async () => {}) }));
vi.mock('@/lib/logger', () => ({ logger: { error: (...a: unknown[]) => { stato.errori.push(a); }, warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => {
      const b: Record<string, unknown> = {};
      Object.assign(b, {
        select: () => b, eq: () => b, insert: () => b, update: () => b,
        maybeSingle: async () => stato.profilo,
        single: async () => stato.profilo,
      });
      return b;
    },
  }),
}));
vi.mock('@/lib/api/middleware', () => ({
  withAdminAuth: (h: (c: unknown) => unknown) => async (req: Request) => h({ req, user: { id: 'admin-1' } }),
}));

const SELLER = '11111111-1111-4111-8111-111111111111';
const chiama = async (metodo: 'POST' | 'PATCH') => {
  const m = await import('@/app/api/admin/products/route');
  const corpo = metodo === 'POST' ? { seller_id: SELLER, name: 'Focaccia', price: 3 } : { id: '22222222-2222-4222-8222-222222222222', seller_id: SELLER };
  const r = await (m[metodo] as unknown as (r: Request) => Promise<Response>)(new Request('http://x', {
    method: metodo, headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo),
  }));
  return { status: r.status, testo: JSON.stringify(await r.json()) };
};

beforeEach(() => { stato.errori = []; });

describe.each(['POST', 'PATCH'] as const)('R03-008 — %s con il negozio da controllare', (metodo) => {
  it('database in guasto: 500 «riprova», non «negozio non valido», e un log', async () => {
    stato.profilo = { data: null, error: { message: 'canceling statement due to statement timeout' } };
    const { status, testo } = await chiama(metodo);
    expect(status).toBe(500);
    expect(testo).not.toContain('non valido');
    expect(testo).toContain('riprova');
    expect(stato.errori.length).toBe(1);
  });

  it('il profilo non è un venditore: resta 400 «negozio di destinazione non valido»', async () => {
    stato.profilo = { data: { role: 'customer' }, error: null };
    const { status, testo } = await chiama(metodo);
    expect(status).toBe(400);
    expect(testo).toContain('Negozio di destinazione non valido');
  });

  it('il profilo non esiste: 400 «negozio di destinazione non valido»', async () => {
    stato.profilo = { data: null, error: null };
    const { status } = await chiama(metodo);
    expect(status).toBe(400);
  });
});
