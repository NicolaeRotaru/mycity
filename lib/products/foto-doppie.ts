/**
 * LE FOTO DOPPIE — 10/12/2026. Nicola: «fai le prime 5» (il terzo dei controlli utili della scheda).
 *
 * Perché esiste. Dal telefono capita di scegliere la stessa foto due volte, o di ricaricarla dopo un errore di rete:
 * la scheda finisce con due foto uguali, e il cliente che le scorre pensa a un errore del negozio. Non è un problema di
 * legge, è un problema di fiducia, e si ferma prima che la foto salga: niente da cancellare dopo.
 *
 * Come. Ogni foto ha un'impronta, calcolata dai suoi byte (SHA-256): due file identici hanno la stessa impronta anche
 * con nomi diversi. Una foto ritagliata o ricompressa è un'altra foto, e passa: qui si fermano solo le copie esatte.
 * Se il browser non sa calcolare l'impronta (pagina non sicura, browser vecchio) la foto entra senza controllo: un
 * avviso mancato non fa danno, una foto rifiutata per sbaglio sì.
 */

/** L'impronta di una foto, o null se il browser non la sa calcolare. */
export async function improntaDellaFoto(file: Blob): Promise<string | null> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle || typeof file.arrayBuffer !== 'function') return null;
    const hash = await subtle.digest('SHA-256', await file.arrayBuffer());
    return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

/**
 * Separa le foto da caricare da quelle già presenti. `giaCaricate` sono le impronte delle foto già sulla scheda; una
 * foto ripetuta nello stesso caricamento conta come doppia dalla seconda volta. Le doppie tornano per nome, per l'avviso.
 */
export async function separaLeFotoDoppie<F extends Blob & { name: string }>(
  files: readonly F[],
  giaCaricate: ReadonlySet<string>,
): Promise<{ nuove: { file: F; impronta: string | null }[]; doppie: string[] }> {
  const viste = new Set(giaCaricate);
  const nuove: { file: F; impronta: string | null }[] = [];
  const doppie: string[] = [];
  for (const file of files) {
    const impronta = await improntaDellaFoto(file);
    if (impronta && viste.has(impronta)) {
      doppie.push(file.name);
      continue;
    }
    if (impronta) viste.add(impronta);
    nuove.push({ file, impronta });
  }
  return { nuove, doppie };
}

/** L'avviso al negozio quando una o più foto c'erano già. */
export function avvisoFotoDoppie(doppie: readonly string[]): string | null {
  if (doppie.length === 0) return null;
  return doppie.length === 1
    ? `«${doppie[0]}» c'è già fra le foto: non l'abbiamo caricata due volte.`
    : `${doppie.length} foto c'erano già: non le abbiamo caricate due volte.`;
}
