/**
 * Su un alimento vecchio senza allergeni la scheda della chat e il server devono dire lo stesso: se la proposta
 * scrive attributi della categoria (campo noto, scelta ammessa, valore pieno, anche numero) Applica avvisa e il server
 * ferma; se non scrive niente (chiave fuori elenco, scelta non ammessa, stesso peso con uno spazio) tutte e due tacciono.
 */
import { describe, it, expect } from 'vitest';
import { avvisoSullaPubblicazione, cosaMancaDopoLaModifica, type ProdottoAttuale } from '@/lib/products/prontoPerLaVendita';
import { resolveAiPatch, type AiProductPatch, type CategoryRow } from '@/lib/products/aiPatch';

const CATEGORIE: CategoryRow[] = [{ id: 'alim', name: 'Alimentari', slug: 'alimentari', parent_id: null }];

const FOCACCIA: ProdottoAttuale = {
  status: 'available',
  name: 'Focaccia genovese',
  description: "Focaccia genovese all'olio",
  price: 3.5,
  category_id: 'alim',
  images: ['https://example.supabase.co/storage/v1/object/public/products/focaccia.jpg'],
  attributes: { peso: '500 g' },
};

const SCHEDA = {
  name: FOCACCIA.name!,
  description: FOCACCIA.description!,
  price: 3.5,
  categorySlug: 'alimentari',
  attributes: { ...FOCACCIA.attributes },
  image: FOCACCIA.images![0],
  status: 'available',
};

const DESCRIZIONE = "Focaccia genovese all'olio extravergine, cotta ogni mattina nel forno a legna.";

function server(proposta: AiProductPatch) {
  const { update } = resolveAiPatch({ patch: proposta, current: FOCACCIA, categories: CATEGORIE });
  return cosaMancaDopoLaModifica({ prima: FOCACCIA, update, categories: CATEGORIE });
}
const scheda = (proposta: AiProductPatch) => avvisoSullaPubblicazione(SCHEDA, proposta)?.mancanti ?? [];

describe('gli attributi di una proposta, sulla scheda della chat e sul server', () => {
  const casi: [string, AiProductPatch, string[]][] = [
    ['una chiave fuori elenco', { description: DESCRIZIONE, attributes: { formato: 'Teglia intera' } }, []],
    ['una scelta non ammessa', { description: DESCRIZIONE, attributes: { confezione: 'Cassetta di legno' } }, []],
    ['lo stesso peso con uno spazio', { description: DESCRIZIONE, attributes: { peso: ' 500 g ' } }, []],
    ['un peso dato come numero', { description: DESCRIZIONE, attributes: { peso: 600 } as never }, ['Allergeni', 'Ingredienti']],
    ['una scelta ammessa', { description: DESCRIZIONE, attributes: { confezione: 'Busta' } }, ['Allergeni', 'Ingredienti']],
  ];
  it.each(casi)('%s', (_nome, proposta, atteso) => {
    expect(server(proposta)).toEqual(atteso);
    expect(scheda(proposta)).toEqual(atteso);
  });
});
