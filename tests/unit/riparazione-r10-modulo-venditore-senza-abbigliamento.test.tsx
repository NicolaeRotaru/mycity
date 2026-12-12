/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// R10 — Al lancio non ci sono i negozi di abbigliamento: il modulo «Diventa venditore» non li invita.
vi.mock('@/components/StoreLocationPickerLazy', () => ({ default: () => null }));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});

import SellerApplicationForm from '@/components/SellerApplicationForm';

const accesi: Root[] = [];
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
});

describe('R10 — il modulo «Diventa venditore» non offre l\'abbigliamento', () => {
  it('gli esempi di «Negozio o bottega» e il riquadro in testa non invitano l\'abbigliamento', async () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const radice = document.createElement('div');
    document.body.appendChild(radice);
    const root = createRoot(radice);
    accesi.push(root);
    await act(async () => {
      root.render(createElement(SellerApplicationForm, { onSubmit: () => {} } as never));
    });
    const esempi = [...radice.querySelectorAll('[title]')].map((e) => e.getAttribute('title') ?? '');
    expect(esempi.some((t) => /alimentari/i.test(t)), 'gli esempi del negozio devono esserci ancora').toBe(true);
    expect(esempi.filter((t) => /abbigliamento/i.test(t))).toEqual([]);
    const testo = radice.textContent ?? '';
    expect(testo).toMatch(/tranne l'abbigliamento, per ora/);
    expect(testo.replace(/tranne l'abbigliamento, per ora/, '')).not.toMatch(/abbigliamento/i);
  });
});
