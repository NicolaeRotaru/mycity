/**
 * @vitest-environment jsdom
 */
/**
 * CUC-R16-003 — Il marchio pubblico (testata, barra annunci, piè di pagina) passa dalla rotta in cache
 * /api/catalogo/vetrina (60 s). Dopo il salvataggio la pagina Branding faceva rileggere il marchio
 * pubblico: la rilettura passava dalla stessa cache, e chi aveva appena salvato vedeva nella testata il
 * marchio di prima fino a un minuto. Adesso il marchio salvato va subito nella cache del browser.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { queryKeys } from '@/lib/queries/keys';
import { normalizeBranding, type Branding } from '@/lib/site-branding';

const vecchio = vi.hoisted(() => ({ wordmark: 'MyCity vecchio' }));

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { branding: null }, error: null }) }) }),
    }),
  },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/admin/AdminUI', () => ({ AdminPageTitle: () => null }));
vi.mock('@/components/admin/LoadError', () => ({ LoadError: () => null }));
vi.mock('@/components/ui/LoadingState', () => ({ LoadingState: () => null }));

let root: Root | null = null;
let contenitore: HTMLDivElement;
let qc: QueryClient;
let salvato: Branding;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  contenitore = document.createElement('div');
  document.body.appendChild(contenitore);
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const base = normalizeBranding(null);
  salvato = { ...base, footer: { ...base.footer, text: 'Il testo nuovo del piè di pagina' } } as Branding;
  // Quello che la testata ha in cache prima del salvataggio (letto dalla rotta).
  qc.setQueryData(queryKeys.branding.public, { ...base, ...vecchio });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { branding: salvato } }), { status: 200 })));
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  contenitore.remove();
  vi.unstubAllGlobals();
});

describe('CUC-R16-003 — dopo il salvataggio la testata mostra subito il marchio salvato', () => {
  it('la cache del marchio pubblico prende quello salvato, senza aspettare la rotta in cache', async () => {
    const { default: Pagina } = await import('@/app/admin/branding/page');
    await act(async () => {
      root = createRoot(contenitore);
      root.render(createElement(QueryClientProvider, { client: qc }, createElement(Pagina)));
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const salva = [...contenitore.querySelectorAll('button')].find((b) => b.textContent?.includes('Salva'));
    expect(salva, 'il pulsante Salva non si trova').toBeTruthy();
    await act(async () => { salva!.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

    expect(qc.getQueryData(queryKeys.branding.public), 'la testata resta col marchio di prima fino a un minuto').toEqual(normalizeBranding(salvato));
    expect(qc.getQueryState(queryKeys.branding.public)?.isInvalidated).toBe(false);
  });
});
