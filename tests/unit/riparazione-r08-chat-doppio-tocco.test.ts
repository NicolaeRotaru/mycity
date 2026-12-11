/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, type ComponentType } from 'react';
import { monta, testoVisibile } from './aiuti/monta-componente';
import { accendi, clicca } from './aiuti/schermo';

/**
 * R08-014 — NELLA CHAT DELL'ASSISTENTE PRODOTTI UN DOPPIO TOCCO VELOCE MANDAVA DUE VOLTE.
 *
 * Il blocco era lo stato React (`loading`, `applyingIndex`, `creatingIndex`): si aggiorna al
 * disegno dopo, e due tocchi nello stesso istante passavano tutti e due. Qui il componente e'
 * montato davvero e si preme due volte di fila (nello stesso istante, prima di ogni disegno):
 * verso il server deve partire UNA richiesta sola, per invio, per applica e per crea.
 */

const globali = globalThis as Record<string, unknown>;
let fetchOriginale: typeof fetch;
let chiamate: string[] = [];

const PRODOTTO = {
  id: 'cccccccc-0000-0000-0000-0000000000a1', name: 'Panettone', description: 'Vecchia descrizione.', price: 28,
  compareAtPrice: null, unit: 'pezzo', condition: null, stock: 5, status: 'available', categorySlug: 'alimentari',
  subcategoryName: null, categoryName: 'Alimentari', tags: [], attributes: {}, image: null, hasVariants: false,
};
const LETTURA = {
  name: 'Focaccia genovese', description: 'Focaccia alta e morbida', category_id: null, subcategory_id: null,
  category_slug: 'alimentari', suggested_price: 3.5, attributes: {}, tags: ['focaccia'], alt_text: null,
};

/** Ogni rotta risponde dopo un istante (un server vero non e' immediato) e si conta quante volte e' stata chiamata. */
function rete(risposte: Record<string, unknown>) {
  globalThis.fetch = (async (input: unknown) => {
    const url = String(input);
    chiamate.push(url);
    const chi = Object.keys(risposte).find((k) => url.includes(k));
    if (!chi) throw new Error(`rotta non prevista dalla prova: ${url}`);
    await new Promise((r) => setTimeout(r, 5));
    return { ok: true, status: 200, json: async () => risposte[chi] } as unknown as Response;
  }) as typeof fetch;
}
const quante = (parte: string) => chiamate.filter((u) => u.includes(parte)).length;

async function aspettaChe(condizione: () => boolean, cosa: string) {
  for (let i = 0; i < 80; i++) {
    if (condizione()) return;
    await act(async () => { await new Promise((r) => setTimeout(r, 2)); });
  }
  throw new Error(`lo schermo non e arrivato a: ${cosa}`);
}
function pulsante(radice: HTMLElement, etichetta: string): HTMLButtonElement {
  const b = Array.from(radice.querySelectorAll('button')).find((x) => testoVisibile(x).includes(etichetta));
  if (!b) throw new Error(`nessun pulsante «${etichetta}» in: ${testoVisibile(radice)}`);
  return b as HTMLButtonElement;
}
async function scrivi(radice: HTMLElement, testo: string) {
  const area = radice.querySelector('textarea') as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, testo);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
/** Due tocchi nello stesso istante: nessun disegno in mezzo. */
async function doppioTocco(el: Element) {
  await act(async () => { clicca(el); clicca(el); });
}

beforeAll(() => {
  fetchOriginale = globalThis.fetch;
  if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};
});
beforeEach(() => {
  chiamate = [];
  globali.__UTENTE__ = { id: 'forno-1' };
  globali.__GETTONE__ = 'gettone-di-prova';
  globali.__URL_PUBBLICO__ = (p: string) => `https://abcdefgh.supabase.co/storage/v1/object/public/products/${p}`;
});
afterEach(() => {
  globalThis.fetch = fetchOriginale;
  delete globali.__UTENTE__;
  delete globali.__GETTONE__;
  delete globali.__URL_PUBBLICO__;
  document.body.innerHTML = '';
});

describe('R08-014 la chat prodotti non manda due volte con un doppio tocco', () => {
  let Chat: ComponentType<Record<string, unknown>>;
  beforeAll(async () => {
    Chat = (await monta('components/SupportProductAssistant.tsx')).default as ComponentType<Record<string, unknown>>;
  }, 60000);

  it('invio: due tocchi su «Invia» = una sola richiesta alla chat', async () => {
    rete({ '/api/ai/catalog-chat': { reply: 'Ok.' } });
    const s = accendi(Chat);
    await scrivi(s.radice, 'metti a 4,90 il pane');
    await doppioTocco(s.radice.querySelector('button[aria-label="Invia"]')!);
    await aspettaChe(() => testoVisibile(s.radice).includes('Ok.'), 'la risposta');
    expect(quante('/api/ai/catalog-chat')).toBe(1);
    s.smonta();
  });

  it('applica: due tocchi su «Applica» = una sola modifica applicata', async () => {
    rete({
      '/api/ai/catalog-chat': { reply: 'Ecco la proposta.', productId: PRODOTTO.id, patch: { description: 'Nuova.' }, product: PRODOTTO },
      '/api/ai/catalog-apply': { ok: true, product: PRODOTTO, changed: ['descrizione'] },
    });
    const s = accendi(Chat);
    await scrivi(s.radice, 'nuova descrizione');
    await act(async () => { clicca(s.radice.querySelector('button[aria-label="Invia"]')!); });
    await aspettaChe(() => testoVisibile(s.radice).includes('Applica'), 'la scheda con Applica');
    await doppioTocco(pulsante(s.radice, 'Applica'));
    await aspettaChe(() => quante('/api/ai/catalog-apply') > 0 && testoVisibile(s.radice).length > 0, 'la risposta di applica');
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(quante('/api/ai/catalog-apply')).toBe(1);
    s.smonta();
  });

  it('crea: due tocchi su «Crea bozza» = un solo prodotto creato', async () => {
    rete({
      '/api/vision/extract-product': LETTURA,
      '/api/ai/catalog-create': { ok: true, product: { ...PRODOTTO, id: 'nuovo-0', status: 'draft', attributes: {} } },
    });
    const s = accendi(Chat);
    const input = s.radice.querySelector<HTMLInputElement>('input[type="file"]')!;
    const files = [new File([new Uint8Array([1, 2, 3])], 'focaccia.jpg', { type: 'image/jpeg' })];
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await aspettaChe(() => testoVisibile(s.radice).includes('Crea nuovo prodotto da queste foto'), 'la foto caricata');
    await act(async () => { clicca(pulsante(s.radice, 'Crea nuovo prodotto da queste foto')); });
    await aspettaChe(() => testoVisibile(s.radice).includes('Crea bozza'), 'la bozza');
    await doppioTocco(pulsante(s.radice, 'Crea bozza'));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(quante('/api/ai/catalog-create')).toBe(1);
    s.smonta();
  });

  it('crea da foto: due tocchi su «Crea nuovo prodotto da queste foto» = una sola lettura delle foto e un solo messaggio', async () => {
    rete({ '/api/vision/extract-product': LETTURA });
    const s = accendi(Chat);
    const input = s.radice.querySelector<HTMLInputElement>('input[type="file"]')!;
    const files = [new File([new Uint8Array([1, 2, 3])], 'focaccia.jpg', { type: 'image/jpeg' })];
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await aspettaChe(() => testoVisibile(s.radice).includes('Crea nuovo prodotto da queste foto'), 'la foto caricata');
    await doppioTocco(pulsante(s.radice, 'Crea nuovo prodotto da queste foto'));
    await aspettaChe(() => testoVisibile(s.radice).includes('Crea bozza'), 'la bozza');
    expect(quante('/api/vision/extract-product')).toBe(1);
    expect(testoVisibile(s.radice).split('Crea un nuovo prodotto da queste foto.').length - 1).toBe(1);
    s.smonta();
  });

  it('R08-014 crea: manda la chiave di idempotenza, la stessa per la stessa proposta e un\'altra per una proposta diversa', async () => {
    const viste: { chiave: string | null; nelCorpo: string | null; nome: string }[] = [];
    let letture = 0;
    globalThis.fetch = (async (input: unknown, init?: { headers?: Record<string, string>; body?: string }) => {
      const url = String(input);
      if (url.includes('/api/vision/extract-product')) {
        letture++;
        return { ok: true, status: 200, json: async () => ({ ...LETTURA, name: letture === 1 ? 'Focaccia' : 'Pizza' }) } as unknown as Response;
      }
      const corpo = JSON.parse(String(init?.body));
      viste.push({ chiave: init?.headers?.['idempotency-key'] ?? null, nelCorpo: corpo.idempotency_key ?? null, nome: corpo.draft.name });
      if (viste.length === 1) return { ok: false, status: 502, json: async () => ({ ok: false, error: { message: 'Riprova.' } }) } as unknown as Response;
      return { ok: true, status: 200, json: async () => ({ ok: true, product: { ...PRODOTTO, id: 'n', status: 'draft', attributes: {} } }) } as unknown as Response;
    }) as typeof fetch;
    const s = accendi(Chat);
    const input = s.radice.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { value: [new File([new Uint8Array([1])], 'f.jpg', { type: 'image/jpeg' })], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await aspettaChe(() => testoVisibile(s.radice).includes('Crea nuovo prodotto da queste foto'), 'la foto');
    await act(async () => { clicca(pulsante(s.radice, 'Crea nuovo prodotto da queste foto')); });
    await aspettaChe(() => testoVisibile(s.radice).includes('Crea bozza'), 'la bozza');
    const bottoni = () => Array.from(s.radice.querySelectorAll('button')).filter((x) => testoVisibile(x).includes('Crea bozza')) as HTMLButtonElement[];
    // Prima conferma: cade. Seconda della stessa bozza: stessa chiave.
    await act(async () => { clicca(bottoni()[0]); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    await act(async () => { clicca(bottoni()[0]); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(viste).toHaveLength(2);
    expect(viste[0].chiave, 'manca la chiave di idempotenza').toBeTruthy();
    expect(viste[0].nelCorpo).toBe(viste[0].chiave);
    expect(viste[1].chiave).toBe(viste[0].chiave);
    // Una proposta diversa (altre foto, altra bozza): chiave diversa.
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await aspettaChe(() => testoVisibile(s.radice).includes('Crea nuovo prodotto da queste foto'), 'la seconda foto');
    await act(async () => { clicca(pulsante(s.radice, 'Crea nuovo prodotto da queste foto')); });
    await aspettaChe(() => testoVisibile(s.radice).includes('Pizza'), 'la seconda bozza');
    await act(async () => { clicca(bottoni()[bottoni().length - 1]); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(viste).toHaveLength(3);
    expect(viste[2].nome).toBe('Pizza');
    expect(viste[2].chiave).toBeTruthy();
    expect(viste[2].chiave).not.toBe(viste[0].chiave);
    s.smonta();
  });
});
