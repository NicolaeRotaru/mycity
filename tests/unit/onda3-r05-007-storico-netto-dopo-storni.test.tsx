// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { disegna } from './aiuti/cabina-admin';

/**
 * Onda 3 R05-007 — Nello storico dei guadagni la colonna «Netto» mostrava `seller_payout_cents`, mentre
 * torre e riquadro usano il netto meno gli storni (`nettoDopoStorni`): dopo un rimborso parziale il
 * negozio leggeva due netti diversi per lo stesso ordine.
 */

const oggi = new Date().toISOString();
const stato = vi.hoisted(() => ({ righe: [] as unknown[] }));
function catena(): unknown {
  const p: unknown = new Proxy(function () {}, {
    get: (_t, k) => (k === 'then' ? (ok: (r: unknown) => unknown) => Promise.resolve({ data: stato.righe, error: null }).then(ok) : () => p),
    apply: () => p,
  });
  return p;
}
vi.mock('@/lib/supabase/client', () => ({
  supabase: { from: () => catena(), auth: { getUser: async () => ({ data: { user: { id: 'forno' } } }), getSession: async () => ({ data: { session: null } }) } },
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => createElement('a', { href }, children) }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k, useLocale: () => 'it' }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('@/components/seller/StripeConnectButton', () => ({ default: () => null }));
vi.mock('@/components/seller/StripeDashboardButton', () => ({ default: () => null }));

let chiudi: (() => void) | null = null;
afterEach(() => { chiudi?.(); chiudi = null; });

/** Un contante consegnato e versato: 56,70 € di netto, 10,00 € tornati indietro con un rimborso parziale. */
const stornato = {
  id: 'o-stornato-1', total_price: 63, created_at: oggi, delivery_status: 'DELIVERED', payment_method: 'cod',
  payment_status: 'PARTIALLY_REFUNDED', payout_status: 'PAID_MANUALLY', payout_at: oggi, seller_payout_cents: 5670,
  seller_payout_reversed_cents: 1000, refunded_amount_cents: 1100, application_fee_cents: 630, stripe_transfer_id: null,
  stripe_reversal_id: null, pickup_in_store: false, wallet_applied_cents: 0,
};

describe('Onda 3 R05-007 — lo storico dei guadagni toglie gli storni come torre e riquadro', () => {
  it('dopo un rimborso parziale la colonna «Netto» dice 46,70 €, non 56,70 €', async () => {
    stato.righe = [stornato];
    const mod = (await import('@/app/seller/earnings/page')) as { default: () => ReactNode };
    const r = await disegna(createElement(mod.default));
    chiudi = r.chiudi;

    const riga = Array.from(r.host.querySelectorAll('tr')).find((tr) => tr.textContent?.includes('#o-storna'));
    expect(riga, 'la riga dello storico non c’è').toBeDefined();
    const celle = Array.from(riga!.querySelectorAll('td'));
    const netto = celle[2]?.textContent ?? '';
    expect(netto, 'lo storico mostra il netto pieno, senza togliere lo storno').toMatch(/^46,70\s*€$/);
    // Il riquadro dei contanti, sugli stessi ordini, dice lo stesso netto: la cifra compare anche fuori dalla riga.
    const fuoriDallaRiga = (r.host.textContent ?? '').split('46,70').length - 1 - ((riga!.textContent ?? '').split('46,70').length - 1);
    expect(fuoriDallaRiga).toBeGreaterThan(0);
  });
});
