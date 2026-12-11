/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

/**
 * Caricamento da file: se l'elenco delle categorie non si legge, non ogni riga «categoria inesistente»
 * ma un errore chiaro e il file fermo; se la lettura dell'utente cade, la pagina esce dal caricamento.
 * Banco preso da riparazione-r01-quantita-scritta-male-nel-file.test.tsx.
 */
const stato = vi.hoisted(() => ({
  categorie: { data: null, error: { message: 'rete' } } as { data: unknown; error: unknown },
  utente: 'ok' as 'ok' | 'cade',
  // Vero = la promessa della lettura delle categorie viene rifiutata (non torna un `error`: cade proprio).
  categorieRifiutate: false,
}));
const errori = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: {
      getUser: () => (stato.utente === 'cade' ? Promise.reject(new Error('rete')) : Promise.resolve({ data: { user: { id: 'u-1' } } })),
      getSession: async () => ({ data: { session: { access_token: 'gettone' } } }),
    },
    from: () => ({ select: () => (stato.categorieRifiutate ? Promise.reject(new Error('rete')) : Promise.resolve(stato.categorie)) }),
  },
}));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
const router = vi.hoisted(() => ({ push: () => undefined }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: errori } }));
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: unknown; href: string }) => createElement('a', { href }, children as never),
}));
vi.mock('@/lib/funzioni-al-lancio', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  CARICAMENTO_DA_FILE_ACCESO: true,
}));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

import Pagina from '@/app/seller/products/import/page';

const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const CSV = ['name;description;price;stock;category_slug', 'Vaso A;Vaso in ceramica fatto a mano;10,00;1;casa'].join('\n');

async function apri() {
  const box = document.createElement('div');
  document.body.appendChild(box);
  const root = createRoot(box);
  await act(async () => { root.render(createElement(Pagina)); });
  await flush();
  return box;
}

beforeEach(() => { errori.mockClear(); stato.utente = 'ok'; stato.categorieRifiutate = false; stato.categorie = { data: null, error: { message: 'rete' } }; });

describe('caricamento da file: letture iniziali cadute', () => {
  it('categorie non lette: errore chiaro, file fermo, nessuna riga «non esiste»', async () => {
    const box = await apri();
    expect(box.querySelector('[role="alert"]')?.textContent).toContain('Non riesco a leggere le categorie');
    const input = box.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([CSV], 'prodotti.csv', { type: 'text/csv' })] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush();
    expect(errori).toHaveBeenCalledWith(expect.stringContaining('Non riesco a leggere le categorie'));
    expect(box.querySelectorAll('tbody tr')).toHaveLength(0);
    expect(box.textContent).not.toContain('non esiste');
  });

  it('categorie lette: il file si controlla come prima', async () => {
    stato.categorie = { data: [{ id: 'c-casa', slug: 'casa', parent_id: null }], error: null };
    const box = await apri();
    expect(box.querySelector('[role="alert"]')).toBeNull();
    const input = box.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([CSV], 'prodotti.csv', { type: 'text/csv' })] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush();
    expect(box.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(errori).not.toHaveBeenCalled();
  });

  it('lettura dell\'utente caduta: la pagina esce dal caricamento e offre di accedere', async () => {
    stato.utente = 'cade';
    const box = await apri();
    expect(box.querySelector('[role="alert"]')?.textContent).toContain('accesso');
    expect(box.querySelector('a[href^="/sign-in"]')).toBeTruthy();
  });

  it('lettura delle categorie rifiutata (la promessa cade): compare l\'avviso e il file resta fermo', async () => {
    stato.categorieRifiutate = true;
    const box = await apri();
    expect(box.querySelector('[role="alert"]')?.textContent).toContain('Non riesco a leggere le categorie');
    const input = box.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([CSV], 'prodotti.csv', { type: 'text/csv' })] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush();
    expect(errori).toHaveBeenCalledWith(expect.stringContaining('Non riesco a leggere le categorie'));
    expect(box.querySelectorAll('tbody tr')).toHaveLength(0);
  });
});
