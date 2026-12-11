import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R03 — La rotta «accogli» dice con chiarezza se l'autore è stato avvisato:
 * false = la notifica è caduta, true = partita, null = la recensione non ha un autore da avvisare.
 */
type Riga = Record<string, unknown>;
const db = vi.hoisted(() => ({ tabelle: {} as Record<string, Riga[]>, notificaFallita: false }));

vi.mock('@/lib/api/middleware', () => ({
  withAdminAuth: (h: (c: { user: { id: string }; req: Request }) => unknown) => (req: Request) => h({ user: { id: 'staff-1' }, req }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: async () => {} }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      const filtri: Array<(r: Riga) => boolean> = [];
      let patch: Riga | null = null;
      let inserita = false;
      const q: Record<string, unknown> = {};
      const esito = () => {
        if (inserita) return { data: null, error: db.notificaFallita ? { message: 'giù' } : null };
        const trovate = (db.tabelle[tabella] ?? []).filter((r) => filtri.every((f) => f(r)));
        if (patch) for (const r of trovate) Object.assign(r, patch);
        return { data: trovate.map((r) => ({ ...r })), error: null };
      };
      q.select = () => q;
      q.eq = (c: string, v: unknown) => { filtri.push((r) => r[c] === v); return q; };
      q.is = (c: string, v: unknown) => { filtri.push((r) => (r[c] ?? null) === v); return q; };
      q.update = (p: Riga) => { patch = p; return q; };
      q.insert = () => { inserita = true; return q; };
      q.maybeSingle = async () => { const e = esito(); return { data: (e.data as Riga[] | null)?.[0] ?? null, error: e.error }; };
      q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(esito()).then(ok, ko);
      return q;
    },
  }),
}));

import { POST as accogli } from '@/app/api/admin/segnalazioni/accogli/route';

const SEGN = '00000000-0000-4000-8000-000000000042';
const REC = '00000000-0000-4000-8000-0000000000bb';
const chiama = () =>
  (accogli as unknown as (r: Request) => Promise<Response>)(new Request('http://x/api/admin/segnalazioni/accogli', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: SEGN }),
  }));

beforeEach(() => {
  db.notificaFallita = false;
  db.tabelle = {
    segnalazioni: [{ id: SEGN, tipo: 'recensione', oggetto_id: REC }],
    reviews: [{ id: REC, user_id: 'autore-1', product_id: 'p1', nascosta_il: null }],
    store_reviews: [],
    notifications: [],
  };
});

describe('R03 · autoreAvvisato', () => {
  it('notifica caduta: autoreAvvisato false (e la recensione è nascosta lo stesso)', async () => {
    db.notificaFallita = true;
    const corpo = await (await chiama()).json();
    expect(corpo.autoreAvvisato).toBe(false);
    expect(typeof db.tabelle.reviews[0].nascosta_il).toBe('string');
  });

  it('notifica partita: autoreAvvisato true', async () => {
    expect((await (await chiama()).json()).autoreAvvisato).toBe(true);
  });

  it('recensione senza autore: autoreAvvisato null, non false', async () => {
    db.tabelle.reviews[0].user_id = null;
    expect((await (await chiama()).json()).autoreAvvisato).toBeNull();
  });
});
