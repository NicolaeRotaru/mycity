/**
 * R08 (4/12/2026) — La scheda della proposta nella chat e il server leggono la sottocategoria allo
 * stesso modo. Senza `category_slug` il server ignora `subcategory_name` e non scrive nessuna
 * categoria: il database non ricontrolla niente. La scheda invece avvisava «mancano Allergeni e
 * Ingredienti» e spegneva Applica su una focaccia vecchia, per una modifica che il server accetta.
 */
import { describe, it, expect } from 'vitest';
import { avvisoSullaPubblicazione, cosaMancaDopoLaModifica, type ProdottoAttuale } from '@/lib/products/prontoPerLaVendita';
import { resolveAiPatch, type AiProductPatch, type CategoryRow } from '@/lib/products/aiPatch';

const CATEGORIE: CategoryRow[] = [
  { id: 'alim', name: 'Alimentari', slug: 'alimentari', parent_id: null },
  { id: 'pane', name: 'Pane e forno', slug: 'pane-e-forno', parent_id: 'alim' },
  { id: 'casa', name: 'Casa', slug: 'casa', parent_id: null },
];

/** Una focaccia in vendita da prima della regola, col solo peso: senza Allergeni e Ingredienti. */
const FOCACCIA: ProdottoAttuale = {
  status: 'available',
  name: 'Focaccia genovese',
  description: "Focaccia genovese all'olio",
  price: 3.5,
  category_id: 'alim',
  images: ['https://example.supabase.co/storage/v1/object/public/products/focaccia.jpg'],
  attributes: { peso: '500 g' },
};

const SCHEDA_DELLA_CHAT = {
  name: FOCACCIA.name!,
  description: FOCACCIA.description!,
  price: 3.5,
  categorySlug: 'alimentari',
  attributes: { ...FOCACCIA.attributes },
  image: FOCACCIA.images![0],
  status: 'available',
};

/** Cosa farebbe il server con la stessa proposta: cosa scrive e cosa gli manca prima di scrivere. */
function comeLaLeggeIlServer(proposta: AiProductPatch) {
  const { update } = resolveAiPatch({ patch: proposta, current: FOCACCIA, categories: CATEGORIE });
  return { update, mancanti: cosaMancaDopoLaModifica({ prima: FOCACCIA, update, categories: CATEGORIE }) };
}

describe('una sottocategoria senza categoria, sulla scheda e sul server', () => {
  const proposta = {
    description: "Focaccia genovese all'olio extravergine, cotta ogni mattina nel forno a legna.",
    subcategory_name: 'Pane e forno',
  } as AiProductPatch;

  it('il server la ignora: non scrive la categoria e non gli manca niente', () => {
    const server = comeLaLeggeIlServer(proposta);
    expect('category_id' in server.update).toBe(false);
    expect(server.mancanti).toEqual([]);
  });

  it('la scheda non spegne Applica', () => {
    const avviso = avvisoSullaPubblicazione(SCHEDA_DELLA_CHAT, proposta);
    expect(avviso?.mancanti ?? []).toEqual([]);
  });

  it('con la categoria la sottocategoria conta ancora: la scheda avvisa e il server ferma', () => {
    const conCategoria = { ...proposta, category_slug: 'alimentari' } as AiProductPatch;
    const server = comeLaLeggeIlServer(conCategoria);
    expect(server.update.category_id).toBe('pane');
    expect(server.mancanti).toEqual(['Allergeni', 'Ingredienti']);
    expect(avvisoSullaPubblicazione(SCHEDA_DELLA_CHAT, conCategoria)?.mancanti).toEqual(['Allergeni', 'Ingredienti']);
  });
});
