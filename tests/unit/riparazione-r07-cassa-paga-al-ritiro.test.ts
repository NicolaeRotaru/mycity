/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * 04/12/2026 (R07-009) — COL RITIRO IN NEGOZIO SI PAGA AL RITIRO, NON AL FATTORINO.
 *
 * IL CASO. Una cliente spunta «Ritira tu in negozio». Il passo 2 e la scheda dei contanti lo dicono,
 * ma il pulsante finale (sul computer e nella barra del telefono) diceva «Ordina e paga alla consegna»
 * e la riga sotto «Paghi in contanti al fattorino quando arriva»: resta a casa ad aspettare un
 * fattorino che non esiste. Qui la cassa vera, montata col riepilogo vero.
 */
const SELLER = 'aaaaaaaa-0000-0000-0000-000000000001';
const PRODOTTO = '11111111-1111-1111-1111-111111111111';

const stato = vi.hoisted(() => ({
  utente: null as null | { id: string; email: string },
  pagamento: [] as Array<Record<string, unknown>>,
  link: [] as Array<{ href: string; onClick?: () => void }>,
  spinte: [] as string[],
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: (u: string) => { stato.spinte.push(u); }, replace: () => undefined, refresh: () => undefined, back: () => undefined }),
  usePathname: () => '/checkout',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return {
    default: ({ href, children, onClick }: Record<string, unknown>) => {
      stato.link.push({ href: String(href), onClick: onClick as (() => void) | undefined });
      return ce('a', { href: String(href) }, children as never);
    },
  };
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
  fetchSellerPublicMap: async () =>
    new Map([[SELLER, { id: SELLER, store_name: 'Forno', store_lat: 45.05, store_lng: 9.69, store_hours: { thu: [['08:00', '20:00']] } }]]),
}));
vi.mock('@/lib/supabase/client', () => {
  const risposta = (data: unknown) => {
    const b: Record<string, unknown> = {
      select: () => b, eq: () => b, in: () => b, order: () => b, limit: () => b,
      single: () => ({ then: (res: (v: unknown) => unknown) => res({ data: null, error: null }) }),
      maybeSingle: () => ({ then: (res: (v: unknown) => unknown) => res({ data: null, error: null }) }),
      then: (res: (v: unknown) => unknown) => res({ data, error: null }),
    };
    return b;
  };
  return {
    supabase: {
      auth: {
        getUser: async () => ({ data: { user: stato.utente } }),
        getSession: async () => ({ data: { session: null } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
      },
      from: (t: string) => risposta(t === 'products' ? [{ id: PRODOTTO, seller_id: SELLER, stock: 10, has_variants: false, price: 5, express_enabled: null }] : []),
    },
  };
});
vi.mock('@/components/checkout/DeliverySlotPicker', () => ({ DeliverySlotPicker: () => null }));
vi.mock('@/components/checkout/StepCard', async () => ({ StepCard: ({ children }: { children?: unknown }) => children ?? null }));
vi.mock('@/components/checkout/StepIndicator', () => ({ StepIndicator: () => null, CHECKOUT_STEPS: [] }));
vi.mock('@/components/checkout/ScheletroCassa', () => ({ ScheletroCassa: () => null }));
vi.mock('@/components/checkout/ShippingAddressForm', async () => {
  const { createElement: ce } = await import('react');
  return {
    // Il modulo vero sta qui dentro: basta il <form> con l'invio della pagina.
    ShippingAddressForm: (p: { onSubmit: unknown }) => ce('form', { id: 'checkout-form', onSubmit: p.onSubmit as never }),
    useCoordinateDellaZona: () => ({ coordinate: null }),
    useZonaDellIndirizzo: () => ({ coordinate: null, inRicerca: false }),
  };
});
vi.mock('@/components/checkout/PaymentMethodSelector', () => ({
  PaymentMethodSelector: (p: Record<string, unknown>) => { stato.pagamento.push(p); return null; },
  raccogliMetodoScelto: () => null,
}));
// Il riepilogo è quello vero: è lui che scrive il pulsante e la riga sotto.
vi.mock('@/components/checkout/CartGroupsList', () => ({ CartGroupsList: () => null }));
vi.mock('@/components/checkout/CouponInput', () => ({ CouponInput: () => null }));

import CheckoutPage from '@/app/checkout/page';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const attendi = async () => { for (let i = 0; i < 20; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

async function monta() {
  stato.pagamento.length = 0;
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(CheckoutPage))); });
  await attendi();
  return { el, smonta: () => act(() => { root.unmount(); el.remove(); }) };
}

/** Tutto quello che la cassa dice: il testo a video e i nomi per chi usa un lettore di schermo. */
const testoDellaCassa = (el: HTMLElement) =>
  [el.textContent ?? '', ...[...el.querySelectorAll('[aria-label]')].map((n) => n.getAttribute('aria-label') ?? '')].join(' \n ');
const pulsantiFinali = (el: HTMLElement) => [...el.querySelectorAll('button[form="checkout-form"], button[type="submit"]')];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-05-28T10:00:00Z'));
  stato.utente = null;
  localStorage.clear(); sessionStorage.clear();
});
afterEach(() => { vi.useRealTimers(); localStorage.clear(); sessionStorage.clear(); });

describe('R07-009 · col ritiro in negozio il pulsante finale dice «paga al ritiro»', () => {
  it('IL CASO: ritiro spuntato, contanti: niente «alla consegna» né «fattorino», sul computer e sul telefono', async () => {
    const { el, smonta } = await monta();
    await act(async () => { (stato.pagamento.at(-1)!.onPickupChange as (v: boolean) => void)(true); });
    await attendi();
    expect(stato.pagamento.at(-1)!.pickupInStore).toBe(true);
    const testo = testoDellaCassa(el);
    expect(testo, 'col ritiro il pulsante promette ancora il pagamento alla consegna').not.toMatch(/alla consegna/i);
    expect(testo, 'col ritiro la cassa parla ancora di un fattorino').not.toMatch(/fattorino/i);
    expect(testo).toContain('Paghi in negozio quando ritiri la spesa.');
    const pulsanti = pulsantiFinali(el).map((b) => `${b.textContent ?? ''} | ${b.getAttribute('aria-label') ?? ''}`);
    expect(pulsanti.filter((t) => /Ordina e paga al ritiro/.test(t)), 'computer e telefono: due pulsanti finali').toHaveLength(2);
    expect(pulsanti.some((t) => /Ordina e paga al ritiro · 5,00\s€/.test(t)), 'il pulsante del computer porta la cifra').toBe(true);
    smonta();
  });

  it('controprova: senza ritiro coi contanti resta «Ordina e paga alla consegna» e il fattorino', async () => {
    const { el, smonta } = await monta();
    expect(stato.pagamento.at(-1)!.pickupInStore).toBe(false);
    const testo = testoDellaCassa(el);
    expect(testo).toMatch(/Ordina e paga alla consegna/);
    expect(testo).toContain('Paghi in contanti al fattorino quando arriva.');
    expect(testo).not.toMatch(/paga al ritiro|ritiri la spesa/);
    smonta();
  });
});
