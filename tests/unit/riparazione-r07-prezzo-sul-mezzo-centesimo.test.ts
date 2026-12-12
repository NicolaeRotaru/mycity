import { describe, it, expect } from 'vitest';
import { prezzoCambiato } from '@/lib/ordini/prezzo-cambiato';
import { formatPrice } from '@/lib/format';

/**
 * 11/12/2026 — UN PREZZO SALVATO SUL MEZZO CENTESIMO DAVA L'AVVISO «1,01 € → 1,01 €».
 *
 * Carrello e cassa scrivono l'avviso con `formatPrice(prima) → formatPrice(adesso)`. Il confronto
 * contava i centesimi con `Math.round(prezzo * 100)`: 1,005 in binario vale 1,00499…, quindi 100
 * centesimi, mentre il testo lo scrive «1,01 €». Con 1,01 € di oggi il prezzo risultava cambiato e
 * l'avviso metteva la stessa cifra ai due lati della freccia. Queste prove diventano rosse se
 * l'avviso torna a uscire quando le due cifre scritte sono uguali, o se smette di uscire per un
 * cambio vero di un centesimo.
 */

describe('l avviso «il prezzo è cambiato» non scrive due cifre uguali', () => {
  it('1,005 € salvato contro 1,01 € di oggi: il testo direbbe «1,01 € → 1,01 €», nessun avviso', () => {
    // Controprova: il testo dell'avviso scriverebbe davvero la stessa cifra due volte.
    expect(formatPrice(1.005)).toBe(formatPrice(1.01));
    expect(prezzoCambiato(1.005, 1.01)).toBe(false);
  });

  it('ogni prezzo salvato sul mezzo centesimo fra 0,005 € e 50,00 €: se il testo scrive la stessa cifra, nessun avviso', () => {
    const avvisiConDueCifreUguali: string[] = [];
    for (let c = 0; c < 5000; c++) {
      const prima = (c + 0.5) / 100;
      for (const adesso of [c / 100, (c + 1) / 100]) {
        if (formatPrice(prima) === formatPrice(adesso) && prezzoCambiato(prima, adesso)) {
          avvisiConDueCifreUguali.push(`${formatPrice(prima)} → ${formatPrice(adesso)}`);
        }
      }
    }
    expect(avvisiConDueCifreUguali).toEqual([]);
  });

  it('un cambio vero si dice ancora: 1,00 € → 1,01 € e 1,01 € → 1,00 €', () => {
    expect(prezzoCambiato(1.0, 1.01)).toBe(true);
    expect(prezzoCambiato(1.01, 1.0)).toBe(true);
    expect(prezzoCambiato(1.12, 1.13)).toBe(true);
  });

  it('ogni cambio di un centesimo fra 0,01 € e 50,00 € resta visibile', () => {
    const persi: string[] = [];
    for (let c = 1; c < 5000; c++) {
      if (!prezzoCambiato(c / 100, (c + 1) / 100) || !prezzoCambiato((c + 1) / 100, c / 100)) persi.push(`${c}→${c + 1}`);
    }
    expect(persi).toEqual([]);
  });

  it('il mezzo centesimo della vetrina di prima resta fuori (1,035 € contro 1,03 €)', () => {
    expect(prezzoCambiato(1.035, 1.03)).toBe(false);
  });
});
