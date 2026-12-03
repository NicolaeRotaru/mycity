/**
 * @vitest-environment jsdom
 */
/**
 * R10-006 — L'avviso «prezzo cambiato» del carrello perdeva molti cambi veri di un centesimo.
 *
 * Il confronto era `Math.abs(oggi - prima) >= 0.01` sugli euro coi decimali: da 1,12 € a 1,13 €
 * la differenza vale 0,00999… e l'avviso non usciva. Qui il carrello VERO (app/cart/page.tsx),
 * con una banca dati finta che risponde col prezzo di oggi, come in
 * tests/unit/riparazione-r10-carrello-conto-consegna.test.tsx.
 * Resta fuori quello che R16-012 voleva fuori: un prezzo salvato col mezzo centesimo (1,035 €)
 * contro 1,03 € di oggi non è un cambio da dire.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import CartPage from '@/app/cart/page';
import { prezzoCambiato } from '@/lib/ordini/prezzo-cambiato';
import { formatPrice } from '@/lib/format';
import { accendi } from './aiuti/schermo';

const stato = vi.hoisted(() => ({ prezzi: {} as Record<string, number>, letture: 0 }));

vi.mock('next/link', () => ({ default: (p: { children?: unknown }) => p.children ?? null }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('sonner', () => ({
  toast: Object.assign(() => undefined, { success: () => undefined, error: () => undefined, info: () => undefined }),
}));
vi.mock('@/components/cart/CartUpsell', () => ({ CartUpsell: () => null }));
vi.mock('@/components/ShareCartButton', () => ({ default: () => null }));
vi.mock('@/lib/cart-sync', () => ({ syncAbandonedCart: () => undefined }));
vi.mock('@/lib/promotions', async (originale) => ({
  ...(await originale<typeof import('@/lib/promotions')>()),
  fetchActiveDiscounts: async () => new Map(),
}));
vi.mock('@/lib/queries/seller-public-profiles', () => ({ fetchSellerPublicMap: async () => new Map() }));
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://supabase.finto.invalid';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'chiave-finta';
const reteDiPartenza = globalThis.fetch;
const json = (dati: unknown) => new Response(JSON.stringify(dati), { status: 200, headers: { 'content-type': 'application/json' } });
globalThis.fetch = (async (input: unknown) => {
  const url = String(typeof input === 'object' && input !== null && 'url' in input ? (input as { url: unknown }).url : input);
  if (url.includes('/api/consegna/veloce')) return json({ possibile: true });
  if (url.includes('/rest/v1/products')) {
    stato.letture += 1;
    return json(Object.entries(stato.prezzi).map(([id, price]) => ({ id, stock: 50, price })));
  }
  if (url.includes('/rest/v1/')) return json([]);
  return new Response('', { status: 503 });
}) as unknown as typeof fetch;
process.on('exit', () => { globalThis.fetch = reteDiPartenza; });

let schermo: ReturnType<typeof accendi> | null = null;
afterEach(() => {
  schermo?.smonta();
  schermo = null;
  localStorage.clear();
  vi.useRealTimers();
  stato.prezzi = {};
  stato.letture = 0;
});

/** Il carrello con una riga salvata a `salvato`, mentre la banca dati dice `oggi`. */
async function carrello(salvato: number, oggi: number): Promise<string> {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date(2026, 10, 28, 11, 0));
  stato.prezzi['p-1'] = oggi;
  localStorage.setItem('cart', JSON.stringify([
    { id: 'p-1', name: 'Pane di grano', price: salvato, quantity: 1, sellerId: 'neg-a', storeName: 'Forno' },
  ]));
  schermo = accendi(CartPage);
  // 3/12/2026 — Prima 12 giri fissi. Sotto il carico della CI il primo carrello del file (a freddo) non arrivava
  // a leggere i prezzi in 12 giri, e la prova cadeva senza nessun difetto (mycity#411, due volte di fila).
  // Adesso si aspetta che i prezzi siano letti, poi altri 12 giri; al massimo 10 secondi veri.
  const fine = performance.now() + 10_000;
  let dopo = 0;
  while (dopo < 12 && performance.now() < fine) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    if (stato.letture > 0) dopo += 1;
  }
  return schermo.radice.textContent ?? '';
}

describe('R10-006 · un cambio di prezzo di un centesimo si dice', () => {
  it('da 1,12 € a 1,13 €: «Il prezzo è cambiato» (prima taceva: 1,13 − 1,12 = 0,00999…)', async () => {
    const t = await carrello(1.12, 1.13);
    expect(t, 'controprova: il carrello si deve disegnare').toContain('Pane di grano');
    expect(t).toContain(`Il prezzo è cambiato da ${formatPrice(1.12)} a ${formatPrice(1.13)}`);
  });

  it('da 2,30 € a 2,29 €: «Buona notizia: il prezzo è sceso»', async () => {
    const t = await carrello(2.3, 2.29);
    expect(t).toContain(`Buona notizia: il prezzo è sceso da ${formatPrice(2.3)} a ${formatPrice(2.29)}`);
  });

  it('un mezzo centesimo (1,035 € salvato, 1,03 € oggi) non è un cambio: nessun avviso (R16-012)', async () => {
    const t = await carrello(1.035, 1.03);
    expect(t).toContain('Pane di grano');
    expect(t).not.toMatch(/prezzo è (cambiato|sceso)/);
  });

  it('lo stesso prezzo: nessun avviso', async () => {
    const t = await carrello(4.5, 4.5);
    expect(t).not.toMatch(/prezzo è (cambiato|sceso)/);
  });
});

describe('R10-006 · prezzoCambiato conta in centesimi', () => {
  it('ogni cambio di un centesimo fra 0,01 € e 50,00 € si vede, in salita e in discesa', () => {
    const persi: string[] = [];
    for (let c = 1; c < 5000; c++) {
      if (!prezzoCambiato(c / 100, (c + 1) / 100) || !prezzoCambiato((c + 1) / 100, c / 100)) persi.push(`${c}→${c + 1}`);
    }
    expect(persi).toEqual([]);
  });

  it('lo stesso importo scritto in due modi non è un cambio (0,1 + 0,2 contro 0,3)', () => {
    expect(prezzoCambiato(0.1 + 0.2, 0.3)).toBe(false);
    expect(prezzoCambiato(1.035, 1.03)).toBe(false);
    expect(prezzoCambiato(Number.NaN, 1)).toBe(false);
  });
});
