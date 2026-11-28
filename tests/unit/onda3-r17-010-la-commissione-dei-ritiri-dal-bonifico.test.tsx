// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { disegna } from './aiuti/cabina-admin';

/**
 * Onda 3 R17-010 — Nella pagina Guadagni il negozio leggeva che la commissione dei ritiri pagati al banco
 * «te la chiediamo noi»: falso. La regola (lib/ritiro-in-negozio.ts, Admin → Bonifici) è che si toglie dal
 * bonifico del lunedì, e quel che il bonifico non copre va nella fattura del mese. E la cifra è quella del
 * periodo scelto in alto, non della settimana del bonifico: la frase adesso lo dice.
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

/** Un ritiro in negozio pagato in contanti al banco: 20,00 € in cassa, 2,00 € di commissione. */
const ritiro = {
  id: 'o-ritiro-1', total_price: 20, created_at: oggi, delivery_status: 'DELIVERED', payment_method: 'cod',
  payment_status: 'PAID', payout_status: 'CASH_IN_STORE', payout_at: null, seller_payout_cents: 1800,
  seller_payout_reversed_cents: 0, refunded_amount_cents: 0, application_fee_cents: 200, stripe_transfer_id: null,
  stripe_reversal_id: null, pickup_in_store: true, wallet_applied_cents: 0,
};

async function laPagina() {
  stato.righe = [ritiro];
  const mod = (await import('@/app/seller/earnings/page')) as { default: () => ReactNode };
  const r = await disegna(createElement(mod.default));
  chiudi = r.chiudi;
  const frase = () =>
    Array.from(r.host.querySelectorAll('p')).find((p) => p.textContent?.includes('al banco (ritiro in negozio)'))?.textContent ?? '';
  return { r, frase };
}

describe('Onda 3 R17-010 — la commissione dei ritiri al banco si toglie dal bonifico del lunedì', () => {
  it('la frase dice che la togliamo dal bonifico del lunedì, non che la chiediamo', async () => {
    const { frase } = await laPagina();

    expect(frase(), 'la frase dei ritiri al banco non c’è').not.toBe('');
    expect(frase()).not.toMatch(/te la chiediamo noi/);
    expect(frase()).toMatch(/la togliamo dal bonifico del lunedì/);
    expect(frase()).toMatch(/fattura del mese/);
    expect(frase()).toMatch(/2,00\s*€/);
  });

  it('le cifre dicono di quale periodo sono, e cambiano frase col periodo scelto', async () => {
    const { r, frase } = await laPagina();

    expect(frase()).toMatch(/^Negli ultimi 30 giorni, incassati da te al banco/);
    const tutto = Array.from(r.host.querySelectorAll('button')).find((b) => b.textContent === 'Tutto')!;
    await act(async () => { tutto.click(); });
    expect(frase()).toMatch(/^In tutto lo storico, incassati da te al banco/);
  });
});
