// @vitest-environment jsdom
/**
 * R08-012 — SE IL NEGOZIANTE CONTINUA A SCRIVERE MENTRE IL SITO SI SALVA, QUELLO CHE HA AGGIUNTO SPARIVA.
 *
 * Al ritorno del salvataggio la bozza veniva rimpiazzata con la risposta del server, che porta il
 * sito com'era quando e' partito: il testo scritto nel frattempo spariva senza avviso. Qui l'editor
 * e' montato davvero (react-query vero): si avvia il salvataggio, si scrive ancora, il salvataggio
 * risolve; il testo nuovo deve essere ancora nel campo e l'editor deve restare «da salvare».
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { defaultSite } from '@/lib/store-site';

const globali = globalThis as Record<string, unknown>;
globali.IS_REACT_ACT_ENVIRONMENT = true;

const sito = defaultSite();
const paginaId = sito.pages[0].id;

vi.mock('@/lib/supabase/client', () => {
  const profilo = { id: 'negozio-1', store_name: 'Forno', store_site: null, is_approved: false };
  const catena: Record<string, unknown> = {};
  catena.select = () => catena;
  catena.eq = () => catena;
  catena.single = async () => ({ data: profilo, error: null });
  return {
    supabase: {
      auth: {
        getUser: async () => ({ data: { user: { id: 'negozio-1' } } }),
        getSession: async () => ({ data: { session: null } }),
      },
      from: () => catena,
    },
  };
});
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {} }),
  usePathname: () => '/seller/site',
  useSearchParams: () => new URLSearchParams(`page=${(globalThis as Record<string, unknown>).__PAGINA__}`),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k, useLocale: () => 'it' }));
const errori: string[] = [];
vi.mock('sonner', () => ({ toast: Object.assign(() => {}, { success: () => {}, error: (m: string) => { errori.push(String(m)); }, warning: () => {} }) }));

let radice: Root | null = null;
let div: HTMLDivElement | null = null;
let chiudiSalvataggio: (() => void) | null = null;

beforeEach(() => {
  globali.__PAGINA__ = paginaId;
  window.scrollTo = (() => {}) as never;
  vi.stubGlobal('fetch', (_u: unknown, init?: { body?: string }) => new Promise<Response>((ok) => {
    const inviato = JSON.parse(String(init?.body)).site;
    chiudiSalvataggio = () => ok(new Response(JSON.stringify({ ok: true, data: { site: inviato } }), { status: 200 }));
  }));
});
afterEach(async () => {
  await act(async () => { radice?.unmount(); });
  div?.remove();
  vi.unstubAllGlobals();
  delete globali.__PAGINA__;
});

const aspetta = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function scrivi(el: HTMLInputElement, testo: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, testo);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const campoTitolo = () =>
  Array.from(div!.querySelectorAll('input')).find((i) => i.value === sito.pages[0].title) as HTMLInputElement;

describe('R08-012 scrivere mentre il sito si salva non fa sparire il testo nuovo', () => {
  it('il testo scritto dopo l\'avvio del salvataggio resta nel campo e l\'editor resta «da salvare»', async () => {
    const { default: SiteEditor } = await import('@/components/seller/site/SiteEditor');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    div = document.createElement('div');
    document.body.appendChild(div);
    radice = createRoot(div);
    await act(async () => {
      radice!.render(createElement(QueryClientProvider, { client: qc }, createElement(SiteEditor)));
    });
    await aspetta();

    const impostazioni = Array.from(div.querySelectorAll('button')).find((b) => b.textContent?.includes('Impostazioni pagina')) as HTMLButtonElement;
    await act(async () => { impostazioni.click(); });
    // Una prima modifica, poi «Salva sito».
    await scrivi(campoTitolo(), 'Titolo A');
    const salva = Array.from(div.querySelectorAll('button')).find((b) => b.textContent?.includes('Salva sito')) as HTMLButtonElement;
    await act(async () => { salva.click(); });
    await aspetta();
    expect(chiudiSalvataggio, 'il salvataggio non e partito').not.toBeNull();

    // Mentre il salvataggio e in corso il negoziante scrive ancora.
    const campo = Array.from(div.querySelectorAll('input')).find((i) => i.value === 'Titolo A') as HTMLInputElement;
    expect(campo).toBeTruthy();
    await scrivi(campo, 'Titolo A e ancora altro');

    // Il salvataggio risolve (con il sito com'era quando e' partito).
    await act(async () => { chiudiSalvataggio!(); });
    await aspetta();

    const dopo = Array.from(div.querySelectorAll('input')).map((i) => i.value);
    expect(dopo, 'il testo scritto durante il salvataggio e sparito').toContain('Titolo A e ancora altro');
    expect(dopo).not.toContain('Titolo A');
    expect(div.textContent, 'l\'editor non dice piu «da salvare»').toContain('Modifiche non salvate');
  });

  it('R08-012 salvataggio che non risponde: dopo 20 s errore visibile e bozza non persa', async () => {
    errori.length = 0;
    vi.stubGlobal('fetch', (_u: unknown, init?: { signal?: AbortSignal }) => new Promise<Response>((_ok, no) => {
      init?.signal?.addEventListener('abort', () => no(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    const { default: SiteEditor } = await import('@/components/seller/site/SiteEditor');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    div = document.createElement('div');
    document.body.appendChild(div);
    radice = createRoot(div);
    await act(async () => {
      radice!.render(createElement(QueryClientProvider, { client: qc }, createElement(SiteEditor)));
    });
    await aspetta();
    const impostazioni = Array.from(div.querySelectorAll('button')).find((b) => b.textContent?.includes('Impostazioni pagina')) as HTMLButtonElement;
    await act(async () => { impostazioni.click(); });
    await scrivi(campoTitolo(), 'Titolo B');
    const salva = Array.from(div.querySelectorAll('button')).find((b) => b.textContent?.includes('Salva sito')) as HTMLButtonElement;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await act(async () => { salva.click(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(errori.length, 'errore prima del tempo').toBe(0);
      await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
    } finally {
      vi.useRealTimers();
    }
    await aspetta();
    expect(errori.join(' | ')).toMatch(/non ha risposto in tempo/);
    expect(Array.from(div.querySelectorAll('input')).map((i) => i.value)).toContain('Titolo B');
    expect(div.textContent).toContain('Modifiche non salvate');
    expect((Array.from(div.querySelectorAll('button')).find((b) => b.textContent?.includes('Salva sito')) as HTMLButtonElement).disabled).toBe(false);
  });
});
