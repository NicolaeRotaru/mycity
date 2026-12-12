// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';

/**
 * R01-010 — Admin → Prodotti da inserire. Senza rete la lettura restava «in pausa» di React Query:
 * né caricamento, né errore, né «vuoto». Ora: appesa → caricamento; caduta/rifiutata → errore; lista vuota → «vuoto».
 */
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('next/link', () => ({ default: ({ href, children, ...r }: { href: string; children?: ReactNode }) => createElement('a', { href, ...r }, children) }));

import ProdottiDaInserire from '@/app/admin/prodotti-da-inserire/page';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let c: HTMLDivElement;
const pausa = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
async function monta() {
  c = document.createElement('div');
  document.body.appendChild(c);
  root = createRoot(c);
  // Come QueryProvider del sito: un ritentativo (retry: 1), qui senza l'attesa (retryDelay breve).
  const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 1 } } });
  await act(async () => root.render(createElement(QueryClientProvider, { client: qc }, createElement(ProdottiDaInserire))));
  for (let i = 0; i < 6; i++) await pausa();
}
const risposta = (corpo: unknown, ok = true) => ({ ok, json: async () => corpo }) as unknown as Response;

beforeEach(() => { onlineManager.setOnline(false); });
afterEach(async () => {
  await act(async () => root.unmount());
  c.remove();
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});

describe('R01-010 — prodotti da inserire dice sempre in che stato è', () => {
  it('lettura appesa: si vede il caricamento', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    await monta();
    expect(c.querySelector('[role="status"]'), 'manca il caricamento').not.toBeNull();
    expect(c.textContent).not.toContain('Nessun negozio da riempire');
  });

  it('senza rete (il browser risulta offline e fetch rifiuta): si vede il messaggio d\'errore', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
    await monta();
    expect(c.textContent).toContain('Non riesco a leggere i negozi');
    expect(c.textContent).toContain('Controlla la connessione e riprova.');
    expect(c.textContent).not.toContain('Failed to fetch');
    expect(c.textContent).not.toContain('Nessun negozio da riempire');
  });

  it('rete tornata dopo l\'errore: la pagina rilegge da sola e mostra la lista', async () => {
    let rete = false;
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (!rete) throw new TypeError('Failed to fetch');
      return risposta({ ok: true, data: [{ sellerId: 's1', negozio: 'Forno Rosso', indirizzo: null, approvato: true, accettatoIl: null, visitaIl: null, disponibilita: null, prodottiInseriti: 0 }] });
    }));
    await monta();
    expect(c.textContent).toContain('Non riesco a leggere i negozi');
    rete = true;
    await act(async () => { onlineManager.setOnline(true); });
    for (let i = 0; i < 6; i++) await pausa();
    expect(c.textContent).toContain('Forno Rosso');
    expect(c.textContent).not.toContain('Non riesco a leggere');
  });

  it('lettura rifiutata dal server: errore con il suo messaggio', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => risposta({ ok: false, error: { message: 'Accesso negato' } }, false)));
    await monta();
    expect(c.textContent).toContain('Non riesco a leggere i negozi');
    expect(c.textContent).toContain('Accesso negato');
  });

  it('lista vuota: si dice «vuoto»', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => risposta({ ok: true, data: [] })));
    await monta();
    expect(c.textContent).toContain('Nessun negozio da riempire');
    expect(c.textContent).not.toContain('Non riesco a leggere');
  });
});
