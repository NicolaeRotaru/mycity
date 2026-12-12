/**
 * Nel lavoro massivo, su un alimento vecchio in vendita senza allergeni, i soli attributi nuovi
 * (il peso) vengono scartati: la nota deve dire che le caratteristiche non sono state scritte e
 * quali, e NON «categoria non cambiata» (la categoria non era nella proposta).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const db = vi.hoisted(() => ({
  lavoro: null as Record<string, unknown> | null,
  prodotti: [] as Record<string, unknown>[],
  scritture: [] as { id: unknown; valori: Record<string, unknown> }[],
  categorie: [
    { id: 'alim', name: 'Alimentari', slug: 'alimentari', parent_id: null },
    { id: 'pane', name: 'Pane e forno', slug: 'pane-e-forno', parent_id: 'alim' },
    { id: 'casa', name: 'Casa', slug: 'casa', parent_id: null },
  ],
}));

vi.mock('@/lib/funzioni-al-lancio', async (o) => ({ ...((await o()) as Record<string, unknown>), AI_NEGOZI_ACCESA: true }));
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (h: (ctx: { user: { id: string }; req: Request }) => unknown) => (req: Request) => h({ user: { id: 'negozio-1' }, req }),
}));
vi.mock('@/lib/rate-limit', () => ({ rateLimitAsync: vi.fn(async () => ({ allowed: true, retryAfterSec: 0 })), getClientIp: () => '1.2.3.4' }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: async () => undefined }));
vi.mock('@/lib/ai/moderation', () => ({ classifyProductPolicy: async () => ({ allowed: true }) }));
vi.mock('@/lib/supabase/server', () => {
  type D = { op: 'select' | 'update'; valori: Record<string, unknown> | null; filtri: Record<string, unknown> };
  const risolvi = (t: string, d: D, una: boolean) => {
    if (t === 'categories') return { data: db.categorie, error: null };
    if (t === 'catalog_ai_jobs') {
      if (d.op === 'update') {
        if (d.filtri.status !== undefined && db.lavoro?.status !== d.filtri.status) return { data: [], error: null };
        db.lavoro = { ...db.lavoro, ...d.valori };
        return { data: [{ id: db.lavoro?.id }], error: null };
      }
      return { data: db.lavoro ? { ...db.lavoro } : null, error: null };
    }
    if (d.op === 'update') { db.scritture.push({ id: d.filtri.id, valori: d.valori ?? {} }); return { data: null, error: null }; }
    return { data: una ? null : db.prodotti, error: null };
  };
  const tabella = (nome: string) => {
    const d: D = { op: 'select', valori: null, filtri: {} };
    const q = {
      select: () => q, order: () => q, in: () => q,
      eq: (c: string, v: unknown) => { d.filtri[c] = v; return q; },
      update: (v: Record<string, unknown>) => { d.op = 'update'; d.valori = v; return q; },
      single: async () => risolvi(nome, d, true),
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(risolvi(nome, d, false)).then(ok, ko),
    };
    return q;
  };
  return { getAdminSupabase: () => ({ from: tabella }) };
});

import { POST } from '@/app/api/ai/catalog-batch/apply/route';

const focacciaVecchia = (id: string) => ({
  id, seller_id: 'negozio-1', name: 'Focaccia', description: "Focaccia genovese all'olio, alta e morbida.",
  price: 3.5, compare_at_price: null, unit: 'pezzo', condition: 'nuovo', stock: 3, status: 'available',
  images: ['https://x.test/f.jpg'], tags: [], has_variants: false, category_id: 'pane', attributes: {},
});
async function applica() {
  const res = await POST(new Request('http://localhost/api/ai/catalog-batch/apply', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jobId: 'l1', productIds: ['p1'] }),
  }) as never);
  return (await res.json()) as { esiti?: { esito: string; motivo?: string }[] };
}

beforeEach(() => { db.scritture.length = 0; });

describe('lotto: la nota dice cosa è stato tolto davvero', () => {
  it('solo il peso proposto: «caratteristiche non scritte (Peso / Quantità)», non «categoria non cambiata»', async () => {
    db.prodotti = [focacciaVecchia('p1')];
    db.lavoro = {
      id: 'l1', seller_id: 'negozio-1', operation: 'improve', status: 'ready',
      results: [{ product_id: 'p1', patch: { name: 'Focaccia genovese', attributes: { peso: '500 g' } } }],
    };
    const json = await applica();
    expect(db.scritture[0]?.valori).toMatchObject({ name: 'Focaccia genovese' });
    expect(db.scritture[0]?.valori).not.toHaveProperty('attributes');
    const e = json.esiti?.[0];
    expect(e?.esito).toBe('applicato');
    expect(e?.motivo).toMatch(/caratteristiche non scritte \(Peso/);
    expect(e?.motivo).toMatch(/mancano: .*Allergeni/);
    expect(e?.motivo).not.toMatch(/categoria non cambiata/);
  });

  it('categoria cambiata e peso: la nota nomina tutte e due', async () => {
    db.prodotti = [{ ...focacciaVecchia('p1'), category_id: 'casa' }];
    db.lavoro = {
      id: 'l1', seller_id: 'negozio-1', operation: 'improve', status: 'ready',
      results: [{ product_id: 'p1', patch: { name: 'Focaccia genovese', category_slug: 'alimentari', attributes: { peso: '500 g' } } }],
    };
    const json = await applica();
    const motivo = json.esiti?.[0]?.motivo ?? '';
    expect(motivo).toMatch(/categoria non cambiata/);
    expect(motivo).toMatch(/caratteristiche non scritte \(Peso/);
  });
});
