/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

/**
 * 3/12/2026 — Una focaccia vecchia senza allergeni segnata «Esaurito».
 *
 * Il guardiano del database (migrazione 195) controlla Allergeni e Ingredienti
 * solo su cio' che resta o diventa comprabile (`status = 'available'`). Anche la
 * rotta del negozio lascia passare «Esaurito». Il modulo invece pretendeva gli
 * allergeni per qualunque stato diverso da bozza: il fornaio non poteva segnare
 * esaurita la focaccia e la lasciava comprabile.
 *
 * Il blocco resta dove la legge lo vuole: tornare in vendita senza allergeni non parte.
 */
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn() }) }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/' }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }), getUser: async () => ({ data: { user: { id: 's1' } } }) } },
}));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom non sa scorrere la pagina: il modulo ci prova quando qualcosa manca.
Element.prototype.scrollIntoView = function scrollIntoView() {} as never;

const FRASE_ALLERGENI = 'Per salvare aggiungi gli allergeni';

const CATEGORIE = [
  { id: 'alim', name: 'Alimentari', slug: 'alimentari', parent_id: null },
  { id: 'pane', name: 'Pane e forno', slug: 'pane-e-forno', parent_id: 'alim' },
];

const FOCACCIA_NEL_MODULO = (status: string) => ({
  name: 'Focaccia genovese', description: 'Focaccia genovese alta e morbida, del forno',
  price: 3.5, unit: 'pezzo' as const, stock: 5, category_id: 'pane', images: ['https://x/1.jpg'],
  attributes: { peso: '300 g' }, tags: [], status, variants: [],
});

const montati: { unmount: () => void }[] = [];
afterEach(() => { while (montati.length > 0) montati.pop()!.unmount(); });

async function monta(status: string) {
  const onSubmit = vi.fn();
  const { default: ProductForm } = await import('@/components/seller/ProductForm');
  const div = document.createElement('div');
  document.body.appendChild(div);
  const root = createRoot(div);
  montati.push(root);
  await act(async () => {
    root.render(createElement(ProductForm, {
      mode: 'edit', categories: CATEGORIE as never, aiAccesa: false, sellerOffersExpress: false,
      consegnaDelNegozioNonLetta: false, initialValues: FOCACCIA_NEL_MODULO(status) as never, onSubmit: onSubmit as never,
    } as never));
  });
  const salva = [...div.querySelectorAll('button')].find((b) => /Salva modifiche/.test(b.textContent ?? ''));
  expect(salva, 'controprova: il tasto «Salva modifiche» deve essere a video').toBeTruthy();
  const stato = [...div.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'sold')) as HTMLSelectElement;
  expect(stato, 'controprova: il campo Stato deve essere a video').toBeTruthy();
  return { div, onSubmit, salva: salva!, stato };
}

async function scegli(stato: HTMLSelectElement, valore: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(stato, valore);
    stato.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function premi(b: HTMLElement) {
  await act(async () => { b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}

describe('focaccia vecchia senza allergeni e lo stato «Esaurito»', () => {
  it('in vendita, segnata «Esaurito»: il modulo la manda (il database la accetta)', async () => {
    const { div, onSubmit, salva, stato } = await monta('available');
    await scegli(stato, 'sold');
    await premi(salva);
    expect(div.textContent).not.toContain(FRASE_ALLERGENI);
    expect(onSubmit, 'Esaurito su un alimento vecchio non parte').toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ status: 'sold' });
  });

  it('controprova: esaurita, rimessa in vendita senza allergeni, non parte e il modulo dice cosa aggiungere', async () => {
    const { div, onSubmit, salva, stato } = await monta('sold');
    await scegli(stato, 'available');
    await premi(salva);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(div.textContent).toContain(FRASE_ALLERGENI);
  });
});
