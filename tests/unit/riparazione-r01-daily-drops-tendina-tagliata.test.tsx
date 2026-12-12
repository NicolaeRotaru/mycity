// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * R01-009 — Admin → Daily drops: la tendina dei prodotti ne mostra al massimo 500 in ordine alfabetico.
 * Con più di 500 prodotti la pagina lo dice (500 di N); con meno nessun avviso.
 */
const stato = vi.hoisted(() => ({ totale: 0, righe: 0 }));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    from: (t: string) => {
      const b: Record<string, unknown> = {};
      const passa = () => b;
      // Come PostgREST: il conteggio esce solo se la select lo chiede ({ count: 'exact' }).
      let chiedeConteggio = false;
      Object.assign(b, {
        select: (_colonne?: string, opzioni?: { count?: string }) => { chiedeConteggio = opzioni?.count === 'exact'; return b; },
        eq: passa, order: passa, limit: passa, gte: passa,
        then: (ok: (r: unknown) => unknown) =>
          Promise.resolve(
            t === 'products'
              ? {
                  data: Array.from({ length: stato.righe }, (_, i) => ({ id: `p${i}`, name: `Prodotto ${i}`, price: 1 })),
                  error: null,
                  count: chiedeConteggio ? stato.totale : null,
                }
              : { data: [], error: null },
          ).then(ok),
      });
      return b;
    },
  },
}));

import AdminDailyDropsPage from '@/app/admin/daily-drops/page';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let c: HTMLDivElement;
const pausa = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
async function monta() {
  c = document.createElement('div');
  document.body.appendChild(c);
  root = createRoot(c);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => root.render(createElement(QueryClientProvider, { client: qc }, createElement(AdminDailyDropsPage))));
  for (let i = 0; i < 6; i++) await pausa();
}
afterEach(async () => { await act(async () => root.unmount()); c.remove(); });

describe('R01-009 — la tendina dei daily drops dice quando taglia', () => {
  it('più di 500 prodotti: dice che ne mostra 500 su N', async () => {
    stato.righe = 500; stato.totale = 732;
    await monta();
    const avviso = c.querySelector('#drop-prodotti-tagliati');
    expect(avviso, 'manca l\'avviso').not.toBeNull();
    expect(avviso!.textContent).toContain('500');
    expect(avviso!.textContent).toContain('732');
    expect(avviso!.textContent).toMatch(/altri/);
    // l'avviso è legato alla tendina: il lettore di schermo lo legge insieme al campo
    expect(c.querySelector('select')!.getAttribute('aria-describedby')).toBe('drop-prodotti-tagliati');
  });

  it('meno di 500 prodotti: nessun avviso', async () => {
    stato.righe = 42; stato.totale = 42;
    await monta();
    expect(c.querySelector('#drop-prodotti-tagliati')).toBeNull();
    expect(c.querySelectorAll('select option')).toHaveLength(43);
    expect(c.querySelector('select')!.getAttribute('aria-describedby')).toBeNull();
  });
});
