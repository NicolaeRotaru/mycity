/**
 * @vitest-environment jsdom
 */
/**
 * Se il salvataggio della storia fallisce, la foto già caricata non resta fra le foto vive del
 * magazzino «stories» senza storia, e a ogni riprova non se ne accumula un'altra. Non si cancella
 * (le foto dei negozi si archiviano, non si buttano): si sposta nella cartella d'archivio del
 * negozio, sia quando il salvataggio risponde con l'errore sia quando lancia.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { screen, within, fireEvent } from '@testing-library/dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { friendlyError } from '@/lib/errors';
import { percorsoAmmesso } from '@/lib/storage/percorso-caricamento';

const stato = vi.hoisted(() => ({
  insert: vi.fn(),
  carica: vi.fn(),
  togli: vi.fn(),
  sposta: vi.fn(),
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
      storage: { from: (s: string) => { stato.secchio(s); return { remove: stato.togli, move: stato.sposta }; } },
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
  stato.sposta.mockResolvedValue({ data: { message: 'Successfully moved' }, error: null });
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

const FOTO = 'negozio-1/storia.jpg';
const ARCHIVIO = 'negozio-1/archivio/storie-non-salvate/storia.jpg';
/** Il salvataggio caduto con la risposta del database (`{ error }`). */
const RIFIUTATO = { code: '42501', message: 'new row violates row-level security policy' };
/** Il salvataggio che lancia invece di rispondere. */
const LANCIATO = Object.assign(new Error('violates check constraint'), { code: '23514' });

describe('storie: la foto non resta orfana se la storia non si salva, e non si cancella', () => {
  it('il percorso d archivio sta nella cartella del negozio: le regole del magazzino lo concedono già', () => {
    expect(percorsoAmmesso(ARCHIVIO, { userId: 'negozio-1', cartellaStaffAmmessa: false }).ammesso).toBe(true);
  });

  const casi = [
    ['risponde con l errore', () => stato.insert.mockResolvedValue({ error: RIFIUTATO }), RIFIUTATO],
    ['rifiuta la promessa', () => stato.insert.mockRejectedValue(LANCIATO), LANCIATO],
    ['lancia subito', () => stato.insert.mockImplementation(() => { throw LANCIATO; }), LANCIATO],
  ] as const;

  for (const [come, prepara, errore] of casi) {
    it(`il salvataggio ${come}: la foto si sposta in archivio, non si toglie, e si legge l errore del salvataggio`, async () => {
      prepara();
      await pubblica();
      expect(stato.insert).toHaveBeenCalledTimes(1);
      expect(stato.secchio).toHaveBeenCalledWith('stories');
      expect(stato.sposta, 'la foto della storia non salvata resta fra quelle vive').toHaveBeenCalledWith(FOTO, ARCHIVIO);
      expect(stato.togli, 'la foto di un negozio cancellata invece che archiviata').not.toHaveBeenCalled();
      expect(stato.toastErr).toHaveBeenCalledTimes(1);
      expect(stato.toastErr).toHaveBeenCalledWith(friendlyError(errore));
      expect(stato.toastOk).not.toHaveBeenCalled();
    });
  }

  it('se lo spostamento risponde con l errore, si scrive nella console e il negoziante legge l errore del salvataggio', async () => {
    const avviso = vi.spyOn(console, 'warn').mockImplementation(() => {});
    stato.insert.mockResolvedValue({ error: RIFIUTATO });
    stato.sposta.mockResolvedValue({ data: null, error: { message: 'Object not found' } });
    await pubblica();
    expect(stato.sposta).toHaveBeenCalledWith(FOTO, ARCHIVIO);
    expect(avviso).toHaveBeenCalledWith(expect.stringContaining('archivio'), 'Object not found');
    expect(stato.togli).not.toHaveBeenCalled();
    expect(stato.toastErr).toHaveBeenCalledWith(friendlyError(RIFIUTATO));
    avviso.mockRestore();
  });

  it('se lo spostamento lancia a sua volta, il negoziante vede comunque l errore del salvataggio', async () => {
    stato.insert.mockRejectedValue(LANCIATO);
    stato.sposta.mockRejectedValue(new Error('rete'));
    await pubblica();
    expect(stato.togli).not.toHaveBeenCalled();
    expect(stato.toastErr).toHaveBeenCalledTimes(1);
    expect(stato.toastErr).toHaveBeenCalledWith(friendlyError(LANCIATO));
    expect(stato.toastOk).not.toHaveBeenCalled();
  });

  it('con il salvataggio riuscito la foto resta dov\'è', async () => {
    await pubblica();
    expect(stato.insert).toHaveBeenCalledTimes(1);
    expect(stato.sposta).not.toHaveBeenCalled();
    expect(stato.togli).not.toHaveBeenCalled();
    expect(stato.toastOk).toHaveBeenCalledTimes(1);
  });
});
