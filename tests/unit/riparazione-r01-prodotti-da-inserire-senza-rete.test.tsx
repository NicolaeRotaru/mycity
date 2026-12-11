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
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
    expect(c.textContent).not.toContain('Nessun negozio da riempire');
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
