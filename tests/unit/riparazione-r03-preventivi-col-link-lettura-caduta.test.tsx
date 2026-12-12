/**
 * @vitest-environment jsdom
 */
/**
 * R03-005 — Nei preventivi col link, una lettura dei contanti (o delle schede) caduta non deve passare per
 * «nessun abbonamento»: la rotta annota l'errore e lo dice nella risposta, la pagina lo mostra, e
 * `fermaInContanti` annota il guasto prima di restituire null. Senza la 999 (colonna o tabella mancante)
 * si va avanti come prima.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type Esito = { data: unknown; error: { code?: string; message: string } | null };
const stato = vi.hoisted(() => ({
  esiti: {} as Record<string, { data: unknown; error: { code?: string; message: string } | null }>,
  logErrori: [] as unknown[][],
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: (...a: unknown[]) => { stato.logErrori.push(a); }, warn: vi.fn(), info: vi.fn() },
}));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://esempio.it' } }));
vi.mock('@/lib/api/middleware', () => ({
  withAdminAuth: (h: (c: unknown) => unknown) => async (req: Request) => h({ req, user: { id: 'admin-1' } }),
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      const chiave = tabella;
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'order', 'limit', 'eq', 'in', 'not']) q[m] = () => q;
      q.then = (ok: (r: Esito) => unknown, ko?: (e: unknown) => unknown) =>
        Promise.resolve(stato.esiti[chiave] ?? { data: [], error: null }).then(ok, ko);
      return q;
    },
  }),
}));
vi.mock('sonner', () => ({ toast: Object.assign(() => undefined, { success: () => undefined, error: () => undefined }) }));
vi.mock('@/components/ui/LoadingState', () => ({ LoadingState: () => null }));

const LINK = [{ seller_id: 's1', codice: 'abc', stato: 'accettato', fascia_scelta: 'business', creato_il: '2026-12-01T10:00:00Z', accettato_il: null, profiles: { store_name: 'Grida Caffè' } }];

beforeEach(() => {
  stato.esiti = { preventivi_con_codice: { data: LINK, error: null } };
  stato.logErrori = [];
});

async function chiamaGet() {
  const { GET } = await import('@/app/api/admin/preventivi-col-link/route');
  const r = await (GET as unknown as (req: Request) => Promise<Response>)(new Request('http://x'));
  return r.json() as Promise<{ ok: boolean; data: unknown[]; contantiLetti: boolean; schedeLette: boolean }>;
}

describe('R03-005 — la rotta dice quando la lettura è caduta', () => {
  it('lettura dei contanti caduta (timeout): contantiLetti false e un log d\'errore', async () => {
    stato.esiti.abbonamenti_servizi = { data: null, error: { message: 'canceling statement due to statement timeout', code: '57014' } };
    const corpo = await chiamaGet();
    expect(corpo.ok).toBe(true);
    expect(corpo.contantiLetti).toBe(false);
    expect(corpo.schedeLette).toBe(true);
    expect(stato.logErrori.length).toBeGreaterThan(0);
  });

  it('lettura delle schede caduta: schedeLette false e un log d\'errore', async () => {
    stato.esiti.schede_clienti = { data: null, error: { message: 'connection terminated' } };
    const corpo = await chiamaGet();
    expect(corpo.schedeLette).toBe(false);
    expect(corpo.contantiLetti).toBe(true);
    expect(stato.logErrori.length).toBeGreaterThan(0);
  });

  it('senza la 999 (colonna mancante) si va avanti come prima: nessun allarme, nessun log', async () => {
    stato.esiti.abbonamenti_servizi = { data: null, error: { code: '42703', message: 'column abbonamenti_servizi.origine does not exist' } };
    const corpo = await chiamaGet();
    expect(corpo.contantiLetti).toBe(true);
    expect(stato.logErrori).toEqual([]);
  });
});

describe('R03-005 — fermaInContanti annota il guasto', () => {
  it('un errore di scrittura restituisce null e passa dal logger', async () => {
    const { fermaInContanti } = await import('@/lib/agenzia/abbonamento-contanti');
    const q: Record<string, unknown> = {};
    for (const m of ['update', 'eq', 'in', 'select']) q[m] = () => q;
    q.then = (ok: (r: Esito) => unknown) => Promise.resolve({ data: null, error: { message: 'timeout' } }).then(ok);
    const r = await fermaInContanti({ from: () => q } as never, 's1');
    expect(r).toBeNull();
    expect(stato.logErrori.length).toBe(1);
  });
});

describe('R03-005 — la pagina mostra la lettura caduta', () => {
  let root: Root; let radice: HTMLElement;
  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    radice = document.createElement('div'); document.body.appendChild(radice); root = createRoot(radice);
  });
  afterEach(() => { act(() => root.unmount()); radice.remove(); vi.unstubAllGlobals(); });

  async function apri(corpo: unknown) {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (
      String(url).includes('abbonamenti-in-contanti')
        ? new Response(JSON.stringify({ ok: true, data: [] }), { status: 200 })
        : new Response(JSON.stringify(corpo), { status: 200 })
    )));
    const { default: Pagina } = await import('@/app/admin/preventivi/page');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() => root.render(createElement(QueryClientProvider, { client: qc }, createElement(Pagina))));
    for (let i = 0; i < 40 && !radice.textContent?.includes('Preventivi col link'); i++) {
      await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    }
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  }
  const riga = { sellerId: 's1', negozio: 'Grida Caffè', stato: 'accettato', fascia: 'business', creatoIl: '2026-12-01T10:00:00Z', accettatoIl: null, link: 'x', schedaRicevutaIl: null, sbloccatoInContanti: null };

  it('contantiLetti false: la pagina avvisa che non riesce a leggere i contanti', async () => {
    await apri({ ok: true, data: [riga], contantiLetti: false, schedeLette: true });
    expect(radice.textContent).toContain('Non riesco a leggere i contanti');
  });

  it('schedeLette false: la pagina avvisa che non riesce a leggere le schede', async () => {
    await apri({ ok: true, data: [riga], contantiLetti: true, schedeLette: false });
    expect(radice.textContent).toContain('Non riesco a leggere le schede');
  });

  it('tutto letto: nessun avviso', async () => {
    await apri({ ok: true, data: [riga], contantiLetti: true, schedeLette: true });
    expect(radice.textContent).not.toContain('Non riesco a leggere');
  });
});
