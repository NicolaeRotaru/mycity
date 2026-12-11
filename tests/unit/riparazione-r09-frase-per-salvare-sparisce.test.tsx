/**
 * @vitest-environment jsdom
 */
/**
 * R09-013 — La frase rossa «Per salvare aggiungi gli allergeni» restava a video anche dopo aver
 * scritto gli allergeni, o dopo aver scelto «Esaurito» (che si salva). Ora sparisce appena un
 * attributo, la categoria o lo stato cambiano; riparte solo se il salvataggio viene rifiutato ancora.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn() }) }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/' }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }), getUser: async () => ({ data: { user: { id: 's1' } } }) } },
}));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = function scrollIntoView() {} as never;

const FRASE = 'Per salvare aggiungi gli allergeni';
const CATEGORIE = [
  { id: 'alim', name: 'Alimentari', slug: 'alimentari', parent_id: null },
  { id: 'pane', name: 'Pane e forno', slug: 'pane-e-forno', parent_id: 'alim' },
];
const FOCACCIA = {
  name: 'Focaccia genovese', description: 'Focaccia genovese alta e morbida, del forno',
  price: 3.5, unit: 'pezzo' as const, stock: 5, category_id: 'pane', images: ['https://x/1.jpg'],
  attributes: { peso: '300 g' }, tags: [], status: 'available', variants: [],
};

const montati: { unmount: () => void }[] = [];
afterEach(() => { while (montati.length > 0) montati.pop()!.unmount(); });
const attesa = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

async function monta() {
  const onSubmit = vi.fn();
  const { default: ProductForm } = await import('@/components/seller/ProductForm');
  const div = document.createElement('div');
  document.body.appendChild(div);
  const root = createRoot(div);
  montati.push(root);
  await act(async () => {
    root.render(createElement(ProductForm, {
      mode: 'edit', categories: CATEGORIE as never, aiAccesa: false, sellerOffersExpress: false,
      consegnaDelNegozioNonLetta: false, initialValues: FOCACCIA as never, onSubmit: onSubmit as never,
    } as never));
  });
  const salva = [...div.querySelectorAll('button')].find((b) => /Salva modifiche/.test(b.textContent ?? ''))!;
  expect(salva, 'controprova: il tasto «Salva modifiche» deve essere a video').toBeTruthy();
  return { div, onSubmit, salva };
}
async function premi(b: HTMLElement) {
  await act(async () => { b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
  await attesa();
}
async function scrivi(el: HTMLInputElement, valore: string) {
  expect(el, 'controprova: il campo deve essere a video').toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, valore);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function scegliStato(div: HTMLElement, valore: string) {
  const sel = [...div.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'sold')) as HTMLSelectElement;
  expect(sel, 'controprova: il campo Stato deve essere a video').toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, valore);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('R09-013 · la frase «Per salvare aggiungi gli allergeni» non resta quando non vale più', () => {
  it('dopo aver scritto gli allergeni la frase sparisce', async () => {
    const { div, salva } = await monta();
    await scrivi(div.querySelector('#attr-peso') as HTMLInputElement, '500 g');
    await premi(salva);
    expect(div.textContent, 'controprova: il rifiuto mostra la frase').toContain(FRASE);
    await scrivi(div.querySelector('#attr-allergeni') as HTMLInputElement, 'glutine');
    expect(div.textContent).not.toContain(FRASE);
  });

  it('dopo aver scelto «Esaurito» la frase sparisce e il modulo si salva', async () => {
    const { div, onSubmit, salva } = await monta();
    await scrivi(div.querySelector('#attr-peso') as HTMLInputElement, '500 g');
    await premi(salva);
    expect(div.textContent, 'controprova: il rifiuto mostra la frase').toContain(FRASE);
    await scegliStato(div, 'sold');
    expect(div.textContent).not.toContain(FRASE);
    await premi(salva);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
