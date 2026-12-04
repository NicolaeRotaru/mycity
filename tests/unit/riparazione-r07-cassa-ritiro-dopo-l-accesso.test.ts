/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * 04/12/2026 (R07-006) — IL RITIRO IN NEGOZIO SOPRAVVIVE ALL'ACCESSO.
 *
 * IL CASO. Un ospite mette 5 € di pane nel carrello, spunta «Ritira tu in negozio», va all'accesso e
 * torna. La bozza riportava nome, telefono, pagamento e fasce, ma non il ritiro: la cassa ripartiva con
 * la consegna a casa, il modulo pieno e il pulsante pronto, e il totale saliva della consegna.
 *
 * Qui la cassa vera, montata (l'impalcatura di onda3-r18-007): si spunta il ritiro, si va all'accesso
 * (il link «Ho già un account», e la sessione scaduta al momento di ordinare), si torna, e si guarda
 * cosa arriva al selettore del pagamento e al riepilogo. Nessun prezzo cambia: si conserva la scelta.
 */
const SELLER = 'aaaaaaaa-0000-0000-0000-000000000001';
const PRODOTTO = '11111111-1111-1111-1111-111111111111';

const stato = vi.hoisted(() => ({
  utente: null as null | { id: string; email: string },
  pagamento: [] as Array<Record<string, unknown>>,
  riepilogo: [] as Array<Record<string, unknown>>,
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
vi.mock('@/components/checkout/OrderSummary', () => ({
  OrderSummary: (p: Record<string, unknown>) => { stato.riepilogo.push(p); return null; },
  vaiAlPrimoBlocco: () => undefined,
}));
vi.mock('@/components/checkout/CartGroupsList', () => ({ CartGroupsList: () => null }));
vi.mock('@/components/checkout/CouponInput', () => ({ CouponInput: () => null }));

import CheckoutPage from '@/app/checkout/page';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const attendi = async () => { for (let i = 0; i < 20; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

async function monta() {
  stato.pagamento.length = 0; stato.riepilogo.length = 0; stato.link.length = 0; stato.spinte.length = 0;
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(CheckoutPage))); });
  await attendi();
  return { el, smonta: () => act(() => { root.unmount(); el.remove(); }) };
}

const ultimoPagamento = () => stato.pagamento.at(-1) ?? {};
const ultimoRiepilogo = () => stato.riepilogo.at(-1) ?? {};
const bozzaNelBrowser = () => JSON.parse(sessionStorage.getItem('mc_checkout_draft') ?? localStorage.getItem('mc_checkout_draft') ?? 'null');

beforeEach(() => {
  // Giovedì alle 12:00 di Roma: il forno è aperto, la cassa propone le fasce.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-05-28T10:00:00Z'));
  stato.utente = null;
  localStorage.clear(); sessionStorage.clear();
});
afterEach(() => { vi.useRealTimers(); localStorage.clear(); sessionStorage.clear(); });

describe('R07-006 · il ritiro in negozio torna dopo l\'accesso, senza consegna in più', () => {
  it('IL CASO: ospite, spunta il ritiro, «Ho già un account», torna: il ritiro è ancora scelto e la consegna non si paga', async () => {
    const prima = await monta();
    const scegliRitiro = ultimoPagamento().onPickupChange as (v: boolean) => void;
    await act(async () => { scegliRitiro(true); });
    await attendi();
    expect(ultimoPagamento().pickupInStore).toBe(true);
    const totaleAccettato = ultimoRiepilogo().total;
    expect(ultimoRiepilogo().shipping, 'col ritiro la consegna non si paga').toBe(0);

    const versoLAccesso = stato.link.filter((l) => l.href.startsWith('/sign-in') && l.onClick).at(-1);
    expect(versoLAccesso, 'il link «Ho già un account» non c\'è: la prova non misurerebbe niente').toBeTruthy();
    await act(async () => { versoLAccesso!.onClick!(); });
    prima.smonta();
    expect(bozzaNelBrowser()?.ritiroInNegozio, 'la bozza portata all\'accesso ha perso il ritiro').toBe(true);

    // Il ritorno dall'accesso: la cassa si riapre e legge la bozza.
    const dopo = await monta();
    expect(ultimoPagamento().pickupInStore, 'al ritorno il ritiro in negozio è stato tolto').toBe(true);
    expect(ultimoRiepilogo().shipping, 'al ritorno si paga una consegna che il cliente non ha chiesto').toBe(0);
    expect(ultimoRiepilogo().total, 'il totale dopo l\'accesso è salito').toBe(totaleAccettato);
    dopo.smonta();
  });

  it('la sessione scaduta al momento di ordinare porta all\'accesso col ritiro messo da parte', async () => {
    stato.utente = { id: 'u-1', email: 'maria@example.com' };
    // Il modulo pieno: nome e telefono (col ritiro l'indirizzo non serve).
    localStorage.setItem('mc_checkout_draft', JSON.stringify({
      form: { fullName: 'Maria Rossi', address: '', city: '', zip: '', phone: '3331234567', notes: '' },
      metodoPagamento: 'cod', sceltaIl: Date.now(),
    }));
    const prima = await monta();
    const scegliRitiro = ultimoPagamento().onPickupChange as (v: boolean) => void;
    await act(async () => { scegliRitiro(true); });
    await attendi();
    // La sessione scade fra l'apertura della cassa e «Ordina».
    stato.utente = null;
    const modulo = prima.el.querySelector('form');
    expect(modulo, 'il modulo della cassa non c\'è').toBeTruthy();
    await act(async () => { modulo!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await attendi();
    expect(stato.spinte, 'l\'ordine non è arrivato all\'uscita verso l\'accesso').toContain('/sign-in?returnTo=/checkout');
    prima.smonta();
    expect(bozzaNelBrowser()?.ritiroInNegozio, 'la sessione scaduta ha perso il ritiro').toBe(true);

    const dopo = await monta();
    expect(ultimoPagamento().pickupInStore).toBe(true);
    expect(ultimoRiepilogo().shipping).toBe(0);
    dopo.smonta();
  });

  it('controprova: senza ritiro la consegna resta quella di prima, e la bozza non inventa un ritiro', async () => {
    const prima = await monta();
    expect(ultimoPagamento().pickupInStore).toBe(false);
    const consegna = ultimoRiepilogo().shipping as number;
    expect(consegna, 'senza ritiro la consegna si paga: la prova del ritiro misurerebbe niente').toBeGreaterThan(0);
    const versoLAccesso = stato.link.filter((l) => l.href.startsWith('/sign-in') && l.onClick).at(-1);
    await act(async () => { versoLAccesso!.onClick!(); });
    prima.smonta();
    expect(bozzaNelBrowser()?.ritiroInNegozio).toBeUndefined();
    const dopo = await monta();
    expect(ultimoPagamento().pickupInStore).toBe(false);
    expect(ultimoRiepilogo().shipping).toBe(consegna);
    dopo.smonta();
  });
});
