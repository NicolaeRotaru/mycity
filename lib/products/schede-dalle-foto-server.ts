import { fotoDaHostAmmesso } from '@/lib/ai/productContext';
import { resolveAiPatch, type CategoryRow, type ResolvedPatch } from '@/lib/products/aiPatch';
import type { ProductRow } from '@/lib/products/aiSnapshot';
import {
  cambiatoDalNegozio,
  FOTO_MASSIME,
  FotoDelNegozio,
  patchDallaProposta,
  propostaSenzaIlLavoroDelNegozio,
  type BozzaIniziale,
  type SchedaProposta,
} from '@/lib/products/schede-dalle-foto';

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

/**
 * COSA ENTRA DAVVERO NELLA BOZZA se Nicola preme «Approva» — collaudo del 9/12/2026.
 *
 * Un calcolo solo, usato due volte: dalla pagina di Admin per mostrarlo prima del clic, e dall'approvazione per
 * scriverlo. Così la pagina non promette una cosa e il server ne fa un'altra (col «Peso» maiuscolo la pagina diceva
 * «resta del negozio» e il server lo sovrascriveva). I passi: la proposta senza dichiarazioni e con le chiavi
 * normalizzate, poi senza i campi che il negozio ha cambiato dopo le foto, poi le stesse regole delle proposte
 * dell'assistente (`resolveAiPatch`). Prezzo e stato non escono mai, anche se un giorno `resolveAiPatch` li lasciasse
 * passare.
 */
export function cosaEntraDallaScheda(opts: {
  proposta: SchedaProposta;
  bozzaIniziale: BozzaIniziale | null;
  attuale: ProductRow;
  categorie: CategoryRow[];
}): ResolvedPatch & { tenuti: string[]; caratteristiche: Record<string, string> } {
  const { proposta, bozzaIniziale, attuale, categorie } = opts;
  const { patch, tenuti } = propostaSenzaIlLavoroDelNegozio(
    patchDallaProposta(proposta),
    cambiatoDalNegozio(bozzaIniziale, attuale as unknown as BozzaIniziale),
  );
  const esito = resolveAiPatch({
    patch,
    current: {
      attributes: (attuale.attributes as Record<string, unknown> | null) ?? null,
      category_id: attuale.category_id,
      has_variants: attuale.has_variants,
      price: attuale.price,
    },
    categories: categorie,
  });
  delete esito.update.price;
  delete esito.update.status;
  // Le caratteristiche che cambiano davvero: quelle nuove o diverse rispetto a adesso.
  const prima = ((attuale.attributes as Record<string, unknown> | null) ?? {});
  const dopo = esito.update.attributes as Record<string, unknown> | undefined;
  const caratteristiche = dopo
    ? Object.fromEntries(
        Object.entries(dopo)
          .filter(([k, v]) => JSON.stringify(prima[k] ?? null) !== JSON.stringify(v ?? null))
          .map(([k, v]) => [k, String(v ?? '')]),
      )
    : {};
  return { ...esito, tenuti, caratteristiche };
}
