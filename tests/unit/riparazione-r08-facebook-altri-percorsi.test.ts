import { describe, it, expect } from 'vitest';
import { normalizzaSocials, storeCustomizationSchema } from '@/lib/store-customization';

/**
 * R08-015 — ALTRI PERCORSI DI FACEBOOK NON DIVENTANO IL NOME DEL PROFILO.
 *
 * Il ricontrollo del 2/12 ha trovato ancora quattro strade di Facebook di una parola, senza coda, che
 * l'elenco non conosceva: incollate nel campo, si salvavano come nome della pagina e i clienti
 * aprivano «facebook.com/news». Resta il limite scritto in lib/store-customization.ts: una parola
 * sconosciuta di tre o più lettere, senza coda, sembra un nome vero.
 */
const fb = (url: string) => normalizzaSocials({ facebook: url })?.facebook;

describe('R08-015 — le strade di Facebook trovate il 2/12', () => {
  it.each(['news', 'insights', 'page', 'weather', 'adpreferences', 'allactivity'])(
    'facebook.com/%s resta com’è ed è fermato',
    (p) => {
      for (const url of [`https://www.facebook.com/${p}`, `https://www.facebook.com/${p}/`, `facebook.com/${p}`]) {
        expect(fb(url), `${url} è diventato un nome`).toBe(url);
        expect(storeCustomizationSchema.safeParse({ socials: { facebook: fb(url) } }).success).toBe(false);
      }
    },
  );

  it('controprova — i nomi veri restano nomi, anche se cominciano come una strada', () => {
    for (const n of ['panequotidiano', 'newsbar.piacenza', 'pagellaforno', 'weatherbar']) {
      expect(fb(`https://www.facebook.com/${n}`)).toBe(n);
    }
  });
});
