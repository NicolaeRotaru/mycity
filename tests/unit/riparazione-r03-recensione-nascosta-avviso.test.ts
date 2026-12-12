import { describe, it, expect, vi, beforeEach } from 'vitest';

/** R03-009 — l'avviso all'autore di una recensione nascosta dice il motivo e come contestare. */
type Riga = Record<string, unknown>;
const db = vi.hoisted(() => ({ tabelle: {} as Record<string, Riga[]>, notifiche: [] as Riga[] }));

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
      let inserita: Riga | null = null;
      const q: Record<string, unknown> = {};
      const esito = () => {
        if (inserita) { db.notifiche.push(inserita); return { data: null, error: null }; }
        const trovate = (db.tabelle[tabella] ?? []).filter((r) => filtri.every((f) => f(r)));
        if (patch) for (const r of trovate) Object.assign(r, patch);
        return { data: trovate.map((r) => ({ ...r })), error: null };
      };
      q.select = () => q;
      q.eq = (c: string, v: unknown) => { filtri.push((r) => r[c] === v); return q; };
      q.is = (c: string, v: unknown) => { filtri.push((r) => (r[c] ?? null) === v); return q; };
      q.update = (p: Riga) => { patch = p; return q; };
      q.insert = (p: Riga) => { inserita = p; return q; };
      q.maybeSingle = async () => { const e = esito(); return { data: (e.data as Riga[])[0] ?? null, error: e.error }; };
      q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(esito()).then(ok, ko);
      return q;
    },
  }),
}));

import { POST as accogli } from '@/app/api/admin/segnalazioni/accogli/route';
import { COME_CONTESTARE } from '@/lib/admin/segnalazioni-testi';

const SEGN = '00000000-0000-4000-8000-000000000042';
const REC = '00000000-0000-4000-8000-0000000000bb';
const chiama = (extra: Riga) =>
  (accogli as unknown as (r: Request) => Promise<Response>)(new Request('http://x/api/admin/segnalazioni/accogli', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: SEGN, ...extra }),
  }));

beforeEach(() => {
  db.notifiche.length = 0;
  db.tabelle = {
    segnalazioni: [{ id: SEGN, tipo: 'recensione', oggetto_id: REC }],
    reviews: [{ id: REC, user_id: 'autore-1', product_id: 'p1', nascosta_il: null }],
    store_reviews: [],
  };
});

describe('R03-009 · avviso all\'autore della recensione nascosta', () => {
  it('contiene il motivo dello staff e come contestare', async () => {
    await chiama({ motivo: 'scritta da un concorrente' });
    const body = String(db.notifiche[0].body);
    expect(body).toContain('scritta da un concorrente');
    expect(body).toContain(COME_CONTESTARE);
  });
  it('senza motivo usa il testo di ripiego e come contestare', async () => {
    await chiama({});
    const body = String(db.notifiche[0].body);
    expect(body).toContain('Segnalazione accolta dallo staff');
    expect(body).toContain(COME_CONTESTARE);
  });
  it('con «rimetti» dice che la decisione è stata rivista', async () => {
    db.tabelle.reviews[0].nascosta_il = '2026-12-01';
    await chiama({ azione: 'rimetti' });
    expect(String(db.notifiche[0].body)).toContain('rivista');
  });
});
