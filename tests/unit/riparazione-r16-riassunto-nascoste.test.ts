import { describe, it, expect, vi, beforeEach } from 'vitest';

/** R16-002 · le nascoste si tolgono prima del limite. */
type Riga = Record<string, unknown>;
const db = vi.hoisted(() => ({ righe: [] as Riga[], errore: null as null | { code: string; message: string }, senzaColonna: false, limite: 0 }));
const ai = vi.hoisted(() => ({ prompt: '' }));

vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (h: (c: { user: { id: string }; req: Request }) => unknown) => (req: Request) => h({ user: { id: 'utente-1' }, req }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/rate-limit', () => ({ rateLimitAsync: async () => ({ allowed: true }), getClientIp: () => '1.1.1.1' }));
vi.mock('@/lib/funzioni-al-lancio', async (orig) => ({ ...(await orig<Record<string, unknown>>()), AI_NEGOZI_ACCESA: true }));
vi.mock('@/lib/env', async (orig) => {
  const m = await orig<{ env: Record<string, unknown> }>();
  return { ...m, env: { ...m.env, anthropicKey: () => 'chiave-finta' } };
});
vi.mock('@/lib/ai/client', () => ({ MODELS: {}, AiConfigError: class extends Error {} }));
vi.mock('@/lib/ai/run', () => ({
  AiCallError: class extends Error {},
  mapAiError: () => new Response(null, { status: 502 }),
  runMessage: async (args: unknown) => { ai.prompt = JSON.stringify(args); throw new Error('fermo qui'); },
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      const filtri: Array<(r: Riga) => boolean> = [];
      let nomina = false;
      let limite = Infinity;
      const q: Record<string, unknown> = {};
      const esito = () => {
        if (tabella === 'products') return { data: [{ id: 'p', name: 'Torta', seller_id: 'utente-1' }], error: null };
        if (db.errore) return { data: null, error: db.errore };
        if (db.senzaColonna && nomina) return { data: null, error: { code: '42703', message: 'column reviews.nascosta_il does not exist' } };
        return { data: db.righe.filter((r) => filtri.every((f) => f(r))).slice(0, limite).map((r) => ({ ...r })), error: null };
      };
      q.select = (c: string) => { if (/nascosta_il/.test(c)) nomina = true; return q; };
      q.eq = (c: string, v: unknown) => { filtri.push((r) => !(c in r) || r[c] === v); return q; };
      q.is = (c: string, v: unknown) => { if (c === 'nascosta_il') nomina = true; filtri.push((r) => (r[c] ?? null) === v); return q; };
      q.order = () => q;
      q.limit = (n: number) => { limite = n; db.limite = n; return q; };
      q.single = async () => { const e = esito(); return { data: (e.data as Riga[])[0] ?? null, error: e.error }; };
      q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(esito()).then(ok, ko);
      return q;
    },
  }),
}));

import { POST } from '@/app/api/ai/reviews-summary/route';

const PRODOTTO = '00000000-0000-4000-8000-0000000000aa';
const chiedi = async () => {
  try {
    return await (POST as unknown as (r: Request) => Promise<Response>)(new Request('http://x/api/ai/reviews-summary', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ productId: PRODOTTO }),
    }));
  } catch { return null; /* l'AI finta si ferma */ }
};

beforeEach(() => { db.righe = []; db.errore = null; db.senzaColonna = false; ai.prompt = ''; });

describe('R16-002 · le nascoste si tolgono prima del limite', () => {
  it('100 nascoste più recenti non mangiano le recensioni visibili', async () => {
    db.righe = [
      ...Array.from({ length: 100 }, (_, i) => ({ product_id: PRODOTTO, rating: 1, comment: `NASC-${i}`, nascosta_il: '2026-12-03T00:00:00Z' })),
      { product_id: PRODOTTO, rating: 5, comment: 'TESTO-VISIBILE', nascosta_il: null },
    ];
    await chiedi();
    expect(ai.prompt).toContain('TESTO-VISIBILE');
    expect(ai.prompt).not.toContain('NASC-');
  });

  it('senza la colonna nuova si legge come prima', async () => {
    db.senzaColonna = true;
    db.righe = [{ product_id: PRODOTTO, rating: 5, comment: 'TESTO-VISIBILE' }];
    await chiedi();
    expect(ai.prompt).toContain('TESTO-VISIBILE');
  });
});
