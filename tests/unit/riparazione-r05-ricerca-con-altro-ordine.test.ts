/**
 * R05-003 — Con un ordinamento diverso dalla pertinenza, un errore di battitura dava zero risultati.
 *
 * La ricerca del database che perdona gli errori (`search_products_smart`) si chiedeva solo con
 * «pertinenza». Ordinando per prezzo, novità, voto o sconto la griglia faceva solo `ilike` sul nome:
 * «focacia» non trovava «Focaccia», e la pagina diceva «nessun risultato». Qui la lettura vera della
 * griglia (lib/queries/griglia-prodotti.ts) gira su un finto PostgREST che applica davvero i filtri.
 */
import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fintoDb } from './aiuti/finto-postgrest';
import { leggiProdottiDellaGriglia } from '@/lib/queries/griglia-prodotti';

const NEGOZIO = '22222222-2222-2222-2222-000000000005';
const FOCACCIA = '11111111-1111-1111-1111-000000000051';
const FOCACCIA_LUNGA = '11111111-1111-1111-1111-000000000052';
const CIABATTA = '11111111-1111-1111-1111-000000000053';

function riga(id: string, name: string, creato: string, price: number) {
  return {
    id, name, price, compare_at_price: null, images: [], stock: 3, has_variants: false,
    created_at: creato, seller_id: NEGOZIO, category_id: null, status: 'available',
  };
}

const TABELLE = {
  seller_public_profiles: [{ id: NEGOZIO, store_name: 'Forno del Corso', store_hours: null, is_approved: true }],
  products: [
    riga(FOCACCIA, 'Focaccia', '2026-11-01T10:00:00Z', 4),
    riga(FOCACCIA_LUNGA, 'Focaccia barese con pomodorini e olive', '2026-11-20T10:00:00Z', 6),
    riga(CIABATTA, 'Ciabatta di pane comune', '2026-11-10T10:00:00Z', 3),
  ],
};

/** La ricerca del database: «focacia» per lei è vicina alle due focacce (prima la più somigliante). */
const perdonaLErrore = {
  search_products_smart: (a: Record<string, unknown>) =>
    String(a.q).toLowerCase() === 'focacia'
      ? { data: [{ id: FOCACCIA, rank: 0.7 }, { id: FOCACCIA_LUNGA, rank: 0.4 }], error: null }
      : { data: [], error: null },
};

const leggi = (db: ReturnType<typeof fintoDb>, d: Parameters<typeof leggiProdottiDellaGriglia>[1]) =>
  leggiProdottiDellaGriglia(db.client as unknown as SupabaseClient, d);

describe('R05-003 · un errore di battitura con un ordine diverso dalla pertinenza', () => {
  it('per prezzo crescente «focacia» trova le focacce, nell’ordine del prezzo', async () => {
    const db = fintoDb(TABELLE, perdonaLErrore);
    const righe = await leggi(db, { sort: 'price_asc', search: 'focacia', tetto: 96 });
    expect(righe.map((r) => r.name), 'prima zero risultati: solo ilike sul nome').toEqual([
      'Focaccia',
      'Focaccia barese con pomodorini e olive',
    ]);
    expect(db.rpc.map((c) => c.nome)).toEqual(['search_products_smart']);
  });

  it('per prezzo decrescente e per novità l’ordine resta quello scelto, non la somiglianza', async () => {
    const giu = await leggi(fintoDb(TABELLE, perdonaLErrore), { sort: 'price_desc', search: 'focacia', tetto: 96 });
    expect(giu.map((r) => r.id)).toEqual([FOCACCIA_LUNGA, FOCACCIA]);
    const nuovi = await leggi(fintoDb(TABELLE, perdonaLErrore), { sort: 'newest', search: 'focacia', tetto: 96 });
    expect(nuovi.map((r) => r.id)).toEqual([FOCACCIA_LUNGA, FOCACCIA]);
  });

  it('i filtri restano validi sui simili (prezzo massimo)', async () => {
    const righe = await leggi(fintoDb(TABELLE, perdonaLErrore), { sort: 'price_asc', search: 'focacia', tetto: 96, maxPrice: 5 });
    expect(righe.map((r) => r.name)).toEqual(['Focaccia']);
  });

  it('le pagine leggono lo stesso elenco: niente doppioni, niente salti', async () => {
    const db = fintoDb(TABELLE, perdonaLErrore);
    const prima = await leggi(db, { sort: 'price_asc', search: 'focacia', tetto: 1, finestra: [0, 0] });
    const seconda = await leggi(db, { sort: 'price_asc', search: 'focacia', tetto: 1, finestra: [1, 1] });
    expect([...prima, ...seconda].map((r) => r.id)).toEqual([FOCACCIA, FOCACCIA_LUNGA]);
  });

  it('ordinando per voto, fra i simili restano solo i recensiti', async () => {
    const righe = await leggi(fintoDb(TABELLE, perdonaLErrore), { sort: 'rating', search: 'focacia', tetto: 96, idsColVoto: [FOCACCIA_LUNGA, CIABATTA] });
    expect(righe.map((r) => r.id)).toEqual([FOCACCIA_LUNGA]);
  });

  it('se un nome contiene la parola resta la ricerca sul nome, senza chiamare la funzione', async () => {
    const db = fintoDb(TABELLE, perdonaLErrore);
    const righe = await leggi(db, { sort: 'price_asc', search: 'pane', tetto: 96 });
    expect(righe.map((r) => r.name)).toEqual(['Ciabatta di pane comune']);
    expect(db.rpc).toHaveLength(0);
  });

  it('se la funzione del database non risponde resta lo zero di prima, senza errori', async () => {
    const db = fintoDb(TABELLE, { search_products_smart: () => ({ data: null, error: { message: 'giù' } }) });
    await expect(leggi(db, { sort: 'newest', search: 'focacia', tetto: 96 })).resolves.toEqual([]);
  });
});
