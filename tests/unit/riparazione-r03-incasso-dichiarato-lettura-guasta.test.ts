import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R03-004 — Registrare i contanti dichiarati dal fattorino con il database in guasto non deve rispondere
 * «Ordine non trovato»: risponde 500 «riprova» e annota l'errore. Un ordine davvero assente resta 404.
 */
const stato = vi.hoisted(() => ({
  lettura: { data: null as unknown, error: null as null | { message: string } },
  errori: [] as unknown[][],
  scritture: 0,
}));

vi.mock('@/lib/audit', () => ({ writeAudit: vi.fn(async () => {}) }));
vi.mock('@/lib/logger', () => ({ logger: { error: (...a: unknown[]) => { stato.errori.push(a); }, warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'is', 'in']) q[m] = () => q;
    q.maybeSingle = async () => stato.lettura;
    q.update = () => { stato.scritture++; return q; };
    return { from: () => q };
  },
}));
vi.mock('@/lib/api/middleware', () => ({
  withAdminAuthRateLimit: (_o: unknown, h: (c: unknown) => unknown) => async (req: Request) => h({ req, user: { id: 'admin-1' } }),
}));

const chiama = async () => {
  const { POST } = await import('@/app/api/admin/cod-incasso-dichiarato/route');
  const r = await (POST as unknown as (r: Request) => Promise<Response>)(new Request('http://x', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ orderId: '11111111-1111-4111-8111-111111111111', cashCollectedCents: 2400, nota: 'Dichiarati a voce dal fattorino' }),
  }));
  return { status: r.status, testo: JSON.stringify(await r.json()) };
};

beforeEach(() => { stato.errori = []; stato.scritture = 0; });

describe('R03-004 — la lettura dell\'ordine in guasto', () => {
  it('guasto: 500 «riprova», non «Ordine non trovato», un log, nessuna scrittura', async () => {
    stato.lettura = { data: null, error: { message: 'canceling statement due to statement timeout' } };
    const { status, testo } = await chiama();
    expect(status).toBe(500);
    expect(testo).not.toContain('Ordine non trovato');
    expect(testo).toContain('riprova');
    expect(stato.errori.length).toBe(1);
    expect(stato.scritture).toBe(0);
  });

  it('ordine davvero assente: resta 404 «Ordine non trovato»', async () => {
    stato.lettura = { data: null, error: null };
    const { status, testo } = await chiama();
    expect(status).toBe(404);
    expect(testo).toContain('Ordine non trovato');
  });
});
