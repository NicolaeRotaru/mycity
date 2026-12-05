/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * R21-003 — ANCHE LA CASSA DICE «IL PREZZO È CAMBIATO» PER UN CENTESIMO VERO.
 *
 * Il carrello contava già in centesimi (`prezzoCambiato`); la cassa confrontava ancora gli euro coi
 * decimali, `Math.abs(adesso - prima) >= 0.01`: da 1,12 € a 1,13 € la differenza vale 0,00999…
 * e l'avviso non usciva. La cassa vera, montata con l'impalcatura di onda3-r18-017: il carrello ha la
 * riga salvata a `salvato`, la banca dati finta risponde col prezzo di `oggi`.
 */
const SELLER = 'aaaaaaaa-0000-0000-0000-000000000001';
const PRODOTTO = '11111111-1111-1111-1111-111111111111';

const stato = vi.hoisted(() => ({ salvato: 1.12, oggi: 1.13 }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined, back: () => undefined }),
  usePathname: () => '/checkout',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children }: Record<string, unknown>) => ce('a', { href: String(href) }, children as never) };
});
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), message: vi.fn() } }));
vi.mock('@/lib/analytics/events', () => ({
  trackCheckoutStarted: vi.fn(), trackCheckoutStep: vi.fn(), trackCouponApplied: vi.fn(), trackOrderPlaced: vi.fn(),
}));
vi.mock('@/lib/cart', () => ({
  getCart: () => [{ id: PRODOTTO, name: 'Pane di grano', price: stato.salvato, quantity: 1, sellerId: SELLER, image: '' }],
  clearCart: vi.fn(), removeFromCart: vi.fn(), rimuoviRigaSenzaVariante: vi.fn(), cartCount: () => 1,
}));
vi.mock('@/lib/promotions', () => ({
  fetchActiveDiscounts: async () => new Map(),
  discountedUnitCents: (p: number) => Math.round(p * 100),
}));
vi.mock('@/lib/queries/seller-public-profiles', () => ({
  fetchSellerPublicMap: async () =>
    new Map([[SELLER, { id: SELLER, store_name: 'Forno', store_lat: 45.05, store_lng: 9.69, store_hours: null }]]),
}));
vi.mock('@/lib/supabase/client', () => {
  const risposta = (data: unknown) => {
    const b: Record<string, unknown> = {
      select: () => b, eq: () => b, in: () => b, order: () => b, limit: () => b,
      then: (res: (v: unknown) => unknown) => res({ data, error: null }),
    };
    return b;
  };
  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }) },
      from: (t: string) => risposta(t === 'products'
        ? [{ id: PRODOTTO, seller_id: SELLER, stock: 10, has_variants: false, price: stato.oggi, express_enabled: null }]
        : []),
    },
  };
});
vi.mock('@/components/checkout/DeliverySlotPicker', () => ({ DeliverySlotPicker: () => null }));
vi.mock('@/components/checkout/StepCard', async () => ({ StepCard: ({ children }: { children?: unknown }) => children ?? null }));
vi.mock('@/components/checkout/StepIndicator', () => ({ StepIndicator: () => null, CHECKOUT_STEPS: [] }));
vi.mock('@/components/checkout/ScheletroCassa', () => ({ ScheletroCassa: () => null }));
vi.mock('@/components/checkout/ShippingAddressForm', () => ({ ShippingAddressForm: () => null, useCoordinateDellaZona: () => ({ coordinate: null }), useZonaDellIndirizzo: () => ({ coordinate: null, inRicerca: false }) }));
vi.mock('@/components/checkout/PaymentMethodSelector', () => ({ PaymentMethodSelector: () => null, raccogliMetodoScelto: () => null }));
vi.mock('@/components/checkout/OrderSummary', () => ({ OrderSummary: () => null, vaiAlPrimoBlocco: () => undefined }));
vi.mock('@/components/checkout/CartGroupsList', () => ({ CartGroupsList: () => null }));
vi.mock('@/components/checkout/CouponInput', () => ({ CouponInput: () => null }));

import CheckoutPage from '@/app/checkout/page';
import { formatPrice } from '@/lib/format';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const reteDiPartenza = globalThis.fetch;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-05-27T08:00:00Z'));
  globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ possibile: true }) })) as unknown as typeof fetch;
});
afterEach(() => { vi.useRealTimers(); globalThis.fetch = reteDiPartenza; });

/** La cassa con la riga salvata a `salvato` mentre la banca dati dice `oggi`: il testo della pagina. */
async function cassa(salvato: number, oggi: number): Promise<string> {
  stato.salvato = salvato;
  stato.oggi = oggi;
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(CheckoutPage))); });
  for (let i = 0; i < 20; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const testo = el.textContent ?? '';
  act(() => root.unmount());
  el.remove();
  return testo;
}

describe('R21-003 · la cassa vede anche i cambi di prezzo di un centesimo', () => {
  it('da 1,12 € a 1,13 €: «Il prezzo è cambiato» (prima taceva: 1,13 − 1,12 = 0,00999…)', async () => {
    const t = await cassa(1.12, 1.13);
    expect(t, 'controprova: il carrello della cassa si deve leggere').not.toContain('Non riesco a leggere il carrello');
    expect(t).toContain('Il prezzo è cambiato');
    expect(t).toContain(`Pane di grano (${formatPrice(1.12)} → ${formatPrice(1.13)})`);
  });

  it('da 2,30 € a 2,29 €: l\'avviso esce anche in discesa', async () => {
    const t = await cassa(2.3, 2.29);
    expect(t).toContain(`Pane di grano (${formatPrice(2.3)} → ${formatPrice(2.29)})`);
  });

  it('un mezzo centesimo (1,035 € salvato, 1,03 € oggi) non è un cambio da dire', async () => {
    const t = await cassa(1.035, 1.03);
    expect(t).not.toContain('Non riesco a leggere il carrello');
    expect(t).not.toContain('Il prezzo è cambiato');
  });

  it('lo stesso prezzo: nessun avviso', async () => {
    const t = await cassa(4.5, 4.5);
    expect(t).not.toContain('Non riesco a leggere il carrello');
    expect(t).not.toContain('Il prezzo è cambiato');
  });
});
