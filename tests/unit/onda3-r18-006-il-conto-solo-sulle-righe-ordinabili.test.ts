/**
 * @vitest-environment jsdom
 */
/**
 * 28/11/2026 (onda 3, R18-006) — NEL CARRELLO IL TOTALE CONTA SOLO GLI ARTICOLI CHE SI POSSONO ORDINARE.
 *
 * Palestra del 7/11: tre prodotti del negozio q6m-forno, Cesto 3 €, Ciotola 4 €, Tazza 5 €. Il negozio
 * mette il Cesto in bozza (la lettura non lo restituisce più) e porta la Ciotola a 0. Le due righe si
 * segnano «Non più disponibile», il pulsante si ferma, ma il riepilogo diceva ancora «Subtotale 12,00 €
 * · Consegna 3,00 € · Totale 15,00 €» (e la cassa 13,00 €). Il conto vero: 5 € di merce e 4 € di
 * consegna (sotto i 10 € di spesa), cioè 9,00 €. Adesso il carrello conta solo le righe ordinabili e
 * dice quante ne esclude; la cassa toglie dal conto anche la riga esaurita (sorgente qui sotto).
 * Il carrello vero, montato, con la lettura dei prodotti finta.
 */
import { describe, it, expect, vi, afterEach, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { accendi } from './aiuti/schermo';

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
// Il database come lo legge la pagina (il client vero, sulla rete finta): il Cesto in bozza non torna
// dalla lettura, la Ciotola ha scorta 0.
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://supabase.finto.invalid';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'chiave-finta';
const reteDiPartenza = globalThis.fetch;
const json = (dati: unknown) => new Response(JSON.stringify(dati), { status: 200, headers: { 'content-type': 'application/json' } });
globalThis.fetch = (async (input: unknown) => {
  const url = String(typeof input === 'object' && input !== null && 'url' in input ? (input as { url: unknown }).url : input);
  if (url.includes('/api/consegna/veloce')) return json({ possibile: false });
  if (url.includes('/rest/v1/products')) return json([{ id: 'ciotola', stock: 0, price: 4 }, { id: 'tazza', stock: 10, price: 5 }]);
  if (url.includes('/rest/v1/')) return json([]);
  return new Response('', { status: 503 });
}) as unknown as typeof fetch;

import CartPage from '@/app/cart/page';

let schermo: ReturnType<typeof accendi> | null = null;
afterEach(() => {
  schermo?.smonta();
  schermo = null;
  localStorage.clear();
});
afterAll(() => { globalThis.fetch = reteDiPartenza; });

async function carrelloDellaPalestra() {
  localStorage.setItem('cart', JSON.stringify([
    { id: 'cesto', name: 'Cesto', price: 3, quantity: 1, sellerId: 'q6m-forno', storeName: 'Forno' },
    { id: 'ciotola', name: 'Ciotola', price: 4, quantity: 1, sellerId: 'q6m-forno', storeName: 'Forno' },
    { id: 'tazza', name: 'Tazza', price: 5, quantity: 1, sellerId: 'q6m-forno', storeName: 'Forno' },
  ]));
  schermo = accendi(CartPage);
  for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const s = schermo;
  const cifreAccantoA = (etichetta: string) =>
    [...s.radice.querySelectorAll('span, div')]
      .filter((el) => (el.textContent ?? '').trim() === etichetta)
      .map((el) => {
        const accanto = el.nextElementSibling;
        return ((accanto?.firstElementChild ?? accanto)?.textContent ?? '').trim();
      });
  return { pagina: () => s.radice.textContent ?? '', cifreAccantoA };
}

const euro = (s: string) => s.replace(/\s/g, ' ');

describe('R18-006 · il conto del carrello sulle righe ordinabili', () => {
  it('Cesto nascosto e Ciotola esaurita: subtotale 5,00 €, totale 9,00 €, nel riepilogo e nella barra', async () => {
    const c = await carrelloDellaPalestra();
    expect(c.pagina()).toContain('Non più disponibile');
    expect(c.cifreAccantoA('Subtotale').map(euro)).toEqual(['5,00 €']);
    expect(c.cifreAccantoA('Totale').map(euro).filter(Boolean)).toEqual(['9,00 €', '9,00 €']);
    expect(c.pagina()).toContain('Esclusi 2 articoli non disponibili');
  });

  it('la cassa toglie dal conto anche la riga esaurita (quella nascosta esce già con l avviso)', () => {
    const cassa = readFileSync('app/checkout/page.tsx', 'utf8');
    expect(cassa).toMatch(/groups:\s*groupsDelConto/);
    expect(cassa).toMatch(/p\.available <= 0/);
  });
});
