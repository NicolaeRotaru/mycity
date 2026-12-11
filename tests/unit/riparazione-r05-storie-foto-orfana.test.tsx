/**
 * @vitest-environment jsdom
 */
/**
 * Se il salvataggio della storia fallisce, la foto già caricata non resta nel magazzino «stories»
 * senza storia: si toglie, e a ogni riprova non se ne accumula un'altra.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { screen, within, fireEvent } from '@testing-library/dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const stato = vi.hoisted(() => ({
  insert: vi.fn(),
  carica: vi.fn(),
  togli: vi.fn(),
  secchio: vi.fn(),
  toastOk: vi.fn(),
  toastErr: vi.fn(),
}));

vi.mock('@/lib/supabase/client', () => {
  const lettura = () => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'gt', 'order']) q[m] = () => q;
    q.limit = async () => ({ data: [], error: null });
    return q;
  };
  return {
    supabase: {
      rpc: () => Promise.resolve({}),
      auth: { getUser: async () => ({ data: { user: { id: 'negozio-1' } } }) },
      from: () => ({ ...lettura(), insert: stato.insert }),
      storage: { from: (s: string) => { stato.secchio(s); return { remove: stato.togli }; } },
    },
  };
});
vi.mock('@/lib/storage/carica-immagine', () => ({ caricaImmagine: stato.carica }));
vi.mock('sonner', () => ({ toast: { success: stato.toastOk, error: stato.toastErr } }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('next/image', async () => {
  const { createElement: ce } = await import('react');
  return { default: (p: Record<string, unknown>) => ce('img', { alt: String(p.alt ?? '') }) };
});
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return {
    default: ({ href, children, className }: Record<string, unknown>) =>
      ce('a', { href: String(href), className: className as string }, children as never),
  };
});

import SellerStoriesPage from '@/app/seller/stories/page';

const accesi: Root[] = [];

async function accendi(elemento: ReturnType<typeof createElement>) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  const root = createRoot(radice);
  accesi.push(root);
  await act(async () => { root.render(elemento); });
  return radice;
}

beforeEach(() => {
  stato.insert.mockResolvedValue({ error: null });
  stato.carica.mockResolvedValue({ publicUrl: 'https://x/storia.jpg', percorso: 'negozio-1/storia.jpg' });
  stato.togli.mockResolvedValue({ data: [], error: null });
});

afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

async function pubblica() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await accendi(createElement(QueryClientProvider, { client: qc }, createElement(SellerStoriesPage)));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => { screen.getByRole('button', { name: /Nuova storia/ }).click(); });
  const dialogo = screen.getByRole('dialog');
  const foto = dialogo.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File([new Uint8Array([1, 2, 3])], 'fragole.jpg', { type: 'image/jpeg' });
  await act(async () => { fireEvent.change(foto, { target: { files: [file] } }); });
  await act(async () => { within(dialogo).getByRole('button', { name: /Pubblica/ }).click(); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}

describe('storie: la foto non resta orfana se la storia non si salva', () => {
  it('con il salvataggio caduto la foto appena caricata si toglie dal magazzino «stories»', async () => {
    stato.insert.mockResolvedValue({ error: { message: 'connessione persa' } });
    await pubblica();
    expect(stato.insert).toHaveBeenCalledTimes(1);
    expect(stato.secchio).toHaveBeenCalledWith('stories');
    expect(stato.togli).toHaveBeenCalledWith(['negozio-1/storia.jpg']);
    expect(stato.toastErr).toHaveBeenCalledTimes(1);
    expect(stato.toastOk).not.toHaveBeenCalled();
  });

  it('se togliere la foto cade a sua volta, il negoziante vede comunque l\'errore del salvataggio', async () => {
    stato.insert.mockResolvedValue({ error: { message: 'connessione persa' } });
    stato.togli.mockRejectedValue(new Error('rete'));
    await pubblica();
    expect(stato.toastErr).toHaveBeenCalledTimes(1);
    expect(stato.toastOk).not.toHaveBeenCalled();
  });

  it('con il salvataggio riuscito la foto resta dov\'è', async () => {
    await pubblica();
    expect(stato.insert).toHaveBeenCalledTimes(1);
    expect(stato.togli).not.toHaveBeenCalled();
    expect(stato.toastOk).toHaveBeenCalledTimes(1);
  });
});
