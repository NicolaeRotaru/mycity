/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

/**
 * R12 — Un prodotto «Esaurito» sulla sola radice «Alimentari» rimesso «In vendita» dal modulo: il campo
 * diceva «Sottocategoria (opzionale)», poi il server rifiutava («Scegli la sottocategoria»). Il modulo deve
 * dire prima quello che il server pretende: la sottocategoria serve a ogni prodotto che TORNA in vendita
 * (da bozza o da esaurito) e a uno in vendita che si sposta sulla radice. Il server e la regola del recesso
 * non cambiano.
 */
const avvisi = vi.hoisted(() => ({ errori: [] as string[] }));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn((m: string) => { avvisi.errori.push(m); }), warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/' }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }), getUser: async () => ({ data: { user: { id: 's1' } } }) } },
}));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const CATEGORIE = [
  { id: 'c-alim', name: 'Alimentari', slug: 'alimentari', parent_id: null },
  { id: 'c-pane', name: 'Panificio', slug: 'panificio', parent_id: 'c-alim' },
  { id: 'c-disp', name: 'Dispensa & Conserve', slug: 'alimentari-dispensa', parent_id: 'c-alim' },
];
const prodotto = (category_id: string, status: string) => ({
  name: 'Pane casereccio di grano duro', description: 'Pane casereccio cotto a legna ogni mattina, crosta croccante e mollica soffice',
  price: 3, unit: 'pezzo' as const, stock: 10, category_id, images: ['https://x/1.jpg'],
  attributes: { allergeni: 'Glutine', ingredienti: 'Farina, acqua, sale, lievito madre' }, tags: [], status, variants: [],
});

async function monta(category_id: string, status: string, onSubmit: (...a: unknown[]) => unknown) {
  const { default: ProductForm } = await import('@/components/seller/ProductForm');
  const div = document.createElement('div');
  document.body.appendChild(div);
  const root = createRoot(div);
  await act(async () => {
    root.render(createElement(ProductForm, {
      mode: 'edit', categories: CATEGORIE, aiAccesa: false, sellerOffersExpress: false,
      consegnaDelNegozioNonLetta: false, initialValues: prodotto(category_id, status), onSubmit: onSubmit as never,
    }));
  });
  const invio = [...div.querySelectorAll('button')].find((b) => /Salva modifiche|Salva/.test(b.textContent ?? ''));
  expect(invio, 'controprova: il pulsante di invio deve essere a video').toBeTruthy();
  return { div, root, invio: invio! };
}
const clic = (b: HTMLElement) => b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
const attesa = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
async function scegliStato(div: HTMLElement, valore: string) {
  const sel = [...div.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'draft')) as HTMLSelectElement | undefined;
  expect(sel, 'controprova: il selettore dello stato deve essere a video').toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel!, valore);
    sel!.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const etichettaSottocategoria = (div: HTMLElement) => { const s = div.querySelector('#sottocategoria-prodotto'); if (!s) throw new Error('manca il campo sottocategoria: ' + div.innerHTML.slice(0, 300)); return s.closest('div')?.parentElement?.textContent ?? ''; };

beforeEach(() => {
  avvisi.errori = [];
  Element.prototype.scrollIntoView = vi.fn();
});

describe('R12 — il modulo dice prima quello che il server pretende', () => {
  it('IL CASO DELLA VOCE — esaurito sulla sola radice rimesso «In vendita»: la sottocategoria non è più «opzionale» e il salvataggio si ferma', async () => {
    const onSubmit = vi.fn();
    const { div, root, invio } = await monta('c-alim', 'sold', onSubmit);
    await scegliStato(div, 'available');
    expect(etichettaSottocategoria(div)).not.toMatch(/opzionale/i);
    await act(async () => { clic(invio); });
    await attesa();
    expect(onSubmit, 'il modulo ha lasciato partire un salvataggio che il server rifiuta').not.toHaveBeenCalled();
    expect(avvisi.errori.join(' ')).toMatch(/Scegli la sottocategoria/);
    root.unmount();
  });

  it('un in vendita che si sposta sulla sola radice: serve la sottocategoria (il server la chiede)', async () => {
    const onSubmit = vi.fn();
    const { div, root, invio } = await monta('c-pane', 'available', onSubmit);
    await attesa();
    const sel = div.querySelector('#sottocategoria-prodotto') as HTMLSelectElement | null;
    expect(sel).toBeTruthy();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel!, '');
      sel!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => { clic(invio); });
    await attesa();
    expect(onSubmit).not.toHaveBeenCalled();
    root.unmount();
  });

  it('controprova: l\'esaurito che resta esaurito, o già in vendita sulla radice che non si sposta, si salva', async () => {
    for (const [cat, stato] of [['c-alim', 'sold'], ['c-alim', 'available']] as const) {
      const onSubmit = vi.fn();
      const { root, invio } = await monta(cat, stato, onSubmit);
      await act(async () => { clic(invio); });
      await attesa();
      expect(onSubmit, `${cat}/${stato}`).toHaveBeenCalledTimes(1);
      root.unmount();
    }
  });

  it('controprova: l\'esaurito con la sottocategoria si rimette in vendita', async () => {
    const onSubmit = vi.fn();
    const { div, root, invio } = await monta('c-pane', 'sold', onSubmit);
    await scegliStato(div, 'available');
    await act(async () => { clic(invio); });
    await attesa();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    root.unmount();
  });
});
