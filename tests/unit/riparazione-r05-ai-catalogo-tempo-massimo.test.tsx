/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, type ComponentType } from 'react';
import { accendi } from './aiuti/schermo';

/**
 * R05 — L'AI sul catalogo (app/seller/products/ai-batch/page.tsx) chiamava le sue rotte senza un
 * tempo massimo: con una rete che non risponde «Avvia sul catalogo» girava per sempre e il negozio
 * non leggeva niente. Le rotte AI hanno 120 s (`maxDuration` di `app/api/ai/**` in vercel.json):
 * fino a lì la pagina aspetta, poco dopo smette e lo dice in italiano.
 *
 * Qui la pagina vera, con una rete finta che non risponde mai (smette solo se la si ferma, come la
 * rete vera) e l'orologio finto per far passare i due minuti.
 */

const rete = vi.hoisted(() => ({
  avvio: 'muta' as 'muta' | 'html502' | 'riuscito',
  fermate: 0,
  errori: [] as string[],
}));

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
vi.mock('sonner', () => ({
  toast: {
    success: () => {},
    info: () => {},
    warning: () => {},
    error: (m: unknown) => { rete.errori.push(String(m)); },
  },
}));
vi.mock('@/lib/analytics/events', () => ({ trackErrorShown: () => {} }));

const aspettaDavvero = globalThis.setTimeout.bind(globalThis);
async function aspetta() {
  for (let i = 0; i < 15; i++) {
    await act(async () => { await new Promise((r) => aspettaDavvero(r, 0)); });
  }
}
const pulsante = (testo: string) =>
  Array.from(document.querySelectorAll('button')).find((b) => (b.textContent ?? '').trim().includes(testo)) as HTMLButtonElement | undefined;
const clic = (b: HTMLButtonElement) => b.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

/** Conta le richieste fermate anche DOPO la risposta: un freno lasciato acceso scatta lo stesso. */
function contaLeFermate(init?: RequestInit) {
  init?.signal?.addEventListener('abort', () => { rete.fermate += 1; });
}

/** Una rete che non risponde: la promessa resta aperta finché qualcuno non ferma la richiesta. */
function nessunaRisposta(init?: RequestInit): Promise<Response> {
  return new Promise((_, rifiuta) => {
    const segnale = init?.signal;
    segnale?.addEventListener('abort', () => {
      rete.fermate += 1;
      rifiuta(new DOMException('This operation was aborted', 'AbortError'));
    });
  });
}

async function apriIlLotto() {
  const { default: Pagina } = await import('@/app/seller/products/ai-batch/page');
  const s = accendi(Pagina as ComponentType);
  await aspetta();
  s.agisci(() => clic(pulsante('Catalogo AI')!));
  await aspetta();
  return s;
}

beforeEach(() => {
  rete.avvio = 'muta';
  rete.fermate = 0;
  rete.errori = [];
  try { window.localStorage.clear(); } catch { /* niente memoria */ }
  vi.stubGlobal('fetch', async (percorso: string, init?: RequestInit) => {
    if (percorso.startsWith('/api/ai/catalog-batch/status')) {
      contaLeFermate(init);
      return new Response('null', { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (percorso === '/api/ai/catalog-batch/start') {
      if (rete.avvio === 'riuscito') {
        contaLeFermate(init);
        return new Response(JSON.stringify({ jobId: 'lavoro-1', total: 3, status: 'processing' }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (rete.avvio === 'html502') {
        return new Response('<html><body><h1>502 Bad Gateway</h1></body></html>', { status: 502, headers: { 'content-type': 'text/html' } });
      }
      return nessunaRisposta(init);
    }
    throw new Error(`chiamata inattesa: ${percorso}`);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('l\'AI sul catalogo non aspetta per sempre', () => {
  it('fino ai 120 s delle rotte aspetta; poco dopo la richiesta si ferma e il negozio legge cosa fare', async () => {
    const s = await apriIlLotto();
    const avvia = pulsante('Avvia sul catalogo');
    expect(avvia, 'controprova: il pulsante di avvio deve esserci').toBeDefined();

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    s.agisci(() => clic(avvia!));
    await aspetta();

    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    await aspetta();
    expect(rete.fermate, 'la pagina ha abbandonato una richiesta che il server poteva ancora finire').toBe(0);
    expect(rete.errori).toEqual([]);

    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    await aspetta();
    expect(rete.fermate, 'dopo il tempo delle rotte la richiesta resta aperta per sempre').toBe(1);
    expect(rete.errori.join(' | ')).toMatch(/non ha risposto in tempo/);
    expect(rete.errori.join(' | ')).not.toMatch(/abort|AbortError|connessione/i);
    s.smonta();
  });

  // Collaudo: senza `clearTimeout` la prova restava verde. Il freno di una chiamata riuscita va
  // spento: altrimenti scatta lo stesso dopo 125 s, su una richiesta già finita.
  it('dopo un avvio riuscito il freno si spegne: in 200 s nessuna interruzione e nessun «tempo scaduto»', async () => {
    rete.avvio = 'riuscito';
    const s = await apriIlLotto();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    s.agisci(() => clic(pulsante('Avvia sul catalogo')!));
    await aspetta();
    expect(rete.errori, 'controprova: l\'avvio deve riuscire').toEqual([]);

    await act(async () => { await vi.advanceTimersByTimeAsync(200_000); });
    await aspetta();
    expect(rete.fermate, 'il freno di una chiamata già riuscita è scattato lo stesso').toBe(0);
    expect(rete.errori.join(' | ')).not.toMatch(/non ha risposto in tempo/);
    expect(rete.errori).toEqual([]);
    s.smonta();
  });

  it('una pagina d\'errore 502 in html diventa una frase italiana, non un errore da programmatore', async () => {
    rete.avvio = 'html502';
    const s = await apriIlLotto();
    s.agisci(() => clic(pulsante('Avvia sul catalogo')!));
    await aspetta();
    expect(rete.errori).toHaveLength(1);
    expect(rete.errori[0]).not.toMatch(/Unexpected token|JSON|SyntaxError|<html/i);
    expect(rete.errori[0]).toMatch(/Riprova/);
    s.smonta();
  });
});
