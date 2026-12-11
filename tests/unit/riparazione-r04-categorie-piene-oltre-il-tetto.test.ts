import { describe, expect, it } from 'vitest';
import { domandaCategoriePiene } from '@/lib/queries/categorie-piene';

type Riga = Record<string, unknown>;

/** Un database finto che rispetta `max_rows = 1000` come quello vero. */
function databaseFinto(tabelle: Record<string, Riga[]>) {
  return {
    from: (tabella: string) => {
      let righe = [...(tabelle[tabella] ?? [])];
      let tetto = 1000;
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (c: string, v: unknown) => { righe = righe.filter((r) => r[c] === v); return q; },
        order: (c: string) => { righe.sort((a, b) => String(a[c]).localeCompare(String(b[c]))); return q; },
        gt: (c: string, v: string) => { righe = righe.filter((r) => String(r[c]) > v); return q; },
        limit: (n: number) => { tetto = Math.min(n, 1000); return q; },
        then: (ok: (v: unknown) => unknown) => ok({ data: righe.slice(0, tetto), error: null }),
      };
      return q;
    },
  };
}

const CATEGORIE = [
  { id: 'c-pane', parent_id: null },
  { id: 'c-libri', parent_id: null },
];
const id = (prefisso: string, i: number) => `${prefisso}${String(i).padStart(6, '0')}`;

describe('le categorie piene non si fermano a 5000 prodotti né a mille negozi', () => {
  it('una categoria che ha prodotti solo oltre il cinquemillesimo resta piena', async () => {
    const prodotti: Riga[] = Array.from({ length: 5200 }, (_, i) => ({ id: id('p', i), category_id: 'c-pane', seller_id: 'n-pane', status: 'available' }));
    prodotti.push({ id: id('p', 9999), category_id: 'c-libri', seller_id: 'n-pane', status: 'available' });
    const supa = databaseFinto({ categories: CATEGORIE, seller_public_profiles: [{ id: 'n-pane' }], products: prodotti });
    expect(await domandaCategoriePiene(supa).queryFn()).toContain('c-libri');
  });

  it('un negozio approvato oltre i primi mille conta', async () => {
    const negozi: Riga[] = Array.from({ length: 1500 }, (_, i) => ({ id: id('n', i) }));
    const prodotti: Riga[] = [{ id: 'p1', category_id: 'c-libri', seller_id: id('n', 1400), status: 'available' }];
    const supa = databaseFinto({ categories: CATEGORIE, seller_public_profiles: negozi, products: prodotti });
    expect(await domandaCategoriePiene(supa).queryFn()).toContain('c-libri');
  });
});
