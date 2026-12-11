import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Il caricamento da file usa i tetti veri del database (nome 120, descrizione 4000): una riga troppo lunga si
 * ferma alla rotta, col suo numero, invece di far cadere il file intero al database con un messaggio che parla di una scheda.
 */
const stato = vi.hoisted(() => ({ scritte: [] as Array<Record<string, unknown>>, erroreInsert: null as null | { code: string; message: string } }));

vi.mock('@/lib/funzioni-al-lancio', async (orig) => ({ ...(await orig<Record<string, unknown>>()), CARICAMENTO_DA_FILE_ACCESO: true }));
vi.mock('@/lib/audit', () => ({ writeAudit: async () => undefined }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
const CATEGORIE = [{ id: 'cat-abb', slug: 'abbigliamento', parent_id: null }];
const supaUtente = {
  from: (t: string) => (t === 'categories'
    ? { select: async () => ({ data: CATEGORIE, error: null }) }
    : { insert: async (righe: Array<Record<string, unknown>>) => { if (stato.erroreInsert) return { error: stato.erroreInsert }; stato.scritte.push(...righe); return { error: null }; } }),
};
vi.mock('@/lib/api/middleware', () => ({
  withSellerAnchePendingRateLimit: (_o: unknown, h: (a: unknown) => unknown) => (req: unknown) =>
    h({ req, user: { id: 'negozio-1' }, profile: { role: 'seller', is_approved: true }, supaUtente, params: {} }),
}));

async function manda(righe: unknown[]) {
  const { POST } = await import('@/app/api/seller/products/import/route');
  const res = await (POST as unknown as (r: Request) => Promise<Response>)(new Request('http://x/api/seller/products/import', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ righe }),
  }));
  return { status: res.status, corpo: (await res.json()) as { error?: unknown; data?: unknown } & Record<string, unknown> };
}

const RIGA = { name: 'T-shirt cotone', description: '100% cotone biologico, taglie S-XL, lavabile a 30 gradi', price: 19.9, stock: 15, category_id: 'cat-abb', attributes: {} };
const testoErrore = (c: Record<string, unknown>) => JSON.stringify(c);

beforeEach(() => { stato.scritte = []; stato.erroreInsert = null; });

describe('righe del file più lunghe dei tetti del database', () => {
  it('300 righe con una dal nome da 150 caratteri: la rotta dice quale riga e non scrive niente', async () => {
    const righe = Array.from({ length: 300 }, () => RIGA);
    righe[149] = { ...RIGA, name: 'N'.repeat(150) };
    const { status, corpo } = await manda(righe);
    expect(status).toBe(400);
    expect(testoErrore(corpo)).toMatch(/Riga 150/);
    expect(testoErrore(corpo)).toMatch(/max 120/);
    expect(stato.scritte).toHaveLength(0);
  });

  it('l\'errore porta anche il nome accorciato (40 caratteri) della riga', async () => {
    const { corpo } = await manda([RIGA, { ...RIGA, name: 'Focaccia genovese ' + 'x'.repeat(200) }]);
    const t = testoErrore(corpo);
    expect(t).toContain('Riga 2 («Focaccia genovese ' + 'x'.repeat(22) + '»)');
    expect(t).not.toContain('x'.repeat(23));
  });

  it('descrizione oltre 4000 caratteri: rifiutata con la sua riga; esattamente 4000 e nome da 120 passano', async () => {
    const { status, corpo } = await manda([RIGA, { ...RIGA, description: 'd'.repeat(4001) }]);
    expect(status).toBe(400);
    expect(testoErrore(corpo)).toMatch(/Riga 2/);
    expect(testoErrore(corpo)).toMatch(/max 4000/);
    expect(stato.scritte).toHaveLength(0);
    const giusta = await manda([{ ...RIGA, name: 'N'.repeat(120), description: 'd'.repeat(4000) }]);
    expect(giusta.status).toBe(200);
    expect(stato.scritte).toHaveLength(1);
  });

  it('i caratteri si contano come il database: 120 emoji sono 120 caratteri, non 240', async () => {
    const { status } = await manda([{ ...RIGA, name: '🥐'.repeat(120) }]);
    expect(status).toBe(200);
  });

  it('un valore d attributo lungo si taglia a 500, ma ingredienti, allergeni e valori nutrizionali arrivano a 2000', async () => {
    const { status } = await manda([{ ...RIGA, attributes: { materiale: 'm'.repeat(900), ingredienti: 'i'.repeat(1500), allergeni: 'a'.repeat(1800) } }]);
    expect(status).toBe(200);
    const a = stato.scritte[0].attributes as Record<string, string>;
    expect(a.materiale).toHaveLength(500);
    expect(a.ingredienti).toHaveLength(1500);
    expect(a.allergeni).toHaveLength(1800);
  });

  it('se il database rifiuta lo stesso una riga, il messaggio non manda ad aprire una scheda che non c è', async () => {
    stato.erroreInsert = { code: '23514', message: 'new row for relation "products" violates check constraint "products_name_lunghezza"' };
    const { status, corpo } = await manda([RIGA]);
    expect(status).toBe(400);
    const t = testoErrore(corpo);
    expect(t).not.toMatch(/scheda del prodotto/);
    expect(t).toMatch(/file/);
  });
});
