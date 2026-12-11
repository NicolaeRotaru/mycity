/**
 * Nella vetrina dei negozi in home una lettura caduta non diventa «nessuna recensione» né «nessun
 * prodotto»: la lettura lancia l'errore, e la home mostra lo stato di errore con «riprova».
 */
import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { leggiVetrinaNegozi } from '@/lib/queries/vetrina-negozi';

const NEGOZIO = { id: 'n1', store_name: 'Bottega A' };
const PRODOTTO = { id: 'p1', name: 'Pane', price: '3', images: null, seller_id: 'n1' };

type Esito = { data: unknown; error: unknown };

function finto(opz: { cards: Esito; reviews: Esito; prodotti?: Esito }) {
  const lettura = (risultato: Esito) => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'order', 'limit']) q[m] = () => q;
    q.then = (ok: (v: Esito) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(risultato).then(ok, ko);
    return q;
  };
  return {
    from: (tabella: string) =>
      lettura(tabella === 'products' ? (opz.prodotti ?? { data: [PRODOTTO], error: null }) : { data: [NEGOZIO], error: null }),
    rpc: async (nome: string) => (nome === 'store_cards' ? opz.cards : opz.reviews),
  } as unknown as SupabaseClient;
}

const CARD_OK: Esito = { data: [{ seller_id: 'n1', prodotti: [PRODOTTO] }], error: null };
const REC_OK: Esito = { data: [{ store_id: 'n1', avg: '4.5', count: 2 }], error: null };
const CADUTA = { message: 'la funzione non risponde', code: '57014' };

describe('la vetrina dei negozi non scambia una lettura caduta per «vuoto»', () => {
  it('con tutto a posto dà negozi, prodotti e voti', async () => {
    const v = await leggiVetrinaNegozi(finto({ cards: CARD_OK, reviews: REC_OK }));
    expect(v.reviewsByStore.n1).toEqual({ avg: 4.5, count: 2 });
    expect(v.productsByStore.n1).toHaveLength(1);
  });

  it('se il conto dei voti cade, la lettura lancia: il negozio non compare «senza recensioni»', async () => {
    await expect(
      leggiVetrinaNegozi(finto({ cards: CARD_OK, reviews: { data: null, error: CADUTA } })),
    ).rejects.toMatchObject({ code: '57014' });
  });

  it('se anche il ripiego dei prodotti cade, la lettura lancia: il negozio non compare «senza prodotti»', async () => {
    await expect(
      leggiVetrinaNegozi(
        finto({
          cards: { data: null, error: { message: 'manca la funzione' } },
          reviews: REC_OK,
          prodotti: { data: null, error: CADUTA },
        }),
      ),
    ).rejects.toMatchObject({ code: '57014' });
  });

  it('il ripiego che funziona riempie ancora la vetrina', async () => {
    const v = await leggiVetrinaNegozi(
      finto({ cards: { data: null, error: { message: 'manca la funzione' } }, reviews: REC_OK }),
    );
    expect(v.productsByStore.n1).toHaveLength(1);
  });
});
