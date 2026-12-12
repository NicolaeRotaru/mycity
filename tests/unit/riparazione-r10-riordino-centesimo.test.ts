import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R10-002 R10-007 — il messaggio di «Ripeti ordine» perdeva i cambi di prezzo di un centesimo.
 * Il confronto si faceva sul float (differenza >= 0.01): da 1,12 a 1,13 la differenza vale
 * 0.00999..., il toast «un prezzo è cambiato» non usciva. Ora si confronta in centesimi interi.
 */
const stato = vi.hoisted(() => ({
  carrello: [] as Array<Record<string, unknown>>,
  esito: 'conferma' as 'conferma' | 'alternativa' | 'chiusa',
  prodotti: [] as Array<Record<string, unknown>>,
  varianti: [] as Array<Record<string, unknown>>,
  erroreProdotti: null as null | { message: string },
  aggiunte: [] as Array<Record<string, unknown>>,
  successi: [] as string[],
  errori: [] as string[],
}));
vi.mock('@/lib/cart', () => ({
  getCart: () => stato.carrello,
  clearCart: () => { stato.carrello = []; },
  addToCart: (item: Record<string, unknown>) => { stato.aggiunte.push(item); stato.carrello.push(item); },
}));
vi.mock('@/components/ConfirmDialog', () => ({ sceltaDialog: async () => stato.esito }));
vi.mock('sonner', () => ({
  toast: { success: (m: string) => stato.successi.push(m), error: (m: string) => stato.errori.push(m) },
}));
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: (tabella: string) => ({
      select: () => ({
        in: async (_c: string, ids: string[]) => {
          if (tabella === 'products') {
            return stato.erroreProdotti
              ? { data: null, error: stato.erroreProdotti }
              : { data: stato.prodotti.filter((r) => ids.includes(String(r.id))), error: null };
          }
          if (tabella === 'product_variants') {
            return { data: stato.varianti.filter((r) => ids.includes(String(r.id))), error: null };
          }
          return { data: [], error: null };
        },
      }),
    }),
  },
}));
vi.mock('@/lib/promotions', async (originale) => ({
  ...(await originale<Record<string, unknown>>()),
  fetchActiveDiscounts: async () => new Map(),
}));

async function carica() {
  vi.resetModules();
  return import('@/lib/riordino');
}

beforeEach(() => {
  stato.carrello = []; stato.esito = 'conferma'; stato.erroreProdotti = null;
  stato.aggiunte = []; stato.successi = []; stato.errori = [];
  stato.varianti = [];
});

function riga(prezzoStorico: number) {
  return { productId: 'p', name: 'Prodotto', quantity: 1, prezzoStorico };
}

describe('R10-002 R10-007 — il riordino vede il cambio di un centesimo', () => {
  it('da 1,12 a 1,13 il messaggio dice che un prezzo è cambiato', async () => {
    stato.prodotti = [{ id: 'p', price: 1.13, status: 'available', stock: 10 }];
    const { riordina } = await carica();
    expect(await riordina([riga(1.12)])).toBe(1);
    expect(stato.successi[0]).toMatch(/un prezzo è cambiato/);
  });

  it('lo stesso prezzo con rumore float (0.1+0.2 contro 0.3) non conta come cambiato', async () => {
    stato.prodotti = [{ id: 'p', price: 0.1 + 0.2, status: 'available', stock: 10 }];
    const { riordina } = await carica();
    expect(await riordina([riga(0.3)])).toBe(1);
    expect(stato.successi[0]).not.toMatch(/prezz/);
  });

  it('un prezzo identico non conta come cambiato', async () => {
    stato.prodotti = [{ id: 'p', price: 2, status: 'available', stock: 10 }];
    const { riordina } = await carica();
    await riordina([riga(2)]);
    expect(stato.successi[0]).not.toMatch(/prezz/);
  });

  it('un prezzo non numerico (NaN) da una delle due parti non conta come cambiato', async () => {
    stato.prodotti = [{ id: 'p', price: 2, status: 'available', stock: 10 }];
    expect(await (await carica()).riordina([riga(Number.NaN)])).toBe(1);
    expect(stato.successi[0]).not.toMatch(/prezz/);
    stato.successi = []; stato.carrello = [];
    stato.prodotti = [{ id: 'p', price: Number.NaN, status: 'available', stock: 10 }];
    expect(await (await carica()).riordina([riga(2)])).toBe(1);
    expect(stato.successi[0]).not.toMatch(/prezz/);
  });
});
