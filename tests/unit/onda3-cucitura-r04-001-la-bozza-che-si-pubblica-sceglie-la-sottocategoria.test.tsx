/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
  salvaProdottoTracciato,
  DaCompletare,
  type ClientDelCatalogo,
  type VoceDiTraccia,
} from '@/lib/products/salvataggio-tracciato';

/**
 * Onda 3 · CUC-R04-001 — La pagina di richiesta reso accettava il ripensamento anche su ordini di
 * pane: un alimentare sulla sola radice «Alimentari» non dice se è fresco (escluso dal recesso).
 *
 * Il modulo lo chiedeva solo in creazione e la porta del server non lo chiedeva mai: il
 * caricamento da file e le proposte dell'assistente creano BOZZE, anche sulla sola radice, e la
 * bozza andava in vendita dal modulo in modifica o da «Attiva» nell'elenco. Adesso, quando una bozza
 * si pubblica, la sottocategoria è obbligatoria sia nel modulo sia nella porta.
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
  { id: 'c-casa', name: 'Casa', slug: 'casa', parent_id: null },
  { id: 'c-cucina', name: 'Cucina', slug: 'casa-cucina', parent_id: 'c-casa' },
];
const prodotto = (category_id: string, status = 'available') => ({
  name: 'Pane casereccio di grano duro', description: 'Pane casereccio cotto a legna ogni mattina, crosta croccante e mollica soffice',
  price: 3, unit: 'pezzo' as const, stock: 10, category_id, images: ['https://x/1.jpg'],
  attributes: { allergeni: 'Glutine', ingredienti: 'Farina, acqua, sale, lievito madre' }, tags: [], status, variants: [],
});

async function monta(mode: 'create' | 'edit', category_id: string, onSubmit: (...a: unknown[]) => unknown, status = 'available') {
  const { default: ProductForm } = await import('@/components/seller/ProductForm');
  const div = document.createElement('div');
  document.body.appendChild(div);
  const root = createRoot(div);
  await act(async () => {
    root.render(createElement(ProductForm, {
      mode, categories: CATEGORIE, aiAccesa: false, sellerOffersExpress: false,
      consegnaDelNegozioNonLetta: false, initialValues: prodotto(category_id, status), onSubmit: onSubmit as never,
    }));
  });
  const etichetta = mode === 'create' ? /Pubblica prodotto/ : /Salva modifiche|Salva/;
  const invio = [...div.querySelectorAll('button')].find((b) => etichetta.test(b.textContent ?? ''));
  expect(invio, 'controprova: il pulsante di invio deve essere a video').toBeTruthy();
  return { div, root, invio: invio! };
}

const clic = (b: HTMLElement) => b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
const attesa = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

beforeEach(() => {
  avvisi.errori = [];
  // jsdom non ha scrollIntoView: il modulo lo chiama per portare l'occhio sul campo da sistemare.
  Element.prototype.scrollIntoView = vi.fn();
});


const PRODOTTO = 'p-pane';
const NEGOZIANTE = 'forno-1';
const CATEGORIE_PORTA = [
  { id: 'cat-alimentari', name: 'Alimentari', slug: 'alimentari', parent_id: null },
  { id: 'cat-pane', name: 'Panificio', slug: 'panificio', parent_id: 'cat-alimentari' },
  { id: 'cat-casa', name: 'Casa', slug: 'casa', parent_id: null },
];
const bozzaDelFile = {
  id: PRODOTTO,
  seller_id: NEGOZIANTE,
  name: 'Pane casereccio',
  description: 'Pane casereccio cotto a legna ogni mattina.',
  price: '3.00',
  compare_at_price: null,
  unit: 'pezzo',
  condition: 'nuovo',
  stock: 10,
  category_id: 'cat-alimentari',
  images: ['https://esempio/pane.jpg'],
  attributes: { allergeni: 'Glutine', ingredienti: 'Farina, acqua, sale, lievito madre' } as Record<string, unknown>,
  tags: [],
  express_enabled: true,
  status: 'draft',
};

type Finto = {
  db: ClientDelCatalogo;
  riga: Record<string, unknown>;
  scritture: Record<string, unknown>[];
  letturaCategorie: number;
};

/** Un catalogo finto: una riga di prodotto, l'albero delle categorie, e un errore di scrittura a scelta. */
function catalogoFinto(
  riga: Record<string, unknown>,
  erroreScrittura: { code?: string; message?: string } | null = null,
): Finto {
  const stato: Finto = { riga: { ...riga }, scritture: [], letturaCategorie: 0, db: null as unknown as ClientDelCatalogo };
  stato.db = {
    from(tabella: string) {
      if (tabella === 'categories') {
        return {
          select() {
            stato.letturaCategorie += 1;
            return {
              then(risolvi: (r: unknown) => unknown, rifiuta?: (e: unknown) => unknown) {
                return Promise.resolve({ data: CATEGORIE_PORTA.map((c) => ({ ...c })), error: null }).then(risolvi, rifiuta);
              },
            };
          },
        };
      }
      if (tabella !== 'products') throw new Error(`tabella inattesa: ${tabella}`);
      return {
        select() {
          const filtri: Record<string, string> = {};
          const catena = {
            eq(c: string, v: string) { filtri[c] = v; return catena; },
            maybeSingle() {
              const ok = Object.entries(filtri).every(([c, v]) => stato.riga[c] === v);
              return Promise.resolve({ data: ok ? { ...stato.riga } : null, error: null });
            },
          };
          return catena;
        },
        update(valori: Record<string, unknown>) {
          const filtri: Record<string, string> = {};
          const catena = {
            eq(c: string, v: string) { filtri[c] = v; return catena; },
            then(risolvi: (r: unknown) => unknown, rifiuta?: (e: unknown) => unknown) {
              if (erroreScrittura) return Promise.resolve({ error: erroreScrittura }).then(risolvi, rifiuta);
              const ok = Object.entries(filtri).every(([c, v]) => stato.riga[c] === v);
              if (ok) {
                Object.assign(stato.riga, valori);
                stato.scritture.push({ ...valori });
              }
              return Promise.resolve({ error: null }).then(risolvi, rifiuta);
            },
          };
          return catena;
        },
      };
    },
  } as unknown as ClientDelCatalogo;
  return stato;
}

function salva(catalogo: Finto, payload: Record<string, unknown>, voci: VoceDiTraccia[] = []) {
  return salvaProdottoTracciato({
    db: catalogo.db,
    prodottoId: PRODOTTO,
    attoreId: NEGOZIANTE,
    payload,
    origine: 'venditore-elenco',
    scriviTraccia: (v) => { voci.push(v); },
  });
}

describe('CUC-R04-001 · la porta del server: una bozza sulla sola radice «Alimentari» non va in vendita', () => {
  it('IL CASO DELLA VOCE — «Attiva» su una bozza di pane nata dal file sulla sola radice: rifiutata, niente scritto', async () => {
    const catalogo = catalogoFinto(bozzaDelFile);
    const voci: VoceDiTraccia[] = [];
    const esito = salva(catalogo, { status: 'available' }, voci);
    await expect(esito).rejects.toBeInstanceOf(DaCompletare);
    await expect(salva(catalogo, { status: 'available' })).rejects.toThrow(/Scegli la sottocategoria/);
    expect(catalogo.riga.status).toBe('draft');
    expect(catalogo.scritture).toHaveLength(0);
    expect(voci).toHaveLength(0);
  });

  it('con la sottocategoria scelta nello stesso salvataggio la bozza va in vendita', async () => {
    const catalogo = catalogoFinto(bozzaDelFile);
    await salva(catalogo, { status: 'available', category_id: 'cat-pane' });
    expect(catalogo.riga).toMatchObject({ status: 'available', category_id: 'cat-pane' });
  });

  it('un prodotto in vendita non si sposta sulla sola radice', async () => {
    const catalogo = catalogoFinto({ ...bozzaDelFile, status: 'available', category_id: 'cat-pane' });
    await expect(salva(catalogo, { category_id: 'cat-alimentari' })).rejects.toThrow(/Scegli la sottocategoria/);
    expect(catalogo.riga.category_id).toBe('cat-pane');
  });

  it('controprova: un prodotto già in vendita sulla radice cambia prezzo senza fermarsi', async () => {
    const catalogo = catalogoFinto({ ...bozzaDelFile, status: 'available' });
    await salva(catalogo, { price: 3.5 });
    expect(catalogo.riga.price).toBe(3.5);
  });

  it('controprova: una bozza di «Casa» senza sottocategoria si attiva', async () => {
    const catalogo = catalogoFinto({ ...bozzaDelFile, category_id: 'cat-casa', attributes: {} });
    await salva(catalogo, { status: 'available' });
    expect(catalogo.riga.status).toBe('available');
  });
});


async function scegliStato(div: HTMLElement, valore: string) {
  const sel = [...div.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'draft')) as HTMLSelectElement | undefined;
  expect(sel, 'controprova: il selettore dello stato deve essere a video').toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel!, valore);
    sel!.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('CUC-R04-001 · il modulo in modifica: la bozza che si pubblica sceglie la sottocategoria', () => {
  it('IL CASO DELLA VOCE — bozza sulla sola radice, stato «In vendita»: non si salva, e il modulo dice perché', async () => {
    const onSubmit = vi.fn();
    const { div, root, invio } = await monta('edit', 'c-alim', onSubmit, 'draft');
    await scegliStato(div, 'available');
    await act(async () => { clic(invio); });
    await attesa();
    expect(onSubmit, 'la bozza di pane sulla sola radice è andata in vendita').not.toHaveBeenCalled();
    expect(avvisi.errori.join(' ')).toMatch(/Scegli la sottocategoria/);
    root.unmount();
  });

  it('controprova: la bozza che resta bozza si salva anche sulla radice', async () => {
    const onSubmit = vi.fn();
    const { root, invio } = await monta('edit', 'c-alim', onSubmit, 'draft');
    await act(async () => { clic(invio); });
    await attesa();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    root.unmount();
  });

  it('controprova: la bozza con la sottocategoria si pubblica', async () => {
    const onSubmit = vi.fn();
    const { div, root, invio } = await monta('edit', 'c-pane', onSubmit, 'draft');
    await scegliStato(div, 'available');
    await act(async () => { clic(invio); });
    await attesa();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    root.unmount();
  });
});
