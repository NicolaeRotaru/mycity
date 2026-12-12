/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * R16-010 — Indirizzo, CAP e città del profilo non si correggono più.
 *
 * Dal 5/11 il Profilo non mostra più indirizzo, CAP e città (la cassa non li usa: gli indirizzi
 * di consegna stanno nella rubrica). Ma /sell li leggeva ancora per precompilare la residenza del
 * negoziante: arrivava un indirizzo vecchio che nessuno poteva più rettificare dal Profilo.
 *
 * 25/11/2026 — Il modulo corto di /sell la residenza non la chiede più: si scrive dal Profilo del
 * negozio, nel riquadro «Dati del titolare». La regola resta la stessa e si guarda dove vive
 * adesso: la residenza si precompila SOLO con quella scritta dal negoziante (legal_residence_*),
 * mai con l'indirizzo vecchio del profilo.
 */

const stato = vi.hoisted(() => ({
  profilo: null as Record<string, unknown> | null,
  valoriDelModulo: null as Record<string, unknown> | null,
  inizialiTitolare: null as Record<string, unknown> | null,
  quandoSalvati: null as null | (() => void),
  inizialiBonifici: null as Record<string, unknown> | null,
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), usePathname: () => '/seller/profile' }));
vi.mock('@/lib/supabase/client', () => {
  const lettura = () => {
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = () => q;
    q.single = async () => ({ data: stato.profilo, error: null });
    q.maybeSingle = async () => ({ data: stato.profilo, error: null });
    return q;
  };
  return { supabase: { auth: { getUser: async () => ({ data: { user: { id: 'n1', email: 'a@b.it' } } }) }, from: () => lettura() } };
});
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ isAuthenticated: true, isLoading: false, isSeller: false }),
}));
vi.mock('@/components/SellerApplicationForm', () => ({
  default: (p: { defaultValues: Record<string, unknown> }) => {
    stato.valoriDelModulo = p.defaultValues;
    return createElement('form', { 'data-prova': 'modulo-venditore' });
  },
}));
vi.mock('@/components/seller/DatiDelTitolare', () => ({
  default: (p: { iniziali: Record<string, unknown>; quandoSalvati?: () => void }) => {
    stato.inizialiTitolare = p.iniziali;
    stato.quandoSalvati = p.quandoSalvati ?? null;
    return createElement('form', { 'data-prova': 'dati-del-titolare' });
  },
}));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('sonner', () => ({ toast: Object.assign(() => undefined, { success: () => undefined, error: () => undefined, info: () => undefined }) }));
vi.mock('@/components/VendorForm', () => ({ default: () => null }));
vi.mock('@/components/PushNotificationOptIn', () => ({ default: () => null }));
vi.mock('@/components/seller/DatiPerIBonifici', () => ({
  default: (p: { iniziali: Record<string, unknown> }) => {
    stato.inizialiBonifici = p.iniziali;
    return createElement('form', { 'data-prova': 'bonifici' });
  },
}));
vi.mock('@/components/seller/PartitaIvaDelNegozio', () => ({
  default: (p: { quandoSalvata?: (piva: string) => void }) =>
    createElement('button', { 'data-prova': 'salva-iva', type: 'button', onClick: () => p.quandoSalvata?.('01234567897') }, 'salva'),
}));
vi.mock('@/components/seller/GestisciAbbonamento', () => ({ default: () => null }));
vi.mock('@/components/seller/PianoNelProfilo', () => ({ default: () => null }));
vi.mock('@/components/seller/CanaliDelNegozio', () => ({ default: () => null }));


const accesi2: Root[] = [];
beforeEach(() => { stato.inizialiBonifici = null; });
afterEach(() => { for (const r of accesi2.splice(0)) act(() => r.unmount()); document.body.innerHTML = ''; });

describe('R11-005 il Profilo passa ai bonifici la partita IVA appena salvata', () => {
  it('prima manca; salvata nel riquadro, il modulo dei bonifici la riceve dalla pagina', async () => {
    stato.profilo = { id: 'n1', role: 'seller', is_approved: false, store_name: 'Forno' };
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const { default: Pagina } = await import('@/app/seller/profile/page');
    const radice = document.createElement('div');
    document.body.appendChild(radice);
    const root = createRoot(radice);
    accesi2.push(root);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Pagina))); });
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    expect(stato.inizialiBonifici).toMatchObject({ businessVatNumber: '' });
    await act(async () => { (radice.querySelector('[data-prova="salva-iva"]') as HTMLButtonElement).click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    expect(stato.inizialiBonifici).toMatchObject({ businessVatNumber: '01234567897' });
  });
});
