/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * 28/11/2026 (onda 3, R18-017) — CON IL CARRELLO NON LETTO LA TESSERA «ADESSO» NON RESTA SU «STO CONTROLLANDO…».
 *
 * La domanda sulla veloce parte coi negozi del carrello. Se la lettura del carrello cade non ci sono
 * gruppi, la domanda non parte e la risposta non veniva mai messa: `veloceDisponibile` restava `null`,
 * cioè «Sto controllando…» per sempre accanto al riquadro «Non riesco a leggere il carrello». Adesso,
 * a lettura finita senza negozi, la veloce è «no» (non si può promettere alla cieca). Mentre la
 * lettura è in corso resta l'attesa (la bozza con «Adesso» non si toglie prima della domanda).
 * La cassa vera, montata, con la stessa impalcatura di riparazione-r28-cassa-orari.
 */
const ORARI_FORNO = { mon: [], tue: [], wed: [['08:00', '12:00']], thu: [], fri: [], sat: [], sun: [] };
const SELLER = 'aaaaaaaa-0000-0000-0000-000000000001';
const PRODOTTO = '11111111-1111-1111-1111-111111111111';

const visti = vi.hoisted(() => ({ picker: [] as unknown[], freno: [] as unknown[], letture: [] as string[], veloce: [] as unknown[], prodottiGiu: false }));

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
  getCart: () => [{ id: PRODOTTO, name: 'Pane', price: 5, quantity: 1, sellerId: SELLER, image: '' }],
  clearCart: vi.fn(), removeFromCart: vi.fn(), rimuoviRigaSenzaVariante: vi.fn(), cartCount: () => 1,
}));
vi.mock('@/lib/promotions', () => ({
  fetchActiveDiscounts: async () => new Map(),
  discountedUnitCents: (p: number) => Math.round(p * 100),
}));
vi.mock('@/lib/queries/seller-public-profiles', () => ({
  fetchSellerPublicMap: async (_c: unknown, _ids: string[], colonne: string) => {
    visti.letture.push(colonne);
    return new Map([[SELLER, { id: SELLER, store_name: 'Forno', store_lat: 45.05, store_lng: 9.69, store_hours: ORARI_FORNO }]]);
  },
}));
vi.mock('@/lib/supabase/client', () => {
  const risposta = (data: unknown) => {
    const b: Record<string, unknown> = {
      select: () => b, eq: () => b, in: () => b, order: () => b, limit: () => b,
      then: (res: (v: unknown) => unknown) => res({ data, error: null }),
    };
    return b;
  };
  const guasto = () => {
    const b: Record<string, unknown> = {
      select: () => b, eq: () => b, in: () => b, order: () => b, limit: () => b,
      then: (res: (v: unknown) => unknown) => res({ data: null, error: { code: 'XX000', message: 'rete caduta' } }),
    };
    return b;
  };
  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }) },
      from: (t: string) => (t === 'products' && visti.prodottiGiu ? guasto() : risposta(t === 'products' ? [{ id: PRODOTTO, seller_id: SELLER, stock: 10, has_variants: false, price: 5, express_enabled: null }] : [])),
    },
  };
});
vi.mock('@/lib/quando-arriva', async (o) => {
  const vero = (await o()) as typeof import('@/lib/quando-arriva');
  return { ...vero, consegnaScelta: (s: Parameters<typeof vero.consegnaScelta>[0]) => { visti.freno.push(s.orari); return vero.consegnaScelta(s); } };
});
vi.mock('@/components/checkout/DeliverySlotPicker', () => ({
  DeliverySlotPicker: (p: { orariNegozi?: unknown; veloceDisponibile?: unknown }) => { visti.picker.push(p.orariNegozi); visti.veloce.push(p.veloceDisponibile); return null; },
}));
vi.mock('@/components/checkout/StepCard', async () => ({ StepCard: ({ children }: { children?: unknown }) => children ?? null }));
vi.mock('@/components/checkout/StepIndicator', () => ({ StepIndicator: () => null, CHECKOUT_STEPS: [] }));
vi.mock('@/components/checkout/ScheletroCassa', () => ({ ScheletroCassa: () => null }));
vi.mock('@/components/checkout/ShippingAddressForm', () => ({ ShippingAddressForm: () => null, useCoordinateDellaZona: () => ({ coordinate: null }), useZonaDellIndirizzo: () => ({ coordinate: null, inRicerca: false }) }));
vi.mock('@/components/checkout/PaymentMethodSelector', () => ({ PaymentMethodSelector: () => null, raccogliMetodoScelto: () => null }));
vi.mock('@/components/checkout/OrderSummary', () => ({ OrderSummary: () => null, vaiAlPrimoBlocco: () => undefined }));
vi.mock('@/components/checkout/CartGroupsList', () => ({ CartGroupsList: () => null }));
vi.mock('@/components/checkout/CouponInput', () => ({ CouponInput: () => null }));

import CheckoutPage from '@/app/checkout/page';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const reteDiPartenza = globalThis.fetch;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-05-27T08:00:00Z'));
  visti.picker.length = 0; visti.freno.length = 0; visti.letture.length = 0; visti.veloce.length = 0;
  visti.prodottiGiu = false;
  globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ possibile: true }) })) as unknown as typeof fetch;
});
afterEach(() => { vi.useRealTimers(); globalThis.fetch = reteDiPartenza; });

async function monta() {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(CheckoutPage))); });
  for (let i = 0; i < 20; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return { el, smonta: () => act(() => root.unmount()) };
}

describe('R18-017 · la tessera «Adesso» col carrello non letto', () => {
  it('lettura del carrello caduta: la veloce è «no», non «sto controllando» per sempre', async () => {
    visti.prodottiGiu = true;
    const { el, smonta } = await monta();
    expect(el.textContent).toContain('Non riesco a leggere il carrello');
    expect(visti.veloce.at(-1), 'la tessera resta in attesa senza nessuna domanda in volo').toBe(false);
    smonta();
  });

  it('controprova: carrello letto, la risposta della domanda arriva alla tessera', async () => {
    const { smonta } = await monta();
    expect(visti.veloce.at(-1)).not.toBeNull();
    smonta();
  });
});
