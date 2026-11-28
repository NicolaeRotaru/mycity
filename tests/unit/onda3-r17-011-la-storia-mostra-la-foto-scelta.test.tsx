/**
 * @vitest-environment jsdom
 */
/**
 * onda3 R17-011 — CREANDO UNA STORIA IL NEGOZIANTE VEDE LA FOTO SCELTA, NON SOLO IL NOME DEL FILE.
 *
 * Dopo la scelta il modulo mostrava «IMG_4821.jpg (2 KB)» e basta: nessuna miniatura, anche se chiede
 * una foto verticale 3:4. Si pubblicava per 24 ore una storia senza aver visto quale foto si era presa.
 * Adesso c'è la miniatura 3:4 da `URL.createObjectURL`, revocata quando cambia la foto, quando la
 * finestra si chiude e quando si lascia la pagina (come in BulkPhotoCreate).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { screen, within, fireEvent } from '@testing-library/dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/supabase/client', () => {
  const lettura = () => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'order']) q[m] = () => q;
    q.limit = async () => ({ data: [], error: null });
    return q;
  };
  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: 'negozio-1' } } }) },
      from: () => ({ ...lettura(), insert: vi.fn(async () => ({ error: null })) }),
    },
  };
});
vi.mock('@/lib/storage/carica-immagine', () => ({ caricaImmagine: vi.fn(async () => ({ publicUrl: 'https://x/storia.jpg' })) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('next/image', async () => {
  const { createElement: ce } = await import('react');
  return { default: (p: Record<string, unknown>) => ce('img', { alt: String(p.alt ?? '') }) };
});

import SellerStoriesPage from '@/app/seller/stories/page';

const accesi: Root[] = [];
const creati: string[] = [];
const revocati: string[] = [];
const aspetta = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

beforeEach(() => {
  creati.length = 0;
  revocati.length = 0;
  let n = 0;
  URL.createObjectURL = vi.fn((f: Blob) => {
    const indirizzo = `blob:http://localhost/${(f as File).name}-${++n}`;
    creati.push(indirizzo);
    return indirizzo;
  }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn((u: string) => { revocati.push(u); }) as typeof URL.revokeObjectURL;
});

afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

async function apri() {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  const root = createRoot(radice);
  accesi.push(root);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(SellerStoriesPage))); });
  await aspetta(20);
  await act(async () => { screen.getByRole('button', { name: /Nuova storia/ }).click(); });
  return root;
}

async function scegli(nome: string) {
  const dialogo = screen.getByRole('dialog');
  const campo = dialogo.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File([new Uint8Array([1, 2, 3])], nome, { type: 'image/jpeg' });
  await act(async () => { fireEvent.change(campo, { target: { files: [file] } }); });
  return dialogo;
}

const miniatura = () => screen.queryByRole('img', { name: /Anteprima della foto scelta/ }) as HTMLImageElement | null;

describe('onda3 R17-011 · la nuova storia mostra la foto scelta', () => {
  it('scelta la foto, compare la miniatura verticale con la foto vera, accanto al nome', async () => {
    await apri();
    const dialogo = await scegli('IMG_4821.jpg');

    const img = miniatura();
    expect(img, 'si vede solo il nome del file: la foto scelta non si vede').not.toBeNull();
    expect(img!.getAttribute('src')).toBe(creati[0]);
    expect(img!.parentElement?.className).toContain('aspect-[3/4]');
    expect(within(dialogo).getByText(/IMG_4821\.jpg/)).toBeTruthy();
  });

  it('cambiando foto la miniatura cambia, e l’indirizzo di prima si revoca', async () => {
    await apri();
    await scegli('prima.jpg');
    await scegli('seconda.jpg');

    expect(miniatura()!.getAttribute('src')).toBe(creati[1]);
    expect(revocati).toContain(creati[0]);
    expect(revocati).not.toContain(creati[1]);
  });

  it('chiudendo la finestra l’anteprima si revoca, e riaperta è vuota', async () => {
    await apri();
    const dialogo = await scegli('fragole.jpg');

    await act(async () => { within(dialogo).getByRole('button', { name: /Annulla/ }).click(); });
    expect(revocati).toContain(creati[0]);

    await act(async () => { screen.getByRole('button', { name: /Nuova storia/ }).click(); });
    expect(miniatura()).toBeNull();
    expect((within(screen.getByRole('dialog')).getByRole('button', { name: /Pubblica/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('lasciando la pagina con una foto scelta, l’indirizzo si revoca', async () => {
    const root = await apri();
    await scegli('banco.jpg');

    act(() => root.unmount());
    accesi.splice(accesi.indexOf(root), 1);

    expect(revocati).toContain(creati[0]);
  });
});
