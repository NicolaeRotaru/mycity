/**
 * R05-005 — Il numero sopra la griglia non dice 0 quando sotto ci sono i prodotti simili.
 *
 * Con un errore di battitura nessun nome contiene la parola: la griglia ripiega sui prodotti che la
 * ricerca del database dà per simili, ma il conto cercava ancora solo `ilike` sul nome e diceva 0.
 */
import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fintoDb } from './aiuti/finto-postgrest';
import { contaProdottiDellaGriglia, leggiProdottiDellaGriglia } from '@/lib/queries/griglia-prodotti';

const NEGOZIO = '22222222-2222-2222-2222-000000000005';
const A = '11111111-1111-1111-1111-000000000061';
const B = '11111111-1111-1111-1111-000000000062';
const C = '11111111-1111-1111-1111-000000000063';

const riga = (id: string, name: string, price: number) => ({
  id, name, price, compare_at_price: null, images: [], stock: 3, has_variants: false,
  created_at: '2026-11-01T10:00:00Z', seller_id: NEGOZIO, category_id: null, status: 'available',
});
const TABELLE = {
  seller_public_profiles: [{ id: NEGOZIO, store_name: 'Forno', store_hours: null, is_approved: true }],
  products: [riga(A, 'Focaccia', 4), riga(B, 'Focaccia barese', 6), riga(C, 'Ciabatta', 3)],
};
const rpc = {
  search_products_smart: (a: Record<string, unknown>) =>
    String(a.q) === 'focacia' ? { data: [{ id: A }, { id: B }], error: null } : { data: [], error: null },
};
const client = (db: ReturnType<typeof fintoDb>) => db.client as unknown as SupabaseClient;

describe('R05-005 · il conto coi simili', () => {
  it('con un errore di battitura il conto è quello dei simili mostrati, non 0', async () => {
    const db = fintoDb(TABELLE, rpc);
    const mostrati = await leggiProdottiDellaGriglia(client(db), { sort: 'price_asc', search: 'focacia', tetto: 96 });
    expect(mostrati).toHaveLength(2);
    expect(await contaProdottiDellaGriglia(client(db), { search: 'focacia' })).toBe(2);
  });

  it('i filtri valgono anche sui simili (prezzo massimo)', async () => {
    const db = fintoDb(TABELLE, rpc);
    expect(await contaProdottiDellaGriglia(client(db), { search: 'focacia', maxPrice: 5 })).toBe(1);
  });

  it('se un nome contiene la parola il conto resta quello per nome, senza la funzione', async () => {
    const db = fintoDb(TABELLE, rpc);
    expect(await contaProdottiDellaGriglia(client(db), { search: 'ciabatta' })).toBe(1);
    expect(db.rpc).toHaveLength(0);
  });

  // Collaudo: la lista con un ordine diverso dalla pertinenza prende al più un blocco di simili (100),
  // il conto ne prendeva 200. Con 150 simili e ordine per prezzo la lista mostra 100 schede e il conto diceva 150.
  describe('150 simili: il conto prende i simili come la lista', () => {
    const tanti = Array.from({ length: 150 }, (_, i) =>
      riga(`33333333-3333-3333-3333-${String(i).padStart(12, '0')}`, `Pagnotta ${i}`, 1 + i / 10));
    const ids = tanti.map((r) => r.id);
    const tabelle = { seller_public_profiles: TABELLE.seller_public_profiles, products: tanti };
    const conTetto = {
      search_products_smart: (a: Record<string, unknown>) =>
        String(a.q) === 'focacia'
          ? { data: ids.slice(0, Number(a.lim)).map((id) => ({ id })), error: null }
          : { data: [], error: null },
    };

    it('ordine per prezzo: il conto è uguale alle schede della lista (100), non 150', async () => {
      const db = fintoDb(tabelle, conTetto);
      const mostrati = await leggiProdottiDellaGriglia(client(db), { sort: 'price_asc', search: 'focacia', tetto: 200 });
      expect(mostrati).toHaveLength(100);
      expect(await contaProdottiDellaGriglia(client(db), { search: 'focacia', sort: 'price_asc' })).toBe(mostrati.length);
    });

    it('ordine per prezzo coi voti: prima il taglio, poi il voto, come la lista', async () => {
      const db = fintoDb(tabelle, conTetto);
      const idsColVoto = ids.filter((_, i) => i % 2 === 0); // 75 recensiti, 50 fra i primi 100 simili
      const mostrati = await leggiProdottiDellaGriglia(client(db), { sort: 'price_desc', search: 'focacia', tetto: 200, idsColVoto });
      expect(mostrati).toHaveLength(50);
      expect(await contaProdottiDellaGriglia(client(db), { search: 'focacia', sort: 'price_desc', idsColVoto })).toBe(50);
    });

    it('per pertinenza la lista ne mostra 150 e il conto dice 150', async () => {
      const db = fintoDb(tabelle, conTetto);
      const mostrati = await leggiProdottiDellaGriglia(client(db), { sort: 'relevance', search: 'focacia', tetto: 200 });
      expect(mostrati).toHaveLength(150);
      expect(await contaProdottiDellaGriglia(client(db), { search: 'focacia', sort: 'relevance' })).toBe(150);
    });

    it('ordine per prezzo coi voti e un nome con la parola fuori dai recensiti: la lista non va sui simili, il conto nemmeno', async () => {
      const fuori = riga('44444444-4444-4444-4444-000000000001', 'Focacia della casa', 5);
      const db = fintoDb({ ...tabelle, products: [...tanti, fuori] }, conTetto);
      const mostrati = await leggiProdottiDellaGriglia(client(db), { sort: 'price_asc', search: 'focacia', tetto: 200, idsColVoto: ids });
      expect(mostrati).toHaveLength(0);
      expect(await contaProdottiDellaGriglia(client(db), { search: 'focacia', sort: 'price_asc', idsColVoto: ids })).toBe(0);
    });
  });

  it('se nemmeno i simili ci sono il conto è davvero 0', async () => {
    const db = fintoDb(TABELLE, rpc);
    expect(await contaProdottiDellaGriglia(client(db), { search: 'zzzz' })).toBe(0);
  });
});
