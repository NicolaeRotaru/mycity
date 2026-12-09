import { fotoDaHostAmmesso } from '@/lib/ai/productContext';
import { FOTO_MASSIME, FotoDelNegozio } from '@/lib/products/schede-dalle-foto';

/**
 * LE SCHEDE DALLE FOTO, LA PARTE CHE GIRA SOLO SUL SERVER — 9/12/2026.
 *
 * Il controllo «la foto è nel nostro archivio» legge l'indirizzo del database dalle variabili del server
 * (lib/ai/productContext.ts): nel browser non c'è, e la pagina del negozio non deve portarselo dietro.
 * Le regole e i tipi comuni stanno in lib/products/schede-dalle-foto.ts.
 */

/** Quello che manda il negozio, con le foto controllate: solo indirizzi del nostro archivio. */
export const FotoDelNegozioSulServer = FotoDelNegozio.refine(
  (d) => d.foto.every((u) => fotoDaHostAmmesso(u)),
  { message: 'Le foto vanno caricate da qui.', path: ['foto'] },
);

/** Le foto di un prodotto come lista di indirizzi ammessi (la colonna `images` è una lista). */
export function fotoDelProdotto(images: unknown): string[] {
  return (Array.isArray(images) ? images : [])
    .filter((u): u is string => typeof u === 'string' && fotoDaHostAmmesso(u))
    .slice(0, FOTO_MASSIME);
}
