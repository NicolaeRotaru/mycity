import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R03-003 — Lo stato della cancellazione (GET /api/account/delete) con la lettura del profilo caduta non deve
 * rispondere «nessuna richiesta» (`pending: false`): risponde 503 e annota l'errore, come fa il POST.
 * Nessuna riga (PGRST116) e nessuna richiesta restano `pending: false`.
 */
const UTENTE = { id: 'u-1', email: 'anna@example.com' };
const stato = vi.hoisted(() => ({
  lettura: { data: null as unknown, error: null as null | { code?: string; message: string } },
  errori: [] as unknown[][],
}));

vi.mock('@/lib/api/middleware', () => ({
  withAuth: (handler: (ctx: { user: typeof UTENTE }) => unknown) => () => handler({ user: UTENTE }),
  withAuthRateLimit: (_o: unknown, handler: (ctx: { user: typeof UTENTE }) => unknown) => () => handler({ user: UTENTE }),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: (...a: unknown[]) => { stato.errori.push(a); }, warn: vi.fn(), info: vi.fn(), debug: vi.fn(), spesa: vi.fn() },
}));
vi.mock('@/lib/email/client', () => ({ sendEmail: async () => ({ ok: true, id: 'e' }) }));
vi.mock('@/lib/api/dopo-la-risposta', () => ({ dopoLaRisposta: (lavoro: () => Promise<void>) => { void lavoro(); } }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'order', 'limit', 'is', 'in']) q[m] = () => q;
    q.single = async () => stato.lettura;
    q.maybeSingle = async () => stato.lettura;
    q.then = (ok: (r: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
    return { from: () => q };
  },
}));

import { GET } from '@/app/api/account/delete/route';
const leggi = async () => {
  const r = await (GET as unknown as (req: Request) => Promise<Response>)(new Request('http://x'));
  return { status: r.status, corpo: (await r.json()) as Record<string, unknown> };
};

beforeEach(() => { stato.errori = []; stato.lettura = { data: null, error: null }; });

describe('R03-003 — lo stato della cancellazione con il database che non risponde', () => {
  it('lettura caduta: 503, mai pending false, e un log', async () => {
    stato.lettura = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
    const { status, corpo } = await leggi();
    expect(status).toBe(503);
    expect(corpo.pending).toBeUndefined();
    expect(stato.errori.length).toBe(1);
  });

  it('nessuna riga (PGRST116): resta «nessuna richiesta»', async () => {
    stato.lettura = { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } };
    const { status, corpo } = await leggi();
    expect(status).toBe(200);
    expect(corpo).toEqual({ pending: false });
  });

  it('profilo senza richiesta: pending false', async () => {
    stato.lettura = { data: { deletion_requested_at: null }, error: null };
    const { corpo } = await leggi();
    expect(corpo).toEqual({ pending: false });
  });

  it('richiesta registrata e lettura riuscita: pending true', async () => {
    stato.lettura = { data: { deletion_requested_at: new Date().toISOString() }, error: null };
    const { status, corpo } = await leggi();
    expect(status).toBe(200);
    expect(corpo.pending).toBe(true);
  });
});
