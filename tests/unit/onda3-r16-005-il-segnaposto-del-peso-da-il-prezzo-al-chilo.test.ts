/**
 * R16-005 (onda 3) — «Sugli alimenti confezionati il peso netto è facoltativo e il prezzo al chilo non
 * compare mai.»
 *
 * Il prezzo al chilo o al litro la scheda lo mostra già (R08-005, R18-010) quando il negozio scrive una
 * quantità netta leggibile. Ma il campo «Peso / Quantità» degli alimentari suggeriva nel segnaposto
 * «6 pezzi»: chi seguiva l'esempio scriveva una quantità da cui la scheda non ricava niente, e il prezzo
 * al chilo non compariva. Ora ogni esempio del segnaposto è un peso o un volume che la scheda legge, e
 * la lettura sta in lib/products/quantita-netta.ts, la stessa funzione che usa la scheda.
 *
 * Rendere il peso netto obbligatorio resta una scelta di Nicola (vedi il referto).
 */
import { describe, it, expect } from 'vitest';
import { CATEGORY_ATTRIBUTES } from '@/lib/category-attributes';
import { leggiQuantitaNetta, prezzoPerUnitaDiMisura } from '@/lib/products/quantita-netta';

const campoPeso = CATEGORY_ATTRIBUTES.alimentari.find((c) => c.key === 'peso');

/** Gli esempi del segnaposto: «Es. 500 g, 1 kg, 750 ml» → ['500 g', '1 kg', '750 ml']. */
function esempi(segnaposto: string | undefined): string[] {
  return String(segnaposto ?? '').replace(/^\s*es\.?\s*/i, '').split(',').map((e) => e.trim()).filter(Boolean);
}

describe('R16-005 — il segnaposto del peso insegna una quantità da cui esce il prezzo al chilo', () => {
  it('il campo c è, ha un segnaposto con degli esempi', () => {
    expect(campoPeso).toBeTruthy();
    expect(esempi(campoPeso?.placeholder).length).toBeGreaterThan(0);
  });

  it('ogni esempio è un peso o un volume che la scheda sa leggere', () => {
    for (const e of esempi(campoPeso?.placeholder)) {
      expect(leggiQuantitaNetta(e), `l esempio «${e}» non dà nessun prezzo al chilo o al litro`).not.toBeNull();
    }
  });

  it('seguendo un esempio, un vasetto a 5,90 € a confezione mostra il suo prezzo al chilo', () => {
    const primo = esempi(campoPeso?.placeholder)[0];
    const unitario = prezzoPerUnitaDiMisura(5.9, 'confezione', primo);
    expect(unitario).not.toBeNull();
    expect(unitario!.valore).toBeGreaterThan(0);
  });

  it('la lettura resta quella della scheda: «6 pezzi» non è una quantità netta, «190 g» sì', () => {
    expect(leggiQuantitaNetta('6 pezzi')).toBeNull();
    expect(leggiQuantitaNetta('190 g')).toEqual({ quantita: 190, famiglia: 'kg' });
    expect(prezzoPerUnitaDiMisura(5.9, 'confezione', '190 g')).toEqual({ valore: 31.05, unita: 'kg' });
    expect(prezzoPerUnitaDiMisura(5.9, 'kg', '190 g')).toBeNull();
  });
});
