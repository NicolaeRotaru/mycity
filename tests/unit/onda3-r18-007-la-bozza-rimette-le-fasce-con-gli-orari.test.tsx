/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * 28/11/2026 (onda 3, R18-007) — LA BOZZA DELLA CASSA RIMETTE LE FASCE CON GLI ORARI VERI DEI NEGOZI.
 *
 * L'effetto della bozza girava una volta al montaggio, quando gli orari dei negozi (che arrivano con la
 * lettura del carrello) erano ancora un elenco vuoto: la regola unica non vedeva nessun orario, e
 * giovedì alle 14:00 rimetteva «Oggi · 18:00–19:30» di un forno che il giovedì chiude alle 13 (poi la
 * correggeva il selettore). Adesso giorno e fasce si rimettono quando la lettura del carrello è finita,
 * con gli orari veri. Qui la cassa vera, montata (l'impalcatura di riparazione-r28-cassa-orari), col
 * selettore finto che non corregge niente: si vede solo quello che rimette la pagina.
 */
const ORARI = vi.hoisted(() => ({ forno: {} as Record<string, string[][]> }));
const SELLER = 'aaaaaaaa-0000-0000-0000-000000000001';
const PRODOTTO = '11111111-1111-1111-1111-111111111111';

const visti = vi.hoisted(() => ({ picker: [] as unknown[], freno: [] as unknown[], letture: [] as string[], scelte: [] as Array<{ day: unknown; todayTime: unknown }> }));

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
    return new Map([[SELLER, { id: SELLER, store_name: 'Forno', store_lat: 45.05, store_lng: 9.69, store_hours: ORARI.forno }]]);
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
  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }) },
      from: (t: string) => risposta(t === 'products' ? [{ id: PRODOTTO, seller_id: SELLER, stock: 10, has_variants: false, price: 5, express_enabled: null }] : []),
    },
  };
});
vi.mock('@/lib/quando-arriva', async (o) => {
  const vero = (await o()) as typeof import('@/lib/quando-arriva');
  return { ...vero, consegnaScelta: (s: Parameters<typeof vero.consegnaScelta>[0]) => { visti.freno.push(s.orari); return vero.consegnaScelta(s); } };
});
vi.mock('@/components/checkout/DeliverySlotPicker', () => ({
  DeliverySlotPicker: (p: { orariNegozi?: unknown; day?: unknown; todayTime?: unknown }) => { visti.picker.push(p.orariNegozi); visti.scelte.push({ day: p.day, todayTime: p.todayTime }); return null; },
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

const SERA = 'Oggi · 18:00–19:30';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  visti.picker.length = 0; visti.freno.length = 0; visti.letture.length = 0; visti.scelte.length = 0;
  localStorage.clear();
});
afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

async function monta(istante: string, orari: Record<string, string[][]>) {
  vi.setSystemTime(new Date(istante));
  ORARI.forno = orari;
  localStorage.setItem('mc_checkout_draft', JSON.stringify({
    form: { fullName: 'Maria Rossi', address: '', city: '', zip: '', phone: '3331234567', notes: '' },
    metodoPagamento: 'cod', giorno: 'today', fasciaOggi: SERA, fasciaDomani: 'Domani · 9:00–11:00',
    sceltaIl: new Date(istante).getTime(),
  }));
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(CheckoutPage))); });
  for (let i = 0; i < 20; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return () => act(() => root.unmount());
}

describe('R18-007 · la bozza rimette le fasce con gli orari veri dei negozi', () => {
  it('giovedì alle 14:00, forno chiuso il pomeriggio: «Oggi · 18:00–19:30» della bozza non torna', async () => {
    const smonta = await monta('2026-05-28T12:00:00Z', { thu: [['09:00', '13:00']] });
    expect(visti.picker.at(-1), 'gli orari del forno non sono arrivati: la prova non misurerebbe niente').toEqual([{ thu: [['09:00', '13:00']] }]);
    expect(visti.scelte.some((s) => s.todayTime === SERA), 'la bozza ha rimesso una fascia che il forno non può servire').toBe(false);
    smonta();
  });

  it('controprova: col forno aperto fino alle 20 la fascia della bozza torna', async () => {
    const smonta = await monta('2026-05-28T12:00:00Z', { thu: [['08:00', '20:00']] });
    expect(visti.scelte.at(-1)).toMatchObject({ day: 'today', todayTime: SERA });
    smonta();
  });
});
