import { beforeEach, describe, expect, it, vi } from 'vitest';

/** «Riga N» dell'errore è il numero nel file se la riga lo porta (`riga`); senza, resta la posizione nell'elenco. */
const stato = vi.hoisted(() => ({ scritte: [] as Array<Record<string, unknown>> }));

vi.mock('@/lib/funzioni-al-lancio', async (orig) => ({ ...(await orig<Record<string, unknown>>()), CARICAMENTO_DA_FILE_ACCESO: true }));
vi.mock('@/lib/audit', () => ({ writeAudit: async () => undefined }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
const CATEGORIE = [{ id: 'cat-abb', slug: 'abbigliamento', parent_id: null }];
const supaUtente = {
  from: (t: string) => (t === 'categories'
    ? { select: async () => ({ data: CATEGORIE, error: null }) }
    : { insert: async (righe: Array<Record<string, unknown>>) => { stato.scritte.push(...righe); return { error: null }; } }),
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
  return { status: res.status, testo: JSON.stringify(await res.json()) };
}

const RIGA = { name: 'T-shirt cotone', description: 'Cotone biologico', price: 19.9, stock: 15, category_id: 'cat-abb', attributes: {} };

beforeEach(() => { stato.scritte = []; });

describe('il numero di riga nell\'errore del caricamento da file', () => {
  it('con `riga` l\'errore dice la riga del file, non la posizione nell\'elenco', async () => {
    const { status, testo } = await manda([{ ...RIGA, riga: 2 }, { ...RIGA, riga: 5 }, { ...RIGA, riga: 9, name: 'N'.repeat(150) }]);
    expect(status).toBe(400);
    expect(testo).toMatch(/Riga 9 /);
    expect(testo).not.toMatch(/Riga 3 /);
    expect(stato.scritte).toHaveLength(0);
  });

  it('senza `riga` resta la posizione nell\'elenco (compatibilità)', async () => {
    const { testo } = await manda([RIGA, { ...RIGA, name: 'N'.repeat(150) }]);
    expect(testo).toMatch(/Riga 2 /);
  });

  it('un `riga` che non è un intero positivo si ignora', async () => {
    const { testo } = await manda([RIGA, { ...RIGA, riga: '7', name: 'N'.repeat(150) }]);
    expect(testo).toMatch(/Riga 2 /);
  });

  it('il campo `riga` non finisce nel database', async () => {
    const { status } = await manda([{ ...RIGA, riga: 4 }]);
    expect(status).toBe(200);
    expect(stato.scritte[0]).not.toHaveProperty('riga');
  });
});
