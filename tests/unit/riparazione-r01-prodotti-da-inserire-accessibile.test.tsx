// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * R01-001 — Prodotti da inserire: il bottone «quantità e orari» dice se il pannello è aperto
 * (aria-expanded + aria-controls) e «Vedi la vetrina» avvisa che apre una nuova scheda.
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
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    json: async () => ({ ok: true, data: [{ sellerId: 's1', negozio: 'Forno', indirizzo: null, approvato: true, accettatoIl: null, visitaIl: null, disponibilita: null, prodottiInseriti: 0 }] }),
  })));
  c = document.createElement('div');
  document.body.appendChild(c);
  root = createRoot(c);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => root.render(createElement(QueryClientProvider, { client: qc }, createElement(ProdottiDaInserire))));
  for (let i = 0; i < 6; i++) await pausa();
}
afterEach(async () => { await act(async () => root.unmount()); c.remove(); vi.unstubAllGlobals(); });

const bottone = () => [...c.querySelectorAll('button')].find((b) => /quantità e orari/.test(b.textContent ?? ''))!;

describe('R01-001 — prodotti da inserire, bottone e link che dicono cosa fanno', () => {
  it('il bottone dice se il pannello è aperto e lo indica con aria-controls', async () => {
    await monta();
    const b = bottone();
    expect(b.getAttribute('aria-expanded')).toBe('false');
    await act(async () => { b.click(); });
    expect(bottone().getAttribute('aria-expanded')).toBe('true');
    const id = bottone().getAttribute('aria-controls');
    expect(id).toBeTruthy();
    expect(c.querySelector(`#${id}`)?.getAttribute('data-testid')).toBe('modifica-risposte');
  });

  it('«Vedi la vetrina» avvisa della nuova scheda e ha rel noopener noreferrer', async () => {
    await monta();
    const a = [...c.querySelectorAll('a')].find((x) => /Vedi la vetrina/.test(x.textContent ?? ''))!;
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(a.textContent).toMatch(/nuova scheda/);
  });
});
