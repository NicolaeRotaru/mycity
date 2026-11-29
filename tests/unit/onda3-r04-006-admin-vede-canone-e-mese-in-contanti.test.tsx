// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * onda3 R04-006 — IN ADMIN L'ABBONAMENTO IN CONTANTI DICE CANONE E DA QUANDO È SBLOCCATO.
 *
 * Admin → Preventivi col link diceva solo «contanti da ritirare al primo servizio», per sempre: il
 * canone salvato al «Sì» dell'agente (migrazione 999) non si vedeva, né da quando la pagina era
 * sbloccata. Ora la riga dice «Canone 300,00 € al mese · sbloccata dal 27 novembre 2026 · 1° mese».
 * Lo stato «incassato» resta una scelta di Nicola (non c'è ancora dove segnarlo).
 */
const stato = vi.hoisted(() => ({ contanti: { status: 200, corpo: {} as unknown } }));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('@/lib/api/middleware', () => ({
  withAdminAuth: (gestore: (ctx: Record<string, unknown>) => unknown) => (req: Request) => gestore({ req, user: { id: 'admin-1' } }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (t: string) => {
      if (t !== 'abbonamenti_servizi') throw new Error(`tabella inattesa ${t}`);
      const filtri: unknown[][] = [];
      const q = {
        select: (c: string) => { filtri.push(['select', c]); return q; },
        eq: (c: string, v: unknown) => { filtri.push(['eq', c, v]); return q; },
        in: (c: string, v: unknown) => { filtri.push(['in', c, v]); return q; },
        limit: async () => {
          const ok = JSON.stringify(filtri).includes('"origine","contanti"') && JSON.stringify(filtri).includes('"active","past_due"');
          return ok
            ? { data: [{ seller_id: 'gc-1', fascia: 'business', canone_centesimi: 60000, creato_il: '2026-11-27T10:00:00Z' }], error: null }
            : { data: null, error: { message: 'filtri sbagliati' } };
        },
      };
      return q;
    },
  }),
}));

import PreventiviColLink from '@/app/admin/preventivi/page';
import { GET } from '@/app/api/admin/abbonamenti-in-contanti/route';
import { meseDelCanone } from '@/lib/agenzia/mese-del-canone';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let c: HTMLDivElement;
const pausa = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

const RIGA = {
  sellerId: 'gc-1', negozio: 'Grida Caffè', stato: 'accettato', fascia: 'business', creatoIl: '2026-11-27T09:00:00Z',
  accettatoIl: '2026-11-27T10:00:00Z', link: 'https://x/preventivo/a', schedaRicevutaIl: null, visitaIl: null, sbloccatoInContanti: 'business',
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-28T10:00:00Z'));
  stato.contanti = {
    status: 200,
    corpo: { ok: true, data: [{ sellerId: 'gc-1', fascia: 'business', canoneCentesimi: 60000, sbloccatoIl: '2026-11-27T10:00:00Z' }] },
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.startsWith('/api/admin/preventivi-col-link')) return new Response(JSON.stringify({ ok: true, data: [RIGA] }), { status: 200 });
    if (url.startsWith('/api/admin/abbonamenti-in-contanti')) return new Response(JSON.stringify(stato.contanti.corpo), { status: stato.contanti.status });
    throw new Error(`fetch inatteso ${url}`);
  }));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  c?.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function monta() {
  c = document.createElement('div');
  document.body.appendChild(c);
  root = createRoot(c);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(PreventiviColLink))));
  for (let i = 0; i < 6; i++) await pausa();
}

describe('onda3 R04-006 · canone e mese dell abbonamento in contanti in Admin', () => {
  it('la riga sbloccata in contanti dice canone, giorno dello sblocco e a che mese siamo', async () => {
    await monta();
    const riga = c.querySelector('[data-testid="canone-in-contanti"]');
    expect(riga, 'il canone salvato non si vede: «contanti da ritirare» resta uguale per sempre').toBeTruthy();
    const testo = (riga?.textContent ?? '').replace(/\s+/g, ' ');
    expect(testo).toContain('Canone 600,00 € al mese');
    expect(testo).toContain('sbloccata dal 27 novembre 2026');
    expect(testo).toContain('2° mese');
  });

  it('se la lettura degli abbonamenti non riesce la lista resta com era', async () => {
    stato.contanti = { status: 503, corpo: { ok: false } };
    await monta();
    expect(c.textContent).toContain('Grida Caffè');
    expect(c.textContent).toContain('contanti da ritirare al primo servizio');
    expect(c.querySelector('[data-testid="canone-in-contanti"]')).toBeNull();
  });

  it('la rotta legge solo gli abbonamenti in contanti in corso', async () => {
    const r = await (GET as unknown as (q: Request) => Promise<Response>)(new Request('https://x/api/admin/abbonamenti-in-contanti'));
    const corpo = await r.json();
    expect(corpo).toEqual({ ok: true, data: [{ sellerId: 'gc-1', fascia: 'business', canoneCentesimi: 60000, sbloccatoIl: '2026-11-27T10:00:00Z' }] });
  });

  it('il mese si conta a giorni di Piacenza dallo sblocco', () => {
    expect(meseDelCanone('2026-11-27T10:00:00Z', new Date('2026-11-28T10:00:00Z'))).toBe(1);
    expect(meseDelCanone('2026-11-27T10:00:00Z', new Date('2026-12-26T22:00:00Z'))).toBe(1);
    // 26/12 alle 23:30 UTC è già il 27/12 a Piacenza.
    expect(meseDelCanone('2026-11-27T10:00:00Z', new Date('2026-12-26T23:30:00Z'))).toBe(2);
    expect(meseDelCanone('2026-11-27T10:00:00Z', new Date('2027-11-27T10:00:00Z'))).toBe(13);
    expect(meseDelCanone('2026-11-27T10:00:00Z', new Date('2026-11-26T10:00:00Z'))).toBeNull();
    expect(meseDelCanone('non è una data')).toBeNull();
  });
});
