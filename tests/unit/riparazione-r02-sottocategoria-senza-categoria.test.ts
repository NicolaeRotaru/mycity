/**
 * R02: su un prodotto senza categoria, una sottocategoria che non c'è scrive la sola radice:
 * la chat lo dice, come fa il modulo, invece di «Modifiche salvate».
 * La frase non entra nei `rifiutati` di `resolveAiPatch`: li leggono anche il piano dell'AD e
 * l'anteprima admin delle schede dalle foto, che la mostravano due volte e a Nicola con le parole per il negozio.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { esitoModificaDallaChat, resolveAiPatch, type CategoryRow } from '@/lib/products/aiPatch';
import { cosaEntraDallaScheda } from '@/lib/products/schede-dalle-foto-server';
import { pianoDelLavoro, type ProdottoDelNegozio } from '@/lib/ad/richieste-dei-negozi-server';
import type { ProductRow } from '@/lib/products/aiSnapshot';
const db = vi.hoisted(() => ({
  prodotti: [] as Record<string, unknown>[],
  scritture: [] as Record<string, unknown>[],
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
vi.mock('@/lib/ai/moderation', () => ({ classifyProductPolicy: async () => ({ allowed: true }) }));
vi.mock('@/lib/supabase/server', () => {
  const tabella = (nome: string) => {
    const f: Record<string, unknown> = {};
    let op: 'select' | 'update' = 'select';
    let valori: Record<string, unknown> = {};
    const risolvi = () => {
      if (nome === 'categories') {
        return db.erroreCategorie ? { data: null, error: db.erroreCategorie } : { data: db.categorie, error: null };
      }
      if (op === 'update') { db.scritture.push(valori); return { data: { ...db.prodotti[0], ...valori }, error: null }; }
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


const bozza = {
  id: 'p1', seller_id: 'forno-1', name: 'Vaso di terracotta', description: 'Vaso fatto a mano, alto 30 cm.',
  price: 12, compare_at_price: null, unit: 'pezzo', condition: 'nuovo', stock: 3, status: 'draft',
  images: ['https://x.test/v.jpg'], tags: [], has_variants: false, category_id: null, attributes: {},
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
  db.prodotti = [{ ...bozza }];
});

describe('sottocategoria che non c\'è su un prodotto senza categoria', () => {
  it('la chat scrive la radice e dice che la sottocategoria va scelta a mano', async () => {
    const r = await applica({ category_slug: 'casa', subcategory_name: 'Giardinaggio' });
    expect(r.status).toBe(200);
    expect(db.scritture[0]).toMatchObject({ category_id: 'casa' });
    const esito = esitoModificaDallaChat(r.json);
    expect(esito.tipo).toBe('avviso');
    expect(esito.testo).toMatch(/non c'è la sottocategoria «Giardinaggio»/);
  });

  it('resolveAiPatch scrive la radice ma non mette la frase fra i rifiuti, che leggono anche AD e anteprima admin', () => {
    const { update, rifiutati } = resolveAiPatch({
      patch: { category_slug: 'casa', subcategory_name: 'Giardinaggio' },
      current: { attributes: null, category_id: null, has_variants: false, price: 12 },
      categories: db.categorie as CategoryRow[],
    });
    expect(update.category_id).toBe('casa');
    expect(rifiutati.map((x) => x.motivo).join(' ')).not.toMatch(/Giardinaggio/);
  });

  it('l\'anteprima admin delle schede dalle foto non mostra a Nicola la frase scritta per il negozio', () => {
    const esito = cosaEntraDallaScheda({
      proposta: { description: 'Vaso di terracotta fatto a mano, alto trenta centimetri.', category_slug: 'casa', subcategory_name: 'Giardinaggio' },
      bozzaIniziale: null,
      attuale: bozza as unknown as ProductRow,
      categorie: db.categorie as CategoryRow[],
    });
    expect(esito.update.category_id).toBe('casa');
    expect(esito.rifiutati.map((x) => x.motivo).join(' ')).not.toMatch(/Giardinaggio/);
  });

  it('nel piano dell\'AD la sottocategoria che non c\'è compare una volta sola', () => {
    const piano = pianoDelLavoro({
      proposta: { riassunto: 'Categoria', messaggio: 'Ho messo la categoria', prodotti: [{ product_id: 'p1', cambia: { category_slug: 'casa', subcategory_name: 'Giardinaggio' } }] },
      sellerId: 'forno-1',
      prodotti: [bozza as unknown as ProdottoDelNegozio],
      categorie: db.categorie as CategoryRow[],
      descrizioneNegozio: null,
    });
    const sullaSottocategoria = piano.prodotti[0].problemi.filter((p) => /Giardinaggio/.test(p));
    expect(sullaSottocategoria).toHaveLength(1);
  });

  it('con la sottocategoria giusta non c\'è nessun avviso', async () => {
    db.categorie.push({ id: 'giard', name: 'Giardinaggio', slug: 'giardinaggio', parent_id: 'casa' });
    const r = await applica({ category_slug: 'casa', subcategory_name: 'Giardinaggio' });
    expect(esitoModificaDallaChat(r.json).tipo).toBe('successo');
    db.categorie.pop();
  });
});
