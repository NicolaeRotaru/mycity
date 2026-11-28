import { describe, it, expect } from 'vitest';
import { normalizzaSocials, storeCustomizationSchema } from '@/lib/store-customization';

/**
 * onda3 R04-012 — ALTRI PERCORSI DI FACEBOOK NON DIVENTANO IL NOME DELLA PAGINA.
 *
 * Incollando «facebook.com/i», «facebook.com/browse» o «facebook.com/dyi» il sito teneva «i»,
 * «browse», «dyi» come nome della pagina, e in vetrina il pulsante Facebook portava altrove. L'elenco
 * dei percorsi di servizio non si chiude mai, quindi qui due rimedi: una classe intera esce per
 * regola (un nome di Facebook ha almeno 3 caratteri: le strade di una o due lettere sono tutte sue),
 * e altre strade note entrano nell'elenco. Resta il limite: una parola sconosciuta di tre o più
 * lettere, senza coda, sembra un nome vero.
 */
const fb = (url: string) => normalizzaSocials({ facebook: url })?.facebook;
const rifiutato = (v: string | undefined) => storeCustomizationSchema.safeParse({ socials: { facebook: v } }).success === false;

describe('onda3 R04-012 · le strade di Facebook non sono il nome della pagina', () => {
  it.each(['i', 'n', 'x', 'a', 'fb', 'gg', 'sk', '@i'])(
    'IL CASO CHE ROMPEVA — una strada di una o due lettere (facebook.com/%s) non diventa un nome',
    (p) => {
      const url = `https://www.facebook.com/${p}`;
      expect(fb(url), `«${p}» è stato salvato come nome della pagina`).toBe(url);
      expect(rifiutato(fb(url))).toBe(true);
    },
  );

  it.each([
    'browse', 'nfx', 'dating', 'pay', 'facebookpay', 'lists', 'connect', 'trending', 'ufi', 'api', 'graphql',
    'salegroups', 'safety', 'yearinreview', 'instantarticles', 'communitystandards', 'hacked', 'dyi', 'journalismproject',
  ])("IL CASO CHE ROMPEVA — facebook.com/%s resta com'è e il controllo lo ferma", (p) => {
    const url = `https://www.facebook.com/${p}`;
    expect(fb(url), `«${p}» è stato salvato come nome della pagina`).toBe(url);
    expect(rifiutato(fb(url))).toBe(true);
  });

  it('controprova: i nomi veri restano, anche i vecchi corti e quelli col trattino delle pagine senza nome', () => {
    expect(fb('https://www.facebook.com/cnn')).toBe('cnn');
    expect(fb('https://www.facebook.com/zuck')).toBe('zuck');
    expect(fb('https://www.facebook.com/panequotidiano')).toBe('panequotidiano');
    expect(fb('https://www.facebook.com/pane.quotidiano/')).toBe('pane.quotidiano');
    expect(fb('https://www.facebook.com/Pane-Quotidiano-100063123456789')).toBe('Pane-Quotidiano-100063123456789');
    // Scritto a mano (non un link) un nome corto resta com'è: la regola guarda solo i link incollati.
    expect(fb('ab')).toBe('ab');
  });
});
