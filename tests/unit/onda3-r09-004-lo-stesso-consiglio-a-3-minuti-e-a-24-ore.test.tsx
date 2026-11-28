/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, type ComponentType } from 'react';
import { accendi } from './aiuti/schermo';

/**
 * Onda 3 (R09-004) — LO STESSO INVIO SENZA RISPOSTA, LO STESSO CONSIGLIO A 3 MINUTI E A 24 ORE.
 *
 * Un invio del lotto AI rimasto senza risposta puo' essere partito ed essere stato pagato. A 3
 * minuti il riquadro diceva «Scartalo e avviane un altro»; a 24 ore la rotta dello stato chiude la
 * riga dicendo «chiedi all'assistenza prima di avviarne un altro» e la pagina nasconde «Avvia».
 * Stesso rischio (un lotto pagato due volte), consiglio opposto. Adesso il riquadro dei 3 minuti
 * dice quello che dice la riga delle 24 ore; «Scarta» resta, per dopo la conferma dell'assistenza.
 *
 * La pagina vera chiede lo stato alla rotta vera, con un database finto (lo scaffale della prova
 * riparazione-r02-invio-incerto-senza-rotella).
 */

const db = vi.hoisted(() => ({ lavori: [] as Record<string, unknown>[] }));

vi.mock('@/lib/funzioni-al-lancio', async (originale) => ({
  ...((await originale()) as Record<string, unknown>),
  AI_NEGOZI_ACCESA: true,
}));
vi.mock('@/lib/api/middleware', () => ({
  withSellerAuth: (h: (ctx: { user: { id: string }; req: Request }) => unknown) => (req: Request) =>
    h({ user: { id: 'negozio-1' }, req }),
}));
vi.mock('@/lib/rate-limit', () => ({
  rateLimitAsync: vi.fn(async () => ({ allowed: true, retryAfterSec: 0 })),
  getClientIp: () => '1.2.3.4',
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));

vi.mock('@/lib/supabase/server', () => {
  type Riga = Record<string, unknown>;
  const tabella = () => {
    const filtri: ((r: Riga) => boolean)[] = [];
    let valori: Riga | null = null;
    let limite: number | null = null;
    let una = false;
    const esegui = () => {
      const scelte = db.lavori.filter((r) => filtri.every((f) => f(r)));
      if (valori) {
        db.lavori = db.lavori.map((r) => (scelte.includes(r) ? { ...r, ...valori } : r));
        return { data: scelte.map((r) => ({ id: r.id })), error: null };
      }
      const out = limite === null ? scelte : scelte.slice(0, limite);
      return { data: una ? out[0] ?? null : out, error: null };
    };
    const q = {
      select: () => q,
      order: () => q,
      eq: (c: string, v: unknown) => { filtri.push((r) => r[c] === v); return q; },
      in: (c: string, vs: unknown[]) => { filtri.push((r) => vs.includes(r[c])); return q; },
      limit: (n: number) => { limite = n; return q; },
      update: (v: Riga) => { valori = v; return q; },
      single: () => { una = true; return q; },
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(esegui()).then(ok, ko),
    };
    return q;
  };
  return { getAdminSupabase: () => ({ from: tabella }) };
});
vi.mock('@/lib/ai/batch', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/ai/batch')>();
  return { ...actual, pollBatch: vi.fn() };
});

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { access_token: 'gettone' } }, error: null }),
      getUser: async () => ({ data: { user: { id: 'negozio-1' } }, error: null }),
    },
    from: () => { throw new Error('la pagina del lotto non legge il database dal browser'); },
  },
}));
vi.mock('@/components/seller/CatalogCopilot', () => ({ default: () => null }));
vi.mock('@/components/products/ImportFromUrlBox', () => ({ default: () => null }));
vi.mock('next/navigation', () => {
  const rotta = { push: () => {}, replace: () => {}, refresh: () => {}, back: () => {}, prefetch: () => {} };
  return { useRouter: () => rotta, usePathname: () => '/seller/products/ai-batch', useSearchParams: () => new URLSearchParams() };
});
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return {
    default: function Collegamento({ href, children, ...resto }: { href: unknown; children?: unknown } & Record<string, unknown>) {
      return ce('a', { ...resto, href: String(href) }, children as never);
    },
  };
});
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {}, warning: () => {} } }));
vi.mock('@/lib/analytics/events', () => ({ trackErrorShown: () => {} }));

import { GET as stato } from '@/app/api/ai/catalog-batch/status/route';
import { INVIO_SENZA_RISPOSTA } from '@/lib/ai/batch';

const ADESSO = new Date('2026-11-28T10:00:00Z');
const minutiFa = (m: number) => new Date(ADESSO.getTime() - m * 60_000).toISOString();
const rigaInInvio = (minuti: number) => ({
  id: 'job-1', seller_id: 'negozio-1', operation: 'improve', status: 'submitting', batch_id: null,
  target_lang: null, total: 12, results: [], created_at: minutiFa(minuti), error: INVIO_SENZA_RISPOSTA,
});

async function aspetta() {
  for (let i = 0; i < 15; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }
}
const pulsante = (testo: string) =>
  Array.from(document.querySelectorAll('button')).find((b) => (b.textContent ?? '').trim().includes(testo)) as HTMLButtonElement | undefined;
const clic = (b: HTMLButtonElement) => b.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

async function apriIlLotto() {
  const { default: Pagina } = await import('@/app/seller/products/ai-batch/page');
  const s = accendi(Pagina as ComponentType);
  await aspetta();
  s.agisci(() => clic(pulsante('Catalogo AI')!));
  await aspetta();
  return s;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ADESSO);
  db.lavori = [];
  try { window.localStorage.clear(); } catch { /* niente memoria */ }
  vi.stubGlobal('fetch', async (percorso: string) => {
    if (percorso.startsWith('/api/ai/catalog-batch/status')) return stato(new Request(`http://localhost${percorso}`) as never);
    throw new Error(`chiamata inattesa: ${percorso}`);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const CONSIGLIO = /chiedi all['’]assistenza\s+prima di avviarne un altro/;

describe('R09-004 — l\'invio senza risposta dice la stessa cosa a 3 minuti e a 24 ore', () => {
  it('a 10 minuti: chiedi all\'assistenza prima di avviarne un altro, non «scartalo e avviane un altro»', async () => {
    db.lavori = [rigaInInvio(10)];
    const s = await apriIlLotto();
    const testo = document.body.textContent ?? '';
    expect(testo).toMatch(/non ha avuto risposta/);
    expect(testo, 'il riquadro dei 3 minuti dice ancora di avviarne un altro').not.toMatch(/avviane un altro/i);
    expect(testo).toMatch(CONSIGLIO);
    expect(testo).toMatch(/potrebbe essere partito/);
    // «Scarta» resta (unico modo di sbloccare il negozio), «Avvia» no; e c'e' la strada per l'assistenza.
    expect(pulsante('Scarta')).toBeTruthy();
    expect(pulsante('Avvia sul catalogo')).toBeUndefined();
    expect(Array.from(document.querySelectorAll('a')).some((a) => a.getAttribute('href') === '/contact')).toBe(true);
    s.smonta();
  });

  it('a 25 ore la riga chiusa dice lo stesso consiglio, e «Avvia» non c\'e\'', async () => {
    db.lavori = [rigaInInvio(25 * 60)];
    const s = await apriIlLotto();
    const testo = document.body.textContent ?? '';
    expect(testo).toMatch(CONSIGLIO);
    expect(testo).not.toMatch(/Puoi avviarne un altro/);
    expect(pulsante('Avvia sul catalogo')).toBeUndefined();
    s.smonta();
  });
});
