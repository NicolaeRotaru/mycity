import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 3/12/2026 — Nicola scrive la partita IVA del negozio dal pannello Utenti, col titolare accanto
 * all'appuntamento (app/api/admin/users/[id]/partita-iva). Prima dal pannello si poteva solo leggerla.
 */
const db = vi.hoisted(() => ({
  profilo: null as Record<string, unknown> | null,
  scritture: 0,
  verbali: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: async (r: Record<string, unknown>) => { db.verbali.push(r); } }));
vi.mock('@/lib/api/middleware', () => ({
  withAdminAuthRateLimit: (_o: unknown, h: (c: unknown) => unknown) => async (req: Request) =>
    h({ req, user: { id: 'admin-1' }, params: { id: new URL(req.url).searchParams.get('id') } }),
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: db.profilo ? { ...db.profilo } : null, error: null }) }) }),
      update: (patch: Record<string, unknown>) => {
        const filtri: Array<(r: Record<string, unknown>) => boolean> = [];
        const b: Record<string, unknown> = {
          eq: (c: string, v: unknown) => { filtri.push((r) => r[c] === v); return b; },
          then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => {
            const r = db.profilo;
            const tocca = Boolean(r && filtri.every((f) => f(r)));
            if (tocca) { db.profilo = { ...r, ...patch }; db.scritture += 1; }
            return Promise.resolve({ error: null, count: tocca ? 1 : 0 }).then(ok, ko);
          },
        };
        return b;
      },
    }),
  }),
}));

import { POST } from '@/app/api/admin/users/[id]/partita-iva/route';
const INVIA = POST as unknown as (r: Request) => Promise<Response>;

const ID = '11111111-2222-4333-8444-555555555555';
const invia = (partitaIva: unknown, id = ID) =>
  INVIA(new Request(`http://x/api/admin/users/x/partita-iva?id=${id}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ partitaIva }),
  }));

// 01234567897 e 12345678903 hanno la cifra di controllo giusta.
const VALIDA = '01234567897';

beforeEach(() => {
  db.profilo = { id: ID, role: 'seller', approval_status: 'pending', business_vat_number: null };
  db.scritture = 0;
  db.verbali = [];
});

describe('la partita IVA scritta dallo staff', () => {
  it('scrive la partita IVA di un negozio in attesa che non ce l’ha, e la mette a verbale', async () => {
    const r = await invia(`IT ${VALIDA}`);
    expect(r.status).toBe(200);
    expect(db.profilo?.business_vat_number).toBe(VALIDA);
    expect(db.verbali).toHaveLength(1);
    expect(db.verbali[0]).toMatchObject({ action: 'kyc.partita_iva', targetId: ID, metadata: { prima: null, dopo: VALIDA } });
  });

  it('la corregge anche se c’è già, col valore di prima nel verbale', async () => {
    db.profilo = { ...db.profilo, approval_status: 'approved', business_vat_number: VALIDA };
    const r = await invia('12345678903');
    expect(r.status).toBe(200);
    expect(db.profilo?.business_vat_number).toBe('12345678903');
    expect(db.verbali[0]).toMatchObject({ metadata: { prima: VALIDA, dopo: '12345678903' } });
  });

  it('rifiuta una partita IVA con la cifra di controllo sbagliata, senza scrivere', async () => {
    const r = await invia('01234567890');
    expect(r.status).toBe(400);
    expect(db.scritture).toBe(0);
  });

  it('non la scrive su chi non è un negozio', async () => {
    db.profilo = { ...db.profilo, role: 'buyer' };
    const r = await invia(VALIDA);
    expect(r.status).toBe(409);
    expect(db.scritture).toBe(0);
  });

  it('un id che non è un uuid non arriva al database', async () => {
    const r = await invia(VALIDA, '------------------------------------');
    expect(r.status).toBe(400);
    expect(db.scritture).toBe(0);
  });
});
