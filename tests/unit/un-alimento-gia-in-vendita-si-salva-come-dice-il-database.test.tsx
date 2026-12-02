/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { cosaMancaDopoLaModifica, type ProdottoAttuale } from '@/lib/products/prontoPerLaVendita';

/**
 * 2/12/2026 — Un alimento gia' in vendita senza allergeni: cosa si salva e cosa no.
 *
 * In produzione c'e' solo il guardiano della migrazione 195 (con la 363): su un
 * prodotto gia' in vendita controlla Allergeni e Ingredienti ogni volta che
 * cambiano `attributes` o `category_id`, anche dentro la stessa radice. Un
 * cambio di prezzo, a scheda identica, passa sempre.
 *
 * Il sito seguiva ancora la regola della 126: la stessa radice voleva dire
 * «nessun controllo», e il database poi rifiutava. Il modulo, al contrario,
 * pretendeva la scheda intera anche per un prezzo, e mandava sempre gli
 * attributi: una casella spuntata e tolta bastava per il rifiuto.
 *
 * Scelta di Nicola (2/12/2026 17:15): il blocco resta, perche' la legge chiede
 * gli allergeni; il modulo dice chiaro cosa aggiungere per salvare.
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

const FRASE_ALLERGENI = 'Per salvare aggiungi gli allergeni. Se non ne contiene, scrivi «Nessuno dei 14 allergeni».';
const FRASE_INGREDIENTI = 'Per salvare aggiungi gli ingredienti.';

const CATEGORIE = [
  { id: 'alim', name: 'Alimentari', slug: 'alimentari', parent_id: null },
  { id: 'pane', name: 'Pane e forno', slug: 'pane-e-forno', parent_id: 'alim' },
  { id: 'dolci', name: 'Dolci', slug: 'dolci', parent_id: 'alim' },
  { id: 'casa', name: 'Casa', slug: 'casa', parent_id: null },
  { id: 'cucina', name: 'Cucina', slug: 'cucina', parent_id: 'casa' },
  { id: 'gastro', name: 'Gastronomia', slug: 'gastronomia', parent_id: null, richiede_dichiarazioni_alimentari: true },
  { id: 'sughi', name: 'Sughi', slug: 'sughi', parent_id: 'gastro' },
  { id: 'pasta', name: 'Pasta fresca', slug: 'pasta-fresca', parent_id: 'gastro' },
];

const focacciaNelDatabase = (attributes: Record<string, unknown>): ProdottoAttuale => ({
  status: 'available',
  name: 'Focaccia genovese',
  description: 'Focaccia genovese alta e morbida, del forno',
  price: 3.5,
  category_id: 'pane',
  images: ['https://x/1.jpg'],
  attributes,
});

describe('la regola del database (195), letta dal sito prima di scrivere', () => {
  const vecchia = focacciaNelDatabase({ peso: '300 g' });

  it('focaccia in vendita senza allergeni, cambio solo del prezzo: si salva', () => {
    expect(cosaMancaDopoLaModifica({ prima: vecchia, update: { price: 4.2 }, categories: CATEGORIE })).toEqual([]);
    // Gli stessi attributi riscritti (anche in altro ordine) per il database non cambiano niente.
    expect(cosaMancaDopoLaModifica({ prima: vecchia, update: { price: 4.2, attributes: { peso: '300 g' } }, categories: CATEGORIE })).toEqual([]);
  });

  it('spostata da «Pane» a «Dolci» (stessa radice): il database la rifiuta, il sito la ferma prima', () => {
    const mancanti = cosaMancaDopoLaModifica({ prima: vecchia, update: { category_id: 'dolci' }, categories: CATEGORIE });
    expect(mancanti).toContain('Allergeni');
    expect(mancanti).toContain('Ingredienti');
  });

  it('un attributo cambiato (il peso): il database la rifiuta, il sito la ferma prima', () => {
    const mancanti = cosaMancaDopoLaModifica({ prima: vecchia, update: { attributes: { peso: '500 g' } }, categories: CATEGORIE });
    expect(mancanti).toContain('Allergeni');
  });

  it('anche una chiave vuota aggiunta e\' un cambio per il database', () => {
    const mancanti = cosaMancaDopoLaModifica({ prima: vecchia, update: { attributes: { peso: '300 g', bio: false } }, categories: CATEGORIE });
    expect(mancanti).toContain('Allergeni');
  });

  it('con «Nessuno dei 14 allergeni» ma senza ingredienti manca solo Ingredienti', () => {
    const mancanti = cosaMancaDopoLaModifica({
      prima: focacciaNelDatabase({ allergeni: 'Nessuno dei 14 allergeni' }),
      update: { category_id: 'dolci' },
      categories: CATEGORIE,
    });
    expect(mancanti).toEqual(['Ingredienti']);
  });

  it('con «Nessuno dei 14 allergeni» e gli ingredienti si salva', () => {
    const completa = focacciaNelDatabase({ allergeni: 'Nessuno dei 14 allergeni', ingredienti: 'Farina, acqua, olio, sale' });
    expect(cosaMancaDopoLaModifica({ prima: completa, update: { category_id: 'dolci', attributes: { ...completa.attributes, peso: '500 g' } }, categories: CATEGORIE })).toEqual([]);
  });

  it('vale per ogni radice che chiede le dichiarazioni (migrazione 363), non solo «alimentari»', () => {
    const sugo = { ...focacciaNelDatabase({}), category_id: 'sughi' };
    expect(cosaMancaDopoLaModifica({ prima: sugo, update: { category_id: 'pasta' }, categories: CATEGORIE })).toContain('Allergeni');
  });

  it('fuori dagli alimenti un attributo o una sottocategoria cambiati non chiedono allergeni', () => {
    const tagliere = { ...focacciaNelDatabase({}), category_id: 'casa' };
    expect(cosaMancaDopoLaModifica({ prima: tagliere, update: { category_id: 'cucina', attributes: { materiale: 'Ulivo' } }, categories: CATEGORIE })).toEqual([]);
  });
});

/* ------------------------------------------------------------------------- */
/*  Il modulo del negoziante                                                  */
/* ------------------------------------------------------------------------- */

const FOCACCIA_NEL_MODULO = (attributes: Record<string, unknown>) => ({
  name: 'Focaccia genovese', description: 'Focaccia genovese alta e morbida, del forno',
  price: 3.5, unit: 'pezzo' as const, stock: 5, category_id: 'pane', images: ['https://x/1.jpg'],
  attributes, tags: [], status: 'available', variants: [],
});

const montati: { unmount: () => void }[] = [];
afterEach(() => { while (montati.length > 0) montati.pop()!.unmount(); });

async function monta(attributes: Record<string, unknown>) {
  const onSubmit = vi.fn();
  const { default: ProductForm } = await import('@/components/seller/ProductForm');
  const div = document.createElement('div');
  document.body.appendChild(div);
  const root = createRoot(div);
  montati.push(root);
  await act(async () => {
    root.render(createElement(ProductForm, {
      mode: 'edit', categories: CATEGORIE as never, aiAccesa: false, sellerOffersExpress: false,
      consegnaDelNegozioNonLetta: false, initialValues: FOCACCIA_NEL_MODULO(attributes) as never, onSubmit: onSubmit as never,
    } as never));
  });
  const salva = [...div.querySelectorAll('button')].find((b) => /Salva modifiche/.test(b.textContent ?? ''));
  expect(salva, 'controprova: il tasto «Salva modifiche» deve essere a video').toBeTruthy();
  return { div, onSubmit, salva: salva! };
}

const attesa = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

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

async function scegli(sel: HTMLSelectElement, valore: string) {
  expect(sel, 'controprova: la sottocategoria deve essere a video').toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, valore);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('il modulo: dice cosa aggiungere e non manda quello che il database rifiuterebbe', () => {
  it('focaccia in vendita senza allergeni, cambio solo del prezzo: si salva, e gli attributi non partono cambiati', async () => {
    const { div, onSubmit, salva } = await monta({ peso: '300 g' });
    await scrivi(div.querySelector('input[name="price"]') as HTMLInputElement, '4.2');
    // Una casella spuntata e tolta: lascia `bio: false`, che per il database e' un cambio.
    const bio = div.querySelector('#attr-bio') as HTMLInputElement;
    expect(bio, 'controprova: la casella «Biologico» deve essere a video').toBeTruthy();
    await act(async () => { bio.click(); });
    await act(async () => { bio.click(); });
    await premi(salva);
    expect(onSubmit, 'il cambio di prezzo di un alimento vecchio non e\' partito').toHaveBeenCalledTimes(1);
    const payload = onSubmit.mock.calls[0][0] as Record<string, unknown>;
    expect(Number(payload.price)).toBe(4.2);
    if ('attributes' in payload) expect(payload.attributes).toStrictEqual({ peso: '300 g' });
    expect(div.textContent).not.toContain('Per salvare');
  });

  it('stessa focaccia spostata da «Pane» a «Dolci»: il modulo dice di aggiungere gli allergeni e non manda niente', async () => {
    const { div, onSubmit, salva } = await monta({ peso: '300 g' });
    await scegli(div.querySelector('#sottocategoria-prodotto') as HTMLSelectElement, 'dolci');
    await premi(salva);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(div.textContent).toContain(FRASE_ALLERGENI);
  });

  it('stessa focaccia col peso cambiato: il modulo dice di aggiungere gli allergeni e non manda niente', async () => {
    const { div, onSubmit, salva } = await monta({ peso: '300 g' });
    await scrivi(div.querySelector('#attr-peso') as HTMLInputElement, '500 g');
    await premi(salva);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(div.textContent).toContain(FRASE_ALLERGENI);
  });

  it('con «Nessuno dei 14 allergeni» ma senza ingredienti: dice di aggiungere gli ingredienti', async () => {
    const { div, onSubmit, salva } = await monta({ allergeni: 'Nessuno dei 14 allergeni' });
    await scegli(div.querySelector('#sottocategoria-prodotto') as HTMLSelectElement, 'dolci');
    await premi(salva);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(div.textContent).toContain(FRASE_INGREDIENTI);
  });

  it('con «Nessuno dei 14 allergeni» e gli ingredienti: lo spostamento si salva', async () => {
    const { div, onSubmit, salva } = await monta({ allergeni: 'Nessuno dei 14 allergeni', ingredienti: 'Farina, acqua, olio, sale' });
    await scegli(div.querySelector('#sottocategoria-prodotto') as HTMLSelectElement, 'dolci');
    await premi(salva);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect((onSubmit.mock.calls[0][0] as Record<string, unknown>).category_id).toBe('dolci');
  });
});
