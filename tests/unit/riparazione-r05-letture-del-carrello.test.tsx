/**
 * @vitest-environment jsdom
 */
/**
 * R05 — Se una delle letture del carrello cade, le altre arrivano lo stesso e chi compra lo vede.
 *
 * Il carrello (app/cart/page.tsx) chiede insieme scorte e prezzi, varianti, riserve, promozioni,
 * negozi e indirizzo, e poi i dati del reso. Le chiedeva con un `Promise.all` secco: bastava che
 * una cadesse (qui le promozioni) perché scorte, prezzi e reso non arrivassero più, senza una
 * parola. Qui il carrello VERO, con una banca dati finta (come in
 * onda3-r10-006-prezzo-cambiato-di-un-centesimo.test.tsx) e le promozioni che cadono.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import CartPage from '@/app/cart/page';
import { RESO_CARRELLO_TUTTI_ESCLUSI } from '@/lib/promesse-pubbliche';
import { formatPrice } from '@/lib/format';
import { accendi } from './aiuti/schermo';

const stato = vi.hoisted(() => ({
  scontiCadono: false,
  letture: 0,
  prodotti: [] as Array<{ id: string; stock: number; price: number; non_recedibile: boolean }>,
}));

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
  fetchActiveDiscounts: async () => {
    if (stato.scontiCadono) throw new TypeError('Failed to fetch');
    return new Map();
  },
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
    return json(stato.prodotti);
  }
  if (url.includes('/rest/v1/')) return json([]);
  return new Response('', { status: 503 });
}) as unknown as typeof fetch;
process.on('exit', () => { globalThis.fetch = reteDiPartenza; });

const AVVISO = /Non siamo riusciti a controllare tutto il carrello/;

let schermo: ReturnType<typeof accendi> | null = null;
afterEach(() => {
  schermo?.smonta();
  schermo = null;
  localStorage.clear();
  vi.useRealTimers();
  stato.scontiCadono = false;
  stato.letture = 0;
  stato.prodotti = [];
});

/** Aspetta che le letture siano partite, poi qualche giro ancora perché arrivino tutte. */
async function lascialoLeggere(): Promise<void> {
  const daContare = stato.letture;
  const fine = performance.now() + 10_000;
  let dopo = 0;
  while (dopo < 12 && performance.now() < fine) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    if (stato.letture > daContare) dopo += 1;
  }
}

async function carrello(): Promise<HTMLElement> {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date(2026, 10, 28, 11, 0));
  // Il pane in negozio è finito; la torta ne ha solo 2. Tutti e due esclusi dal recesso.
  stato.prodotti = [
    { id: 'p-1', stock: 0, price: 10, non_recedibile: true },
    { id: 'p-2', stock: 2, price: 12.8, non_recedibile: true },
  ];
  localStorage.setItem('cart', JSON.stringify([
    { id: 'p-1', name: 'Pane di grano', price: 8.5, quantity: 1, sellerId: 'neg-a', storeName: 'Forno' },
    // La torta è stata messa nel carrello scontata: 9,60 € invece di 12,80 €.
    { id: 'p-2', name: 'Torta della nonna', price: 9.6, quantity: 1, sellerId: 'neg-a', storeName: 'Forno' },
  ]));
  schermo = accendi(CartPage);
  await lascialoLeggere();
  return schermo.radice;
}

describe('R05 · una lettura del carrello che cade non porta giù le altre', () => {
  it('con le promozioni che non rispondono, scorte e reso arrivano lo stesso e il carrello lo dice', async () => {
    stato.scontiCadono = true;
    const radice = await carrello();
    const t = radice.textContent ?? '';
    expect(t, 'controprova: il carrello si deve disegnare').toContain('Pane di grano');
    expect(t, 'la scorta letta non arriva: il pane finito sembra disponibile').toContain('Non più disponibile');
    expect(t, 'la scorta letta non arriva: la torta sembra senza limiti').toContain('Ne restano solo 2');
    expect(t, 'i dati del reso non arrivano: si promette il recesso su merce esclusa').toContain(RESO_CARRELLO_TUTTI_ESCLUSI);
    const avviso = [...radice.querySelectorAll('[role="status"]')].find((n) => AVVISO.test(n.textContent ?? ''));
    expect(avviso, 'nessuno dice a chi compra che una lettura non è riuscita').toBeTruthy();
    expect(avviso!.textContent ?? '').not.toMatch(/TypeError|fetch|error/i);
  });

  it('senza le promozioni il prezzo resta quello del carrello: niente prezzo pieno al posto dello scontato', async () => {
    stato.scontiCadono = true;
    const t = (await carrello()).textContent ?? '';
    expect(t).not.toMatch(/prezzo è (cambiato|sceso)/);
    expect(t).toContain(formatPrice(9.6));
    expect(t).not.toContain(formatPrice(12.8));
  });

  it('«Riprova» rifà le letture e, se adesso riescono, l\'avviso se ne va', async () => {
    stato.scontiCadono = true;
    const radice = await carrello();
    const riprova = [...radice.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Riprova');
    expect(riprova, 'manca il modo di riprovare').toBeTruthy();
    expect(radice.textContent ?? '').toMatch(AVVISO);
    stato.scontiCadono = false;
    await act(async () => { riprova!.click(); });
    await lascialoLeggere();
    expect(radice.textContent ?? '').not.toMatch(AVVISO);
  });

  it('quando tutte le letture riescono non compare nessun avviso', async () => {
    const t = (await carrello()).textContent ?? '';
    expect(t).toContain('Non più disponibile');
    expect(t).not.toMatch(AVVISO);
  });
});
