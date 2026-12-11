/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const src = readFileSync('app/checkout/page.tsx', 'utf8');

/**
 * 11/12/2026 — La guardia della riga «Consegna a domicilio» cercava una frase sola del sorgente: una
 * cassa che scrivesse «Gratis», «consegna gratuita» o «0,00 €» altrove, col carrello non letto, la
 * lasciava verde. Qui sotto la cassa vera si monta con la lettura del carrello caduta e si legge
 * tutto quello che scrive (il riepilogo compreso): nessuna forma di «gratis», nessuno zero come
 * consegna. Impalcatura come in onda3-r18-017-adesso-col-carrello-non-letto, orologio finto.
 */
const SELLER = 'aaaaaaaa-0000-0000-0000-000000000001';
const PRODOTTO = '11111111-1111-1111-1111-111111111111';
const visti = vi.hoisted(() => ({ prodottiGiu: false }));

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
  fetchSellerPublicMap: async () =>
    new Map([[SELLER, { id: SELLER, store_name: 'Forno', store_lat: 45.05, store_lng: 9.69, store_hours: null }]]),
}));
vi.mock('@/lib/supabase/client', () => {
  const risposta = (data: unknown, error: unknown = null) => {
    const b: Record<string, unknown> = {
      select: () => b, eq: () => b, in: () => b, order: () => b, limit: () => b,
      then: (res: (v: unknown) => unknown) => res({ data, error }),
    };
    return b;
  };
  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }) },
      from: (t: string) =>
        t === 'products' && visti.prodottiGiu
          ? risposta(null, { code: 'XX000', message: 'rete caduta' })
          : risposta(t === 'products' ? [{ id: PRODOTTO, seller_id: SELLER, stock: 10, has_variants: false, price: 5, express_enabled: null }] : []),
    },
  };
});
vi.mock('@/components/checkout/DeliverySlotPicker', () => ({ DeliverySlotPicker: () => null }));
vi.mock('@/components/checkout/StepCard', async () => ({ StepCard: ({ children }: { children?: unknown }) => children ?? null }));
vi.mock('@/components/checkout/StepIndicator', () => ({ StepIndicator: () => null, CHECKOUT_STEPS: [] }));
vi.mock('@/components/checkout/ScheletroCassa', () => ({ ScheletroCassa: () => null }));
vi.mock('@/components/checkout/ShippingAddressForm', () => ({ ShippingAddressForm: () => null, useCoordinateDellaZona: () => ({ coordinate: null }), useZonaDellIndirizzo: () => ({ coordinate: null, inRicerca: false }) }));
vi.mock('@/components/checkout/PaymentMethodSelector', () => ({ PaymentMethodSelector: () => null, raccogliMetodoScelto: () => null }));
vi.mock('@/components/checkout/CartGroupsList', () => ({ CartGroupsList: () => null }));
vi.mock('@/components/checkout/CouponInput', () => ({ CouponInput: () => null }));

import CheckoutPage from '@/app/checkout/page';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const reteDiPartenza = globalThis.fetch;

describe('R19-014 · carrello non letto: stato d\'errore con «Riprova», senza cifre', () => {
  it('il riquadro d\'errore ha il pulsante «Riprova» che rilegge la cassa', () => {
    const i = src.indexOf('Non riesco a leggere il carrello.</strong>');
    expect(i).toBeGreaterThan(0);
    const blocco = src.slice(i, i + 500);
    expect(blocco).toMatch(/onClick=\{\(\) => void rileggiLaCassa\(\)\}[^>]*>Riprova</);
  });
  it('la riga «Consegna a domicilio» non scrive «Gratis» se i gruppi non sono letti', () => {
    expect(src).toMatch(/groups\.length === 0 \? '—' : consegnaDaPagare === 0/);
  });
});

/** Ogni modo di dire che la consegna non si paga: «Gratis», «GRATIS», «gratuita», «0,00 €», «€ 0». */
const CONSEGNA_GRATIS = /grat[iu]|0,00\s*€|€\s*0(?:[,.]00)?(?![\d,.])/i;

describe('carrello non letto: la cassa non scrive «gratis» in nessuna forma', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-05-27T08:00:00Z'));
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
    return { el, smonta: () => { act(() => root.unmount()); el.remove(); } };
  }

  it('lettura del carrello caduta: niente «Gratis», «gratuita» o «0,00 €» in tutta la cassa', async () => {
    visti.prodottiGiu = true;
    const { el, smonta } = await monta();
    const testo = el.textContent ?? '';
    expect(testo, 'controprova: la cassa deve dire che non ha letto il carrello').toContain('Non riesco a leggere il carrello');
    expect(testo.match(CONSEGNA_GRATIS)?.[0] ?? null, 'col carrello non letto la cassa promette la consegna gratis').toBeNull();
    smonta();
  });

  it('controprova: carrello letto, la consegna ha la sua cifra', async () => {
    const { el, smonta } = await monta();
    const testo = el.textContent ?? '';
    expect(testo).not.toContain('Non riesco a leggere il carrello');
    expect(testo).toMatch(/\d+,\d{2}\s*€/);
    smonta();
  });
});
