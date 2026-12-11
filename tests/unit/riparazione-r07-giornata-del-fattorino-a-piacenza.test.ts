/**
 * @vitest-environment jsdom
 */
// Il telefono del fattorino e' lontano da Roma: va impostato PRIMA che si usino le date.
process.env.TZ = 'Pacific/Auckland';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { giornoPiacenza, inizioGiornoPiacenza } from '@/lib/tempo-piacenza';

const mondo = vi.hoisted(() => ({ filtri: [] as Array<{ colonna: string; valore: unknown }> }));

vi.mock('sonner', () => ({ toast: { error: () => {}, success: () => {} } }));
vi.mock('next-intl', () => import('./aiuti/finti/next-intl.mjs'));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: { href: string; children: unknown }) => ce('a', { href, ...r }, children as never) };
});
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ profile: { full_name: 'Gino Bianchi' }, userEmail: null }),
}));
vi.mock('@/lib/logger', () => ({ logger: { warn: () => {}, error: () => {}, info: () => {}, debug: () => {} } }));
vi.mock('@/lib/analytics/events', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  trackRiderOrderAccepted: () => {},
}));
vi.mock('@/lib/supabase/client', () => {
  const catena = (tavola: string) => {
    const risposta = () =>
      tavola === 'profiles' ? { data: { rider_is_online: true, rider_zones: [] }, error: null } : { data: [], error: null };
    const c: Record<string, unknown> = {};
    for (const m of ['eq', 'in', 'order', 'update', 'limit', 'select']) c[m] = () => c;
    c.gte = (colonna: string, valore: unknown) => {
      if (tavola === 'orders') mondo.filtri.push({ colonna, valore });
      return c;
    };
    c.single = async () => risposta();
    c.maybeSingle = async () => risposta();
    c.then = (ok: (x: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(risposta()).then(ok, ko);
    return c;
  };
  return {
    supabase: {
      from: catena,
      rpc: async () => ({ data: null, error: null }),
      auth: { getUser: async () => ({ data: { user: { id: 'gino' } }, error: null }) },
    },
  };
});

const { default: Bacheca } = await import('@/app/rider/page');

let radice: Root | null = null;
let div: HTMLDivElement | null = null;

async function apriLaBacheca() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  div = document.createElement('div');
  document.body.appendChild(div);
  radice = createRoot(div);
  await act(async () => {
    radice!.render(createElement(QueryClientProvider, { client: qc }, createElement(Bacheca as never)));
  });
  for (let i = 0; i < 4; i++) await act(async () => { await vi.advanceTimersByTimeAsync(250); });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mondo.filtri = [];
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ incassi: [] }), { status: 200 })));
});

afterEach(async () => {
  await act(async () => { radice?.unmount(); });
  div?.remove();
  radice = null;
  div = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('la bacheca del fattorino parte dalla mezzanotte di Piacenza anche con il telefono altrove', () => {
  it('il fuso del telefono di prova e\' davvero lontano da Roma', () => {
    // Auckland e' 12-13 ore avanti a Roma: se il fuso non avesse effetto la prova sotto non direbbe nulla.
    expect(Math.abs(new Date('2026-12-10T12:00:00Z').getTimezoneOffset())).toBeGreaterThanOrEqual(600);
  });

  for (const [quando, mezzanotteDiRoma] of [
    ['2026-12-10T23:30:00Z', '2026-12-10T23:00:00.000Z'], // 00:30 a Roma, 12:30 ad Auckland
    ['2026-12-10T22:30:00Z', '2026-12-09T23:00:00.000Z'], // 23:30 a Roma, 11:30 ad Auckland
  ] as const) {
    it(`alle ${quando} la pagina chiede i guadagni di oggi da ${mezzanotteDiRoma}`, async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(quando));
      await apriLaBacheca();
      const filtro = mondo.filtri.find((f) => f.colonna === 'delivered_at');
      expect(filtro, 'la pagina non ha chiesto i guadagni del giorno').toBeDefined();
      expect(filtro!.valore).toBe(mezzanotteDiRoma);
    });
  }
});

describe('la giornata del fattorino parte dalla mezzanotte di Piacenza', () => {
  it("a cavallo della mezzanotte (23:30 UTC = 00:30 a Roma) l'inizio e' la mezzanotte di Roma", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T23:30:00Z'));
    expect(inizioGiornoPiacenza(giornoPiacenza()).toISOString()).toBe('2026-12-10T23:00:00.000Z');
    vi.setSystemTime(new Date('2026-07-10T22:30:00Z'));
    expect(inizioGiornoPiacenza(giornoPiacenza()).toISOString()).toBe('2026-07-10T22:00:00.000Z');
  });

  it('la bacheca del fattorino calcola «oggi» cosi\' e non con la mezzanotte del telefono', () => {
    const src = readFileSync(join(process.cwd(), 'app', 'rider', 'page.tsx'), 'utf8');
    expect(src).toContain('inizioGiornoPiacenza(giornoPiacenza())');
    expect(src).not.toMatch(/setHours\(0,\s*0,\s*0,\s*0\)/);
  });
});
