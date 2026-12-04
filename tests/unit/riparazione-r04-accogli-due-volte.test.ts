import { describe, it, expect, vi, beforeEach } from 'vitest';

/** R04-009 — accogliere due volte non riscrive la data di quando è stata nascosta e non rimanda l'avviso. */
type Riga = Record<string, unknown>;
const db = vi.hoisted(() => ({ tabelle: {} as Record<string, Riga[]>, operazioni: [] as Array<{ tabella: string; op: string; dati?: unknown }> }));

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
      let inserita: unknown = null;
      const q: Record<string, unknown> = {};
      const esito = () => {
        if (inserita) { db.operazioni.push({ tabella, op: 'insert', dati: inserita }); return { data: null, error: null }; }
        const trovate = (db.tabelle[tabella] ?? []).filter((r) => filtri.every((f) => f(r)));
        if (patch) { db.operazioni.push({ tabella, op: 'update', dati: patch }); for (const r of trovate) Object.assign(r, patch); }
        return { data: trovate.map((r) => ({ ...r })), error: null };
      };
      q.select = () => q;
      q.eq = (c: string, v: unknown) => { filtri.push((r) => r[c] === v); return q; };
      q.is = (c: string, v: unknown) => { filtri.push((r) => (r[c] ?? null) === v); return q; };
      q.update = (p: Riga) => { patch = p; return q; };
      q.insert = (p: unknown) => { inserita = p; return q; };
      q.maybeSingle = async () => { const e = esito(); return { data: (e.data as Riga[])[0] ?? null, error: e.error }; };
      q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(esito()).then(ok, ko);
      return q;
    },
  }),
}));

import { POST as accogli } from '@/app/api/admin/segnalazioni/accogli/route';

const SEGN = '00000000-0000-4000-8000-000000000042';
const REC = '00000000-0000-4000-8000-0000000000bb';
const chiama = (extra: Riga = {}) =>
  (accogli as unknown as (r: Request) => Promise<Response>)(new Request('http://x/api/admin/segnalazioni/accogli', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: SEGN, ...extra }),
  }));
const notifiche = () => db.operazioni.filter((o) => o.tabella === 'notifications');

beforeEach(() => {
  db.operazioni.length = 0;
  db.tabelle = {
    segnalazioni: [{ id: SEGN, tipo: 'recensione', oggetto_id: REC }],
    reviews: [{ id: REC, user_id: 'autore-1', product_id: 'p1', nascosta_il: null }],
    store_reviews: [],
    notifications: [],
  };
});

describe('R04-009 · accogliere due volte', () => {
  it('il secondo «togli» non riscrive nascosta_il e non manda un secondo avviso', async () => {
    expect((await chiama()).status).toBe(200);
    const prima = db.tabelle.reviews[0].nascosta_il;
    expect(typeof prima).toBe('string');
    expect(notifiche()).toHaveLength(1);

    const res = await chiama();
    expect(res.status).toBe(200);
    expect(db.tabelle.reviews[0].nascosta_il).toBe(prima);
    expect(notifiche()).toHaveLength(1);
  });

  it('una recensione già nascosta in partenza tiene la sua data', async () => {
    db.tabelle.reviews[0].nascosta_il = '2026-12-01T10:00:00.000Z';
    expect((await chiama()).status).toBe(200);
    expect(db.tabelle.reviews[0].nascosta_il).toBe('2026-12-01T10:00:00.000Z');
    expect(notifiche()).toHaveLength(0);
  });

  it('«rimetti» funziona ancora su una recensione nascosta', async () => {
    db.tabelle.reviews[0].nascosta_il = '2026-12-01T10:00:00.000Z';
    expect((await chiama({ azione: 'rimetti' })).status).toBe(200);
    expect(db.tabelle.reviews[0].nascosta_il).toBeNull();
    expect(notifiche()).toHaveLength(1);
  });
});
