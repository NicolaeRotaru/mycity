/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act, type ComponentType } from 'react';
import { monta, testoVisibile } from './aiuti/monta-componente';
import { accendi, clicca } from './aiuti/schermo';

/**
 * R08-013 — LE CHIAMATE DELLA CHAT PRODOTTI NON AVEVANO TEMPO MASSIMO E SI ROMPEVANO SU UNA PAGINA D'ERRORE.
 *
 * Il componente e' montato davvero. Caso 1: il server risponde 502 con una pagina HTML invece di
 * dati: il negoziante legge una frase chiara (non il testo grezzo del parser). Caso 2: il server
 * non risponde mai: dopo il tempo massimo (orologio finto) c'e' un messaggio d'errore e la chat
 * si puo' usare di nuovo.
 */

const errori: string[] = [];
vi.mock('sonner', () => ({
  toast: Object.assign(() => {}, {
    error: (m: string) => { errori.push(String(m)); },
    success: () => {},
    warning: () => {},
  }),
}));

const globali = globalThis as Record<string, unknown>;
let fetchOriginale: typeof fetch;
let chiamate = 0;

async function scrivi(radice: HTMLElement, testo: string) {
  const area = radice.querySelector('textarea') as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, testo);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const invia = (radice: HTMLElement) => radice.querySelector('button[aria-label="Invia"]') as HTMLButtonElement;

beforeAll(() => {
  fetchOriginale = globalThis.fetch;
  if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};
});
beforeEach(() => {
  chiamate = 0;
  errori.length = 0;
  globali.__UTENTE__ = { id: 'forno-1' };
  globali.__GETTONE__ = 'gettone-di-prova';
});
afterEach(() => {
  vi.useRealTimers();
  globalThis.fetch = fetchOriginale;
  delete globali.__UTENTE__;
  delete globali.__GETTONE__;
  document.body.innerHTML = '';
});

describe('R08-013 la chat prodotti regge una pagina d\'errore e un server che non risponde', () => {
  let Chat: ComponentType<Record<string, unknown>>;
  beforeAll(async () => {
    Chat = (await monta('components/SupportProductAssistant.tsx')).default as ComponentType<Record<string, unknown>>;
  }, 60000);

  it('risposta text/html 502: messaggio chiaro, niente testo del parser, chat di nuovo usabile', async () => {
    globalThis.fetch = (async () => {
      chiamate++;
      return new Response('<html><body><h1>502 Bad Gateway</h1></body></html>', {
        status: 502,
        headers: { 'content-type': 'text/html' },
      });
    }) as typeof fetch;
    const s = accendi(Chat);
    await scrivi(s.radice, 'metti a 4,90 il pane');
    await act(async () => { clicca(invia(s.radice)); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(errori.length, 'nessun errore mostrato').toBeGreaterThan(0);
    const detto = errori.join(' | ');
    expect(detto).not.toMatch(/JSON|Unexpected token|<html|DOCTYPE|syntax/i);
    expect(detto).toMatch(/server/i);
    // Chat usabile: un secondo invio parte.
    await scrivi(s.radice, 'riprovo');
    await act(async () => { clicca(invia(s.radice)); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(chiamate).toBe(2);
    s.smonta();
  });

  it('server che non risponde: dopo il tempo massimo c\'e\' un errore e la chat si riusa', async () => {
    globalThis.fetch = ((_u: unknown, init?: { signal?: AbortSignal }) => {
      chiamate++;
      return new Promise((_ok, no) => {
        init?.signal?.addEventListener('abort', () => no(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      });
    }) as typeof fetch;
    const s = accendi(Chat);
    await scrivi(s.radice, 'metti a 4,90 il pane');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => { clicca(invia(s.radice)); });
    expect(chiamate).toBe(1);
    expect(errori.length).toBe(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(200_000); });
    expect(errori.length, 'nessun errore dopo il tempo massimo').toBeGreaterThan(0);
    expect(errori.join(' | ')).toMatch(/non risponde/i);
    expect(testoVisibile(s.radice)).toContain('Ops');
    // Chat di nuovo usabile: il pulsante non e' piu' in attesa e un nuovo invio parte.
    await scrivi(s.radice, 'riprovo');
    expect(invia(s.radice).disabled).toBe(false);
    await act(async () => { clicca(invia(s.radice)); });
    expect(chiamate).toBe(2);
    s.smonta();
  });

  it('chat chiusa mentre la richiesta e in volo: niente toast ne errori dopo il tempo massimo', async () => {
    globalThis.fetch = ((_u: unknown, init?: { signal?: AbortSignal }) => {
      chiamate++;
      return new Promise((_ok, no) => {
        init?.signal?.addEventListener('abort', () => no(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      });
    }) as typeof fetch;
    const s = accendi(Chat);
    await scrivi(s.radice, 'metti a 4,90 il pane');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => { clicca(invia(s.radice)); });
    expect(chiamate).toBe(1);
    s.smonta();
    await act(async () => { await vi.advanceTimersByTimeAsync(200_000); });
    expect(errori, 'toast comparso su una chat gia chiusa').toEqual([]);
  });
});
