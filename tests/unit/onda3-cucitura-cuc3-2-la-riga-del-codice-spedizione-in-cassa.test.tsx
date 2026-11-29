/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Onda 3 · CUC-CUC3-2 — In cassa la riga «Il codice copre X € della consegna» non aveva nessuna
 * prova: l'unica chiamava `rigaDelCodiceSpedizione` da sola, e nessuna montava la cassa con un
 * codice «Spedizione gratuita» applicato. Se il collegamento si staccava (rigaCodice a null, la
 * condizione su appliedCoupon.freeShipping cambiata), sotto una consegna scontata tornava la frase
 * della tariffa piena e tutto restava verde.
 *
 * Qui la cassa VERA è montata (carrello, prezzi e negozi finti), con i codici accesi per finta
 * (al lancio sono spenti: CODICI_SCONTO_IN_CASSA) e un codice FREE_SHIPPING applicato dal riquadro
 * del codice. Si legge il testo sotto il riquadro della consegna. Banco preso da
 * riparazione-r28-cassa-orari.test.tsx.
 */
const NEGOZIO_A = 'aaaaaaaa-0000-0000-0000-000000000001';
const NEGOZIO_B = 'bbbbbbbb-0000-0000-0000-000000000002';

type RigaCarrello = { id: string; name: string; price: number; quantity: number; sellerId: string; image: string };
const stato = vi.hoisted(() => ({ carrello: [] as RigaCarrello[] }));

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
vi.mock('@/lib/funzioni-al-lancio', async (o) => ({ ...(await o<typeof import('@/lib/funzioni-al-lancio')>()), CODICI_SCONTO_IN_CASSA: true }));
vi.mock('@/lib/coupons', async (o) => ({
  ...(await o<typeof import('@/lib/coupons')>()),
  validateCouponFromBrowser: async () => ({
    ok: true,
    coupon: {
      id: 'c1', code: 'CONSEGNAGRATIS', type: 'FREE_SHIPPING', value: 0, min_subtotal: 0, max_uses: null,
      uses_count: 0, first_order_only: false, expires_at: null, active: true, description: null,
    },
    discount: 0,
    freeShipping: true,
  }),
}));
vi.mock('@/lib/cart', () => ({
  getCart: () => stato.carrello,
  clearCart: vi.fn(), removeFromCart: vi.fn(), rimuoviRigaSenzaVariante: vi.fn(), cartCount: () => stato.carrello.length,
}));
vi.mock('@/lib/promotions', () => ({
  fetchActiveDiscounts: async () => new Map(),
  discountedUnitCents: (p: number) => Math.round(p * 100),
}));
vi.mock('@/lib/queries/seller-public-profiles', () => ({
  fetchSellerPublicMap: async () => new Map([
    [NEGOZIO_A, { id: NEGOZIO_A, store_name: 'Forno', store_lat: 45.05, store_lng: 9.69, store_hours: null }],
    [NEGOZIO_B, { id: NEGOZIO_B, store_name: 'Frutta', store_lat: 45.051, store_lng: 9.691, store_hours: null }],
  ]),
}));
vi.mock('@/lib/supabase/client', () => {
  const risposta = (data: () => unknown) => {
    const b: Record<string, unknown> = {
      select: () => b, eq: () => b, in: () => b, order: () => b, limit: () => b,
      then: (res: (v: unknown) => unknown) => res({ data: data(), error: null }),
    };
    return b;
  };
  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }) },
      from: (t: string) => risposta(() => (t === 'products'
        ? stato.carrello.map((r) => ({ id: r.id, seller_id: r.sellerId, stock: 10, has_variants: false, price: r.price, express_enabled: null }))
        : [])),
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
vi.mock('@/components/checkout/CouponInput', async () => {
  const { createElement: ce } = await import('react');
  return {
    CouponInput: ({ onApply, onCodeChange }: { onApply: () => void; onCodeChange: (c: string) => void }) =>
      ce('button', { type: 'button', 'data-applica-codice': '', onClick: () => { onCodeChange('CONSEGNAGRATIS'); onApply(); } }, 'Applica'),
  };
});

import CheckoutPage from '@/app/checkout/page';
import { VOCE_CONSEGNA } from '@/lib/promesse-pubbliche';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-05-27T08:00:00Z'));
});
afterEach(() => vi.useRealTimers());

const aspetta = async () => { for (let i = 0; i < 20; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const pulito = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** Monta la cassa, applica il codice e legge il riquadro della consegna e la riga sotto. */
async function cassaColCodice(righe: Array<[string, number]>) {
  stato.carrello = righe.map(([negozio, prezzo], i) => ({ id: `p${i}`, name: `Prodotto ${i}`, price: prezzo, quantity: 1, sellerId: negozio, image: '' }));
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(CheckoutPage))); });
  await aspetta();
  const applica = el.querySelector('[data-applica-codice]') as HTMLButtonElement | null;
  expect(applica, 'controprova: il riquadro del codice deve essere a video (codici accesi per finta)').not.toBeNull();
  await act(async () => { applica!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await aspetta();
  const titolo = [...el.querySelectorAll('p')].find((p) => pulito(p.textContent) === VOCE_CONSEGNA);
  expect(titolo, 'controprova: il riquadro della consegna deve essere a video').toBeTruthy();
  const riquadro = titolo!.closest('div')!.parentElement!;
  const cifra = pulito(riquadro.querySelector('span')?.textContent);
  const sotto = riquadro.nextElementSibling?.tagName === 'P' ? pulito(riquadro.nextElementSibling.textContent) : null;
  return { cifra, sotto, smonta: () => act(() => root.unmount()) };
}

describe('CUC-CUC3-2 · la cassa montata col codice «Spedizione gratuita» dice quanto copre il codice', () => {
  it('IL CASO DELLA VOCE — 20 € in un negozio: consegna 1,00 € e «Il codice copre 2,00 €…», non la tariffa piena', async () => {
    const c = await cassaColCodice([[NEGOZIO_A, 20]]);
    expect(c.cifra).toBe('1,00 €');
    expect(c.sotto, 'sotto la consegna scontata manca la riga del codice').toMatch(/^Il codice copre 2,00 € dei 3,00 € di base della consegna/);
    expect(c.sotto).not.toMatch(/3,00 € a negozio|tariffa/i);
    c.smonta();
  });

  it('30 € in un negozio: il codice copre tutta la base, la consegna è gratis e la riga non c’è', async () => {
    const c = await cassaColCodice([[NEGOZIO_A, 30]]);
    expect(c.cifra).toBe('Gratis');
    expect(c.sotto).toBeNull();
    c.smonta();
  });

  it('due negozi (20 € + 30 €): la riga dice la base tolta e gli euro in più da pagare, e torna con la cifra', async () => {
    const c = await cassaColCodice([[NEGOZIO_A, 20], [NEGOZIO_B, 30]]);
    expect(c.cifra).toBe('1,00 €');
    expect(c.sotto).toMatch(/^Il codice toglie i 3,00 € di base della consegna; gli euro in più/);
    c.smonta();
  });
});
