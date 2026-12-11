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

  it('se nemmeno i simili ci sono il conto è davvero 0', async () => {
    const db = fintoDb(TABELLE, rpc);
    expect(await contaProdottiDellaGriglia(client(db), { search: 'zzzz' })).toBe(0);
  });
});
