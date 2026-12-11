/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Il nuovo prodotto si scriveva dal browser dritto nel database, già «in vendita»: i controlli del server
 * (una foto, la descrizione, i campi della categoria) non si applicavano, e una scheda senza foto o senza
 * descrizione andava in vetrina. Ora la pubblicazione passa dalla porta del server
 * (`PATCH /api/seller/products/:id`, che è solo il filo verso `salvaProdottoTracciato`): qui la porta è la
 * funzione vera, su un catalogo finto. Un prodotto nuovo incompleto resta bozza, come nel salvataggio dal server.
 */
const stato = vi.hoisted(() => ({
  moduli: [] as Record<string, unknown>[],
  catalogo: new Map<string, Record<string, unknown>>(),
  pubblicazioni: 0,
  push: [] as string[],
  errori: [] as string[],
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: (u: string) => { stato.push.push(u); } }), useSearchParams: () => new URLSearchParams('') }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: (m: string) => { stato.errori.push(m); } } }));
vi.mock('@/components/ui/LoadingState', () => ({ LoadingState: () => createElement('p', null, 'CARICAMENTO') }));
vi.mock('@/lib/analytics/events', async (importOriginal) => ({ ...(await importOriginal<object>()), trackProductPublished: vi.fn(), trackErrorShown: vi.fn() }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: {
      getUser: async () => ({ data: { user: { id: 's1' } } }),
      getSession: async () => ({ data: { session: { access_token: 'tok' } } }),
    },
    from: () => ({
      insert: (riga: Record<string, unknown>) => {
        const id = `nuovo-${stato.catalogo.size + 1}`;
        stato.catalogo.set(id, { ...riga, id });
        return { select: () => ({ single: async () => ({ data: { id }, error: null }) }) };
      },
    }),
  },
}));
// La rotta PATCH è solo il filo fra il browser e `salvaProdottoTracciato`: qui il filo chiama la porta vera.
vi.mock('@/lib/products/salva-dal-browser', async () => {
  const { salvaProdottoTracciato, DaCompletare } = await import('@/lib/products/salvataggio-tracciato');
  const categorie = [{ id: 'c1', name: 'Casa', slug: 'casa', parent_id: null }];
  const db = {
    from: (tabella: string) => ({
      select: () => {
        let id = '';
        const catena = {
          eq: (_c: string, v: string) => { id = v; return catena; },
          maybeSingle: async () => ({ data: stato.catalogo.get(id) ?? null, error: null }),
          then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: tabella === 'categories' ? categorie : [], error: null }).then(ok),
        };
        return catena;
      },
      update: (valori: Record<string, unknown>) => {
        let id = '';
        const scrittura = {
          eq: (c: string, v: string) => { if (c === 'id') id = v; return scrittura; },
          then: (ok: (r: unknown) => unknown) => {
            stato.catalogo.set(id, { ...stato.catalogo.get(id), ...valori });
            return Promise.resolve({ error: null }).then(ok);
          },
        };
        return scrittura;
      },
    }),
  };
  return {
    salvaProdottoDalBrowser: async (o: { prodottoId: string; payload: Record<string, unknown>; origine: string }) => {
      stato.pubblicazioni += 1;
      try {
        const esito = await salvaProdottoTracciato({
          db: db as never, prodottoId: o.prodottoId, attoreId: 's1', payload: o.payload, origine: o.origine, scriviTraccia: () => undefined,
        });
        return esito.campi;
      } catch (e) {
        // Come la rotta: una scheda da completare torna al browser come messaggio.
        if (e instanceof DaCompletare) throw new Error(e.message);
        throw e;
      }
    },
  };
});
vi.mock('@/components/seller/ProductForm', () => ({
  default: (p: Record<string, unknown>) => { stato.moduli.push(p); return createElement('p', null, 'MODULO'); },
}));
vi.mock('@/lib/queries/consegna-veloce-del-negozio', () => ({
  useConsegnaVeloceDelNegozio: () => ({ offre: false, inLettura: false, nonLetta: false }),
}));
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const vero = await importOriginal<typeof import('@tanstack/react-query')>();
  return {
    ...vero,
    useQuery: (o: { queryKey: unknown[] }) => {
      const k = JSON.stringify(o.queryKey);
      if (k.includes('categor')) return { data: [{ id: 'c1', name: 'Casa', slug: 'casa', parent_id: null }], isLoading: false, isError: false, isPending: false, fetchStatus: 'idle', refetch: vi.fn() };
      return { data: undefined, isLoading: false, isError: false, refetch: vi.fn() };
    },
  };
});
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const { default: Pagina } = await import('@/app/seller/products/new/page');

const COMPLETO = {
  name: 'Poltrona in velluto',
  description: 'Poltrona in velluto verde, come nuova, ritiro in negozio.',
  price: 120,
  unit: 'pezzo',
  stock: 1,
  category_id: 'c1',
  images: ['https://x/1.jpg'],
  attributes: {},
  tags: [],
  status: 'available',
};
const CTX = { intent: 'publish', variants: [], campiDallAi: [], scorteViste: {} };
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

async function salva(payload: Record<string, unknown>, ctx: Record<string, unknown> = CTX) {
  const div = document.createElement('div');
  document.body.appendChild(div);
  const root = createRoot(div);
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  await act(async () => { root.render(createElement(QueryClientProvider, { client }, createElement(Pagina))); });
  const modulo = stato.moduli.at(-1);
  expect(modulo, 'controprova: il modulo deve essere a video').toBeTruthy();
  await act(async () => { await (modulo!.onSubmit as (p: unknown, c: unknown) => Promise<unknown>)(payload, ctx); });
  await tick();
  root.unmount();
  expect(stato.catalogo.size, 'controprova: il prodotto deve essere scritto una volta').toBe(1);
  return [...stato.catalogo.values()][0];
}

beforeEach(() => {
  stato.moduli = []; stato.catalogo = new Map(); stato.pubblicazioni = 0; stato.push = []; stato.errori = [];
});

describe('il nuovo prodotto passa dai controlli del server', () => {
  it('senza foto nasce bozza, e il negoziante lo legge', async () => {
    const riga = await salva({ ...COMPLETO, images: [] });
    expect(riga.status, 'un prodotto senza foto è andato in vendita senza passare dai controlli del server').toBe('draft');
    expect(stato.errori.join(' ')).toMatch(/bozza/);
    expect(stato.errori.join(' ')).toMatch(/foto/);
    expect(stato.push).toEqual(['/seller/products/nuovo-1/edit']);
  });

  it('senza descrizione nasce bozza', async () => {
    const riga = await salva({ ...COMPLETO, description: '' });
    expect(riga.status, 'un prodotto senza descrizione è andato in vendita senza passare dai controlli del server').toBe('draft');
    expect(stato.errori.join(' ')).toMatch(/Descrizione/);
  });

  it('con la scheda completa va in vendita, passando dalla porta del server', async () => {
    const riga = await salva(COMPLETO);
    expect(riga.status).toBe('available');
    expect(stato.pubblicazioni, 'la messa in vendita deve passare dalla porta del server').toBe(1);
    expect(stato.errori).toEqual([]);
    expect(stato.push).toEqual(['/seller/products']);
  });

  it('«Salva come bozza» resta bozza e non chiede la pubblicazione', async () => {
    const riga = await salva({ ...COMPLETO, images: [], status: 'draft' }, { ...CTX, intent: 'draft' });
    expect(riga.status).toBe('draft');
    expect(stato.pubblicazioni).toBe(0);
    expect(stato.push).toEqual(['/seller/products']);
  });
});
