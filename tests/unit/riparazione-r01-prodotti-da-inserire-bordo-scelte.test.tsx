// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * R01-004 — Prodotti da inserire: le scelte NON selezionate (quantità, giorni, momenti) hanno un bordo
 * visibile, col colore dei token del sito, almeno 3:1 sullo sfondo del pannello (cream-100).
 */
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('next/link', () => ({ default: ({ href, children, ...r }: { href: string; children?: ReactNode }) => createElement('a', { href, ...r }, children) }));

import ProdottiDaInserire from '@/app/admin/prodotti-da-inserire/page';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let c: HTMLDivElement;
const pausa = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
afterEach(async () => { await act(async () => root.unmount()); c.remove(); vi.unstubAllGlobals(); });

const css = readFileSync(join(process.cwd(), 'app', 'globals.css'), 'utf8');
const token = (n: string) => {
  const m = css.match(new RegExp(`--${n}:\\s*(#[0-9A-Fa-f]{6})`));
  if (!m) throw new Error(`token --${n} mancante`);
  return m[1];
};
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrasto = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

describe('R01-004 — le scelte non selezionate si vedono come bottoni', () => {
  it('ogni scelta non selezionata ha un bordo con token ≥ 3:1 sul pannello', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, data: [{ sellerId: 's1', negozio: 'Forno', indirizzo: null, approvato: false, accettatoIl: null, visitaIl: null, disponibilita: null, prodottiInseriti: 0 }] }),
    })));
    c = document.createElement('div');
    document.body.appendChild(c);
    root = createRoot(c);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => root.render(createElement(QueryClientProvider, { client: qc }, createElement(ProdottiDaInserire))));
    for (let i = 0; i < 6; i++) await pausa();
    await act(async () => { [...c.querySelectorAll('button')].find((b) => /quantità e orari/.test(b.textContent ?? ''))!.click(); });

    const chips = [...c.querySelectorAll('[data-testid="modifica-risposte"] label > span')];
    expect(chips.length).toBeGreaterThan(5);
    for (const chip of chips) {
      const cl = [...chip.classList];
      const bordo = cl.find((k) => /^border-(?!2$)[a-z]+-\d+$/.test(k));
      expect(bordo, `scelta «${chip.textContent}» senza colore di bordo`).toBeTruthy();
      const [, famiglia, tono] = bordo!.match(/^border-([a-z]+)-(\d+)$/)!;
      expect(contrasto(token(`${famiglia}-${tono}`), token('cream-100'))).toBeGreaterThanOrEqual(3);
    }
  });
});
