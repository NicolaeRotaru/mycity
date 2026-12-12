/**
 * R02: nella chat Assistenza un prezzo fuori banda insieme a una sottocategoria che non c'è
 * deve arrivare al negoziante con il suo motivo, non come «Qualcosa non ha funzionato».
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { friendlyError, apiErrorMessage } from '@/lib/errors';

const db = vi.hoisted(() => ({
  prodotti: [] as Record<string, unknown>[],
  scritture: [] as Record<string, unknown>[],
  verdetto: { allowed: true } as { allowed: boolean; reason?: string },
  erroreCategorie: null as { code: string; message: string } | null,
  erroreProdotto: null as { code: string; message: string } | null,
  categorie: [
    { id: 'alim', name: 'Alimentari', slug: 'alimentari', parent_id: null },
    { id: 'pane', name: 'Pane e forno', slug: 'pane-e-forno', parent_id: 'alim' },
    { id: 'casa', name: 'Casa', slug: 'casa', parent_id: null },
  ],
}));

vi.mock('@/lib/funzioni-al-lancio', async (o) => ({ ...((await o()) as Record<string, unknown>), AI_NEGOZI_ACCESA: true }));
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (h: (ctx: { user: { id: string }; req: Request }) => unknown) => (req: Request) => h({ user: { id: 'forno-1' }, req }),
}));
vi.mock('@/lib/rate-limit', () => ({ rateLimitAsync: vi.fn(async () => ({ allowed: true, retryAfterSec: 0 })), getClientIp: () => '1.2.3.4' }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: async () => undefined }));
vi.mock('@/lib/ai/moderation', () => ({ classifyProductPolicy: async () => db.verdetto }));
vi.mock('@/lib/supabase/server', () => {
  const tabella = (nome: string) => {
    const f: Record<string, unknown> = {};
    let op: 'select' | 'update' = 'select';
    let valori: Record<string, unknown> = {};
    const risolvi = () => {
      if (nome === 'categories') {
        return db.erroreCategorie ? { data: null, error: db.erroreCategorie } : { data: db.categorie, error: null };
      }
      if (op === 'update') { db.scritture.push(valori); return { data: null, error: null }; }
      if (db.erroreProdotto) return { data: null, error: db.erroreProdotto };
      return { data: db.prodotti.find((p) => p.id === f.id) ?? null, error: null };
    };
    const q = {
      select: () => q, order: () => q,
      eq: (c: string, v: unknown) => { f[c] = v; return q; },
      update: (v: Record<string, unknown>) => { op = 'update'; valori = v; return q; },
      single: async () => risolvi(),
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(risolvi()).then(ok, ko),
    };
    return q;
  };
  return { getAdminSupabase: () => ({ from: tabella }) };
});

const prodotto = {
  id: 'p1', seller_id: 'forno-1', name: 'Focaccia', description: "Focaccia genovese all'olio, alta e morbida.",
  price: 3.5, compare_at_price: null, unit: 'pezzo', condition: 'nuovo', stock: 3, status: 'available',
  images: ['https://x.test/f.jpg'], tags: [], has_variants: false, category_id: 'pane',
  attributes: { allergeni: 'Glutine', ingredienti: 'farina, acqua, olio' },
};

async function applica(patch: Record<string, unknown>) {
  const { POST } = await import('@/app/api/ai/catalog-apply/route');
  const res = await POST(new Request('http://localhost/api/ai/catalog-apply', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ productId: 'p1', patch }),
  }) as never);
  return { status: res.status, json: await res.json() };
}

beforeEach(() => {
  db.scritture.length = 0;
  db.verdetto = { allowed: true };
  db.prodotti = [{ ...prodotto }];
});

// Quello che legge il negoziante: l'uscita della rotta passa dal vero `friendlyError`.
const letto = (json: unknown) => friendlyError(new Error(apiErrorMessage(json, 'Errore')));

describe('catalog-apply: più motivi insieme', () => {
  it('prezzo fuori banda e sottocategoria che non c\'è: si legge il prezzo e che c\'è altro', async () => {
    const r = await applica({ price: 9, category_slug: 'alimentari', subcategory_name: 'Pane artigianale di grano duro lavorato a mano' });
    expect(r.status).toBe(400);
    expect(db.scritture).toHaveLength(0);
    const frase = letto(r.json);
    expect(frase).not.toMatch(/Qualcosa non ha funzionato/i);
    expect(frase).toMatch(/prezzo NON applicato/);
    expect(frase).toMatch(/c’è altro: controlla la scheda/);
    expect(frase.length).toBeLessThan(200);
    // i motivi interi restano nel dettaglio
    expect(JSON.stringify(r.json)).toMatch(/Categoria NON cambiata/);
  });

  it('con un nome di sottocategoria normale si leggono tutti e due i motivi, senza coda', async () => {
    const r = await applica({ price: 9, category_slug: 'alimentari', subcategory_name: 'Panetteria' });
    expect(r.status).toBe(400);
    const frase = letto(r.json);
    expect(frase).toMatch(/prezzo NON applicato/);
    expect(frase).toMatch(/Categoria NON cambiata/);
    expect(frase).not.toMatch(/c’è altro/);
  });

  it('il primo motivo da solo troppo lungo: frase vera, accorciata, con la coda', async () => {
    db.verdetto = { allowed: false, reason: 'il testo parla di cose che su MyCity non si vendono e che il negozio non può mettere in vetrina '.repeat(3).trim() };
    const r = await applica({ name: 'Focaccia speciale', price: 9 });
    expect(r.status).toBe(400);
    expect(db.scritture).toHaveLength(0);
    const frase = letto(r.json);
    expect(frase).not.toMatch(/Qualcosa non ha funzionato/i);
    expect(frase).toMatch(/^Questa modifica non si può pubblicare/);
    expect(frase).toMatch(/…/);
    expect(frase).toMatch(/c’è altro: controlla la scheda/);
    expect(frase.length).toBeLessThan(200);
  });
});
