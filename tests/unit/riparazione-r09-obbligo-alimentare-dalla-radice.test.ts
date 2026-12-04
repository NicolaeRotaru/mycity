/**
 * @vitest-environment jsdom
 */
/**
 * R09-002 — Sotto una radice con l'obbligo diversa da «Alimentari» il modulo non vedeva l'obbligo.
 *
 * Dalla migrazione 363 l'obbligo di Allergeni e Ingredienti è una colonna della categoria
 * (`richiede_dichiarazioni_alimentari`), e il guardiano del database la legge risalendo i padri.
 * Il modulo e la porta del catalogo la sanno usare (`getAttributesForCategory`,
 * `daCompletareDopoLaModifica`), ma «Nuovo prodotto», «Modifica prodotto» e la porta leggevano le
 * categorie con `select('id, name, slug, parent_id')`: la colonna non arrivava mai. Sotto
 * «Gastronomia» (con l'obbligo) il negoziante non vedeva Allergeni e Ingredienti, la porta lo
 * lasciava passare e il database rifiutava il salvataggio.
 *
 * Qui il Supabase finto risponde come PostgREST: restituisce solo le colonne chieste, e una
 * colonna che non esiste (database prima della 363) è un errore. Si montano le due pagine e si
 * guarda cosa arriva al modulo; si esegue la porta del catalogo e si guarda se scrive.
 * Alimentari deve continuare a funzionare uguale, anche su un database senza la colonna.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const stato = vi.hoisted(() => {
  type Riga = Record<string, unknown>;
  type Esito = { data: unknown; error: unknown };
  const ALBERO: Riga[] = [
    { id: 'alim', name: 'Alimentari', slug: 'alimentari', parent_id: null, icon: null, richiede_dichiarazioni_alimentari: true },
    { id: 'pane', name: 'Pane e forno', slug: 'pane-e-forno', parent_id: 'alim', icon: null, richiede_dichiarazioni_alimentari: false },
    { id: 'gastro', name: 'Gastronomia', slug: 'gastronomia', parent_id: null, icon: null, richiede_dichiarazioni_alimentari: true },
    { id: 'sughi', name: 'Sughi', slug: 'sughi', parent_id: 'gastro', icon: null, richiede_dichiarazioni_alimentari: false },
    { id: 'casa', name: 'Casa', slug: 'casa', parent_id: null, icon: null, richiede_dichiarazioni_alimentari: false },
    { id: 'cucina', name: 'Cucina', slug: 'cucina', parent_id: 'casa', icon: null, richiede_dichiarazioni_alimentari: false },
  ];
  const s = {
    /** Falso = database prima della 363: la tabella non ha la colonna dell'obbligo. */
    conColonna: true,
    prodotto: null as Riga | null,
    categorieAlModulo: null as Riga[] | null,
    client: null as unknown,
    /** La lettura delle categorie come la fa PostgREST: solo le colonne chieste. */
    leggiCategorie(colonne: string): Esito {
      const righe = ALBERO.map((r) => {
        const copia = { ...r };
        if (!s.conColonna) delete copia.richiede_dichiarazioni_alimentari;
        return copia;
      });
      if (colonne.trim() === '*') return { data: righe, error: null };
      const nomi = colonne.split(',').map((x) => x.trim()).filter(Boolean);
      const ignota = nomi.find((n) => !(n in righe[0]));
      if (ignota) return { data: null, error: { code: '42703', message: `column categories.${ignota} does not exist` } };
      return { data: righe.map((r) => Object.fromEntries(nomi.map((n) => [n, r[n]]))), error: null };
    },
  };
  const catena = (finale: (colonne: string) => Esito) => {
    let colonne = '*';
    const c: Record<string, unknown> = {};
    c.select = (x?: string) => { colonne = x ?? '*'; return c; };
    for (const m of ['eq', 'order', 'limit']) c[m] = () => c;
    c.single = async () => ({ data: s.prodotto, error: null });
    c.maybeSingle = async () => ({ data: s.prodotto, error: null });
    c.then = (ok: (r: Esito) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(finale(colonne)).then(ok, ko);
    return c;
  };
  s.client = {
    auth: {
      getUser: async () => ({ data: { user: { id: 'negozio-1' } }, error: null }),
      getSession: async () => ({ data: { session: { access_token: 'tok' } } }),
    },
    from: (tavola: string) => {
      if (tavola === 'categories') return catena((colonne) => s.leggiCategorie(colonne));
      return catena(() => ({ data: [], error: null }));
    },
  };
  return s;
});

vi.mock('react', async (importOriginal) => {
  const vero = await importOriginal<typeof import('react')>();
  return { ...vero, use: (p: { valore: unknown }) => p.valore };
});
vi.mock('@/lib/supabase/client', () => ({ supabase: stato.client }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('sonner', () => ({ toast: Object.assign(() => undefined, { success: () => undefined, error: () => undefined, warning: () => undefined }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));
vi.mock('@/lib/queries/consegna-veloce-del-negozio', () => ({
  useConsegnaVeloceDelNegozio: () => ({ offre: true, inLettura: false, nonLetta: false }),
}));
vi.mock('@/components/seller/SellerPageTitle', () => ({ default: () => null }));
vi.mock('@/components/products/ImportFromUrlBox', () => ({ default: () => null }));
vi.mock('@/components/seller/BulkPhotoCreate', () => ({ default: () => null }));
vi.mock('@/components/seller/ProductForm', async () => {
  const { createElement: ce } = await import('react');
  return {
    default: (p: { categories: Record<string, unknown>[] }) => {
      stato.categorieAlModulo = p.categories;
      return ce('p', null, 'MODULO');
    },
  };
});

import { getAttributesForCategory } from '@/lib/category-attributes';
import NewProductPage from '@/app/seller/products/new/page';
import EditProductPage from '@/app/seller/products/[id]/edit/page';
import { salvaProdottoTracciato, DaCompletare, type ClientDelCatalogo } from '@/lib/products/salvataggio-tracciato';

const ID = '22222222-2222-4222-8222-222222222222';

const ragu = (categoria: string, stato_: string) => ({
  id: ID, seller_id: 'negozio-1', name: 'Ragù della casa', description: 'Ragù di carne cotto otto ore, in vasetto.',
  price: 7.5, compare_at_price: null, unit: 'pezzo', condition: null, stock: 4, category_id: categoria,
  images: ['https://esempio/ragu.jpg'], attributes: {}, tags: [], express_enabled: true, status: stato_,
});

/** Le chiavi dei campi che il modulo mostra per quella categoria, con le categorie che la pagina gli ha passato. */
function campiDelModulo(categoria: string): string[] {
  expect(stato.categorieAlModulo, 'il modulo non si è aperto').not.toBeNull();
  return getAttributesForCategory(stato.categorieAlModulo as never, categoria).fields.map((f) => f.key);
}

const accesi: Root[] = [];
const aspetta = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

async function monta(elemento: ReturnType<typeof createElement>) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  const root = createRoot(radice);
  accesi.push(root);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, elemento)); });
  await aspetta(30);
  return radice;
}

const apriNuovo = () => monta(createElement(NewProductPage));
const apriModifica = () => monta(createElement(EditProductPage as never, { params: { valore: { id: ID } } }));

beforeEach(() => {
  stato.conColonna = true;
  stato.prodotto = null;
  stato.categorieAlModulo = null;
});

afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
});

describe('R09-002 · «Nuovo prodotto» vede l\'obbligo della radice', () => {
  it('sotto «Gastronomia» (radice con l\'obbligo) il modulo chiede Allergeni e Ingredienti', async () => {
    const radice = await apriNuovo();
    expect(radice.textContent).toContain('MODULO');
    expect(campiDelModulo('sughi')).toEqual(expect.arrayContaining(['allergeni', 'ingredienti']));
    expect(campiDelModulo('gastro')).toEqual(expect.arrayContaining(['allergeni', 'ingredienti']));
  });

  it('Alimentari resta com\'era, e una radice senza l\'obbligo non chiede niente', async () => {
    await apriNuovo();
    expect(campiDelModulo('pane')).toEqual(expect.arrayContaining(['allergeni', 'ingredienti']));
    expect(campiDelModulo('cucina')).not.toContain('allergeni');
  });

  it('database senza la colonna (prima della 363): il modulo si apre e Alimentari vale dallo slug', async () => {
    stato.conColonna = false;
    const radice = await apriNuovo();
    expect(radice.textContent).toContain('MODULO');
    expect(radice.textContent).not.toContain('Non riesco a leggere le categorie');
    expect(campiDelModulo('pane')).toEqual(expect.arrayContaining(['allergeni', 'ingredienti']));
  });
});

describe('R09-002 · «Modifica prodotto» vede l\'obbligo della radice', () => {
  it('un ragù sotto «Gastronomia / Sughi»: il modulo chiede Allergeni e Ingredienti', async () => {
    stato.prodotto = ragu('sughi', 'draft');
    const radice = await apriModifica();
    expect(radice.textContent).toContain('MODULO');
    expect(campiDelModulo('sughi')).toEqual(expect.arrayContaining(['allergeni', 'ingredienti']));
  });

  it('Alimentari resta com\'era, e una radice senza l\'obbligo non chiede niente', async () => {
    stato.prodotto = ragu('pane', 'draft');
    await apriModifica();
    expect(campiDelModulo('pane')).toEqual(expect.arrayContaining(['allergeni', 'ingredienti']));
    expect(campiDelModulo('cucina')).not.toContain('allergeni');
  });

  it('database senza la colonna (prima della 363): il modulo si apre e Alimentari vale dallo slug', async () => {
    stato.conColonna = false;
    stato.prodotto = ragu('pane', 'draft');
    const radice = await apriModifica();
    expect(radice.textContent).toContain('MODULO');
    expect(radice.textContent).not.toContain('Non riesco a leggere le categorie');
    expect(campiDelModulo('pane')).toEqual(expect.arrayContaining(['allergeni', 'ingredienti']));
  });
});

/** La porta del catalogo con una riga di prodotto e la tabella delle categorie finta. */
function catalogo(riga: Record<string, unknown>) {
  const scritture: Record<string, unknown>[] = [];
  const db = {
    from(tavola: string) {
      if (tavola === 'categories') {
        return {
          select(colonne: string) {
            return {
              then(ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) {
                return Promise.resolve(stato.leggiCategorie(colonne)).then(ok, ko);
              },
            };
          },
        };
      }
      return {
        select() {
          const filtri: Record<string, unknown> = {};
          const c = {
            eq(col: string, v: unknown) { filtri[col] = v; return c; },
            maybeSingle() {
              const ok = Object.entries(filtri).every(([col, v]) => riga[col] === v);
              return Promise.resolve({ data: ok ? { ...riga } : null, error: null });
            },
          };
          return c;
        },
        update(valori: Record<string, unknown>) {
          const c = {
            eq() { return c; },
            then(ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) {
              scritture.push({ ...valori });
              return Promise.resolve({ error: null }).then(ok, ko);
            },
          };
          return c;
        },
      };
    },
  } as unknown as ClientDelCatalogo;
  return { db, scritture };
}

const pubblica = (db: ClientDelCatalogo) =>
  salvaProdottoTracciato({ db, prodottoId: ID, attoreId: 'negozio-1', payload: { status: 'available' }, origine: 'prova', scriviTraccia: () => undefined });

describe('R09-002 · la porta del catalogo vede l\'obbligo della radice', () => {
  it('pubblicare un ragù sotto «Gastronomia» senza allergeni si ferma prima del database, con le parole del modulo', async () => {
    const c = catalogo(ragu('sughi', 'draft'));
    const errore = await pubblica(c.db).then(() => null, (e: unknown) => e);
    expect(errore).toBeInstanceOf(DaCompletare);
    expect((errore as DaCompletare).mancanti).toEqual(expect.arrayContaining(['Allergeni', 'Ingredienti']));
    expect(c.scritture).toHaveLength(0);
  });

  it('con Allergeni e Ingredienti il ragù si pubblica', async () => {
    const c = catalogo({ ...ragu('sughi', 'draft'), attributes: { allergeni: 'Sedano', ingredienti: 'Carne, pomodoro, sedano' } });
    await pubblica(c.db);
    expect(c.scritture).toEqual([{ status: 'available' }]);
  });

  it('Alimentari resta com\'era, anche su un database senza la colonna; Casa non chiede niente', async () => {
    stato.conColonna = false;
    const pane = catalogo(ragu('pane', 'draft'));
    const errore = await pubblica(pane.db).then(() => null, (e: unknown) => e);
    expect(errore).toBeInstanceOf(DaCompletare);
    expect((errore as DaCompletare).mancanti).toContain('Allergeni');
    expect(pane.scritture).toHaveLength(0);

    const pentola = catalogo(ragu('cucina', 'draft'));
    await pubblica(pentola.db);
    expect(pentola.scritture).toEqual([{ status: 'available' }]);
  });
});
