/**
 * R02: la scheda da approvare nella chat Assistenza avvisa prima di «Applica» quando il prezzo
 * proposto è oltre la banda e il server non lo scriverebbe: stessa regola del server, stesso confine.
 */
import { describe, it, expect } from 'vitest';
import { righeDellaProposta } from '@/lib/products/prontoPerLaVendita';
import { resolveAiPatch } from '@/lib/products/aiPatch';

const prodotto = { price: 10, categorySlug: null as string | null };

describe('la scheda e il prezzo fuori banda', () => {
  it('un prezzo oltre il 30% non si promette: la scheda dice che non si applica', () => {
    const righe = righeDellaProposta({ price: 20 }, prodotto);
    const riga = righe.find((r) => r.startsWith('Prezzo'))!;
    expect(riga).toMatch(/NON si applica/);
    expect(riga).not.toMatch(/→/);
  });

  it('un prezzo dentro la banda resta «prima → dopo»', () => {
    const righe = righeDellaProposta({ price: 12 }, prodotto);
    expect(righe.find((r) => r.startsWith('Prezzo'))).toMatch(/→/);
  });

  it('la scheda e il server decidono uguale su ogni prezzo, bordi compresi', () => {
    for (const proposto of [1, 5, 6.99, 7, 7.01, 10, 12.99, 13, 13.01, 20, 100]) {
      const riga = righeDellaProposta({ price: proposto }, prodotto).find((r) => r.startsWith('Prezzo'))!;
      const { update } = resolveAiPatch({
        patch: { price: proposto },
        current: { attributes: null, category_id: null, has_variants: false, price: 10 },
        categories: [],
      });
      expect(/NON si applica/.test(riga), `prezzo ${proposto}`).toBe(!('price' in update));
    }
  });

  it('un prezzo a zero o sotto zero il server lo scarta: la scheda non scrive «→ 0,00 €»', () => {
    for (const proposto of [0, -0.01, -5]) {
      const riga = righeDellaProposta({ price: proposto }, prodotto).find((r) => r.startsWith('Prezzo'))!;
      expect(riga, `prezzo ${proposto}`).toMatch(/NON si applica/);
      expect(riga, `prezzo ${proposto}`).not.toMatch(/→/);
    }
  });

  it('anche senza un prezzo di adesso la scheda e il server decidono uguale, zero e negativi compresi', () => {
    for (const attuale of [10, null, 0]) {
      for (const proposto of [-5, -0.01, 0, 0.01, 3, 13.01]) {
        const riga = righeDellaProposta({ price: proposto }, { price: attuale, categorySlug: null }).find((r) => r.startsWith('Prezzo'))!;
        const { update } = resolveAiPatch({
          patch: { price: proposto },
          current: { attributes: null, category_id: null, has_variants: false, price: attuale },
          categories: [],
        });
        expect(/NON si applica/.test(riga), `attuale ${attuale}, proposto ${proposto}`).toBe(!('price' in update));
      }
    }
  });
});
