import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R03 — Rimettere visibile una recensione riporta «in esame» la segnalazione che era «accolta»:
 * la decisione e lo stato vero della recensione non devono dire due cose diverse.
 */
type Riga = Record<string, unknown>;
const db = vi.hoisted(() => ({ tabelle: {} as Record<string, Riga[]> }));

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
        if (inserita) return { data: null, error: null };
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
const chiama = (azione: 'togli' | 'rimetti') =>
  (accogli as unknown as (r: Request) => Promise<Response>)(new Request('http://x/api/admin/segnalazioni/accogli', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: SEGN, azione }),
  }));

beforeEach(() => {
  db.tabelle = {
    segnalazioni: [{ id: SEGN, tipo: 'recensione', oggetto_id: REC, stato: 'accolta', deciso_at: '2026-12-05T10:00:00Z' }],
    reviews: [{ id: REC, user_id: 'autore-1', product_id: 'p1', nascosta_il: '2026-12-05T10:00:00Z' }],
    store_reviews: [],
    notifications: [],
  };
});

describe('R03 · «rimetti» e la segnalazione', () => {
  it('rimette visibile la recensione e riporta la segnalazione «accolta» a «in esame»', async () => {
    const res = await chiama('rimetti');
    expect(res.status).toBe(200);
    expect(db.tabelle.reviews[0].nascosta_il).toBeNull();
    expect(db.tabelle.segnalazioni[0].stato).toBe('in_esame');
    expect(db.tabelle.segnalazioni[0].deciso_at).toBeNull();
  });

  it('una segnalazione già respinta non viene toccata', async () => {
    db.tabelle.segnalazioni[0].stato = 'respinta';
    await chiama('rimetti');
    expect(db.tabelle.segnalazioni[0].stato).toBe('respinta');
  });

  it('«togli» non cambia lo stato della segnalazione (lo registra la pagina)', async () => {
    db.tabelle.segnalazioni[0].stato = 'ricevuta';
    db.tabelle.reviews[0].nascosta_il = null;
    await chiama('togli');
    expect(db.tabelle.segnalazioni[0].stato).toBe('ricevuta');
  });
});
