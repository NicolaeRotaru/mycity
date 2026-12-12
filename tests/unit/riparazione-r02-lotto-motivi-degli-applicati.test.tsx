/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, type ComponentType } from 'react';
import { accendi } from './aiuti/schermo';

/**
 * La rotta «applica» del lotto manda il motivo anche sugli esiti «applicato» (categoria proposta e
 * non spostata, «categoria non cambiata, mancano: …»). La pagina leggeva solo i motivi dei saltati.
 */
const avvisi = vi.hoisted(() => ({ tutti: [] as string[] }));

vi.mock('@/lib/funzioni-al-lancio', async (originale) => ({
  ...((await originale()) as Record<string, unknown>),
  AI_NEGOZI_ACCESA: true,
}));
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
vi.mock('sonner', () => {
  const registra = (m: unknown) => { avvisi.tutti.push(String(m)); };
  return { toast: { success: registra, info: registra, error: registra, warning: registra } };
});
vi.mock('@/lib/analytics/events', () => ({ trackErrorShown: () => {} }));

let rispostaApplica: Record<string, unknown> = {};
const lavoro = {
  id: 'job-1', operation: 'improve', status: 'ready', total: 2, targetLang: null, error: null,
  results: [{ product_id: 'p1', patch: { name: 'Nome nuovo 1' } }, { product_id: 'p2', patch: { name: 'Nome nuovo 2' } }],
  counts: { total: 2, withChanges: 2 },
};

async function aspetta() {
  for (let i = 0; i < 15; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const pulsante = (testo: string) =>
  Array.from(document.querySelectorAll('button')).find((b) => (b.textContent ?? '').trim().includes(testo)) as HTMLButtonElement | undefined;
const clic = (b: HTMLButtonElement) => b.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  avvisi.tutti.length = 0;
  try { window.localStorage.clear(); } catch { /* niente memoria */ }
  vi.stubGlobal('fetch', async (percorso: string) => {
    if (percorso.startsWith('/api/ai/catalog-batch/status')) return json(lavoro);
    if (percorso === '/api/ai/catalog-batch/apply') return json(rispostaApplica);
    throw new Error(`chiamata inattesa: ${percorso}`);
  });
});
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

async function applicaIlLavoro() {
  const { default: Pagina } = await import('@/app/seller/products/ai-batch/page');
  const s = accendi(Pagina as ComponentType);
  await aspetta();
  s.agisci(() => clic(pulsante('Catalogo AI')!));
  await aspetta();
  s.agisci(() => clic(pulsante('Applica a tutti')!));
  await aspetta();
  s.smonta();
}

describe('la pagina del lotto mostra il motivo degli esiti «applicato»', () => {
  it('«categoria non cambiata, mancano…» su un applicato si legge', async () => {
    rispostaApplica = {
      ok: true, applied: 2, ripetibile: false,
      esiti: [
        { productId: 'p1', esito: 'applicato', motivo: 'categoria non cambiata, mancano: Allergeni, Ingredienti' },
        { productId: 'p2', esito: 'applicato' },
      ],
    };
    await applicaIlLavoro();
    expect(avvisi.tutti.join(' | ')).toContain('categoria non cambiata, mancano: Allergeni, Ingredienti');
  });

  it('senza motivi sugli applicati non compare nessuna nota', async () => {
    rispostaApplica = { ok: true, applied: 1, ripetibile: false, esiti: [{ productId: 'p1', esito: 'applicato' }] };
    await applicaIlLavoro();
    expect(avvisi.tutti.join(' | ')).not.toMatch(/con una nota/);
  });
});
