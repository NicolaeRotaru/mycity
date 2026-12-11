/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { monta, controlli, nomeAccessibile } from './aiuti/monta-componente';
import { accendi, clicca } from './aiuti/schermo';

/**
 * R08-002 — i link verso la vetrina scrivono `?categoria=<slug>` (lib/store-site.ts, ctaHref), ma il
 * filtro della vetrina non lo leggeva: si apriva sempre su «Tutte le categorie».
 */
const g = globalThis as Record<string, unknown>;

async function filtroCategoria(query: string): Promise<string> {
  g.__QUERY_FINTA__ = query;
  const mod = await monta('components/StoreProductExplorer.tsx');
  const s = accendi(mod.default, { sellerId: 'n1' });
  const apri = controlli(s.radice).find((c) => nomeAccessibile(c).includes('Filtri'))!;
  s.agisci(() => clicca(apri));
  const menu = Array.from(s.radice.querySelectorAll('select')).find((m) => nomeAccessibile(m) === 'Categoria') as HTMLSelectElement;
  const valore = menu.value;
  s.smonta();
  return valore;
}

describe('R08-002 — la vetrina legge ?categoria=', () => {
  beforeEach(() => {
    g.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) =>
      o?.queryKey?.[0] === 'store-categories'
        ? [
            { id: 'c1', name: 'Pane', slug: 'pane' },
            { id: 'c2', name: 'Dolci', slug: 'dolci' },
          ]
        : undefined;
  });
  afterEach(() => {
    delete g.__QUERY_FINTA__;
  });

  it('con ?categoria= di una categoria del negozio il filtro parte da quella', async () => {
    expect(await filtroCategoria('categoria=dolci')).toBe('c2');
  });

  it('con una categoria che il negozio non ha, il filtro resta su «Tutte»', async () => {
    expect(await filtroCategoria('categoria=non-esiste')).toBe('');
  });

  it('senza parametro, tutto come prima', async () => {
    expect(await filtroCategoria('')).toBe('');
  });

  describe('con la pagina aperta l\'indirizzo cambia (il banner dello stesso negozio)', () => {
    async function aperta(query: string) {
      g.__QUERY_FINTA__ = query;
      const mod = await monta('components/StoreProductExplorer.tsx');
      const s = accendi(mod.default, { sellerId: 'n1' });
      const apri = () => controlli(s.radice).find((c) => nomeAccessibile(c).includes('Filtri'))!;
      s.agisci(() => clicca(apri()));
      const menu = () => Array.from(s.radice.querySelectorAll('select')).find((m) => nomeAccessibile(m) === 'Categoria') as HTMLSelectElement;
      /** Cambia l'indirizzo e fa ridisegnare il componente (chiude e riapre il pannello dei filtri). */
      const vai = (q: string) => {
        g.__QUERY_FINTA__ = q;
        s.agisci(() => clicca(apri()));
        s.agisci(() => clicca(apri()));
      };
      return { s, menu, vai };
    }

    it('slug A → slug B del negozio: si seleziona B', async () => {
      const { s, menu, vai } = await aperta('categoria=pane');
      expect(menu().value).toBe('c1');
      vai('categoria=dolci');
      expect(menu().value).toBe('c2');
      s.smonta();
    });

    it('slug A → sconosciuto, o parametro tolto: si torna a «Tutte»', async () => {
      const { s, menu, vai } = await aperta('categoria=dolci');
      expect(menu().value).toBe('c2');
      vai('categoria=non-esiste');
      expect(menu().value).toBe('');
      vai('categoria=pane');
      expect(menu().value).toBe('c1');
      vai('');
      expect(menu().value).toBe('');
      s.smonta();
    });

    it('la scelta a mano vale finché l\'indirizzo non cambia di nuovo', async () => {
      const { s, menu, vai } = await aperta('categoria=pane');
      s.agisci(() => {
        const m = menu();
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(m, 'c2');
        m.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(menu().value).toBe('c2');
      vai('categoria=pane');
      expect(menu().value, 'stesso valore: nessun cambio, resta la scelta a mano').toBe('c2');
      vai('categoria=dolci');
      vai('categoria=pane');
      expect(menu().value).toBe('c1');
      s.smonta();
    });
  });
});
