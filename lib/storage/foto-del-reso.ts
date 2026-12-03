import { secchioConosciuto } from './regole-secchi';
import { SECCHIO_PUBBLICO } from './percorso-caricamento';

/**
 * DOVE VA, E COME SI GUARDA, LA FOTO ALLEGATA A UN RESO.
 *
 * 28/11/2026 (onda3 R04-002) — LA FOTO DEL PACCO ROTTO STAVA IN UN MAGAZZINO PUBBLICO.
 * Il cliente fotografa il pacco arrivato rotto, spesso con l'etichetta col suo nome e
 * l'indirizzo. La foto finiva in `products` (pubblico): chi aveva il link la vedeva senza
 * account e senza scadenza. La migrazione 500 prepara un magazzino chiuso, `returns`
 * (scrive il cliente nella cartella `<cliente>/<ordine>/`, leggono lui, il negozio di
 * quell'ordine e lo staff, con un link a scadenza).
 *
 * Il passaggio non si fa al buio: la foto va in `returns` solo quando quel magazzino ha la
 * sua regola dichiarata in `lib/storage/regole-secchi.ts` (la porta dei caricamenti rifiuta
 * un magazzino senza regola). 3/12/2026: la 500 è applicata (letto in produzione alle 01:55) e
 * la riga c'è, quindi le foto nuove vanno in `returns`. Senza la riga tutto torna com'era
 * (`products`, cartella `returns/<ordine>`). E se la riga c'è ma il magazzino nel deposito no,
 * la pagina ripiega su `products` invece di lasciare il cliente senza foto (`secchioMancante`).
 * Le foto vecchie restano in `products` con il loro indirizzo pubblico, e si vedono come prima.
 *
 * In `returns.photo_urls` per una foto privata si salva l'indirizzo «authenticated» dello
 * storage: non si apre senza permesso, sta nell'archivio di casa (`fotoDiCasa` lo accetta) e
 * dice da solo dove sta il file. Chi deve guardarla chiede un link a scadenza.
 *
 * 🟢 Puro, salvo `process.env` per l'indirizzo dell'archivio.
 */

/** Il magazzino chiuso delle foto dei resi (migrations/500). */
export const SECCHIO_DEI_RESI = 'returns';

/** Quanto dura il link per guardare una foto privata: un'ora, il tempo di decidere il reso. */
export const DURATA_LINK_FOTO_RESO = 60 * 60;

const PEZZO_PRIVATO = `/storage/v1/object/authenticated/${SECCHIO_DEI_RESI}/`;

/** Dove caricare la foto di un reso, adesso: il magazzino chiuso se ha la sua regola, se no quello di prima. */
export function secchioDelleFotoDelReso(): string {
  return secchioConosciuto(SECCHIO_DEI_RESI) ? SECCHIO_DEI_RESI : SECCHIO_PUBBLICO;
}

/**
 * La cartella, dentro quella del cliente, per le foto di quest'ordine. Nel magazzino chiuso la
 * regola vuole `<cliente>/<ordine>/…` (seconda cartella = un ordine del cliente); in `products`
 * resta `<cliente>/returns/<ordine>/…`, dove la cancellazione dell'account la va a cercare.
 */
export function cartellaDelleFotoDelReso(secchio: string, ordineId: string): string {
  return secchio === SECCHIO_DEI_RESI ? ordineId : `returns/${ordineId}`;
}

/** Il riferimento da salvare per una foto nel magazzino chiuso. */
export function riferimentoFotoPrivata(percorso: string, base = process.env.NEXT_PUBLIC_SUPABASE_URL): string {
  const radice = String(base ?? '').replace(/\/+$/, '');
  const pulito = String(percorso ?? '').replace(/^\/+/, '');
  return `${radice}${PEZZO_PRIVATO}${pulito}`;
}

/** Se l'indirizzo è una foto del magazzino chiuso, il suo percorso dentro il magazzino; se no `null`. */
export function percorsoFotoPrivata(indirizzo: unknown): string | null {
  if (typeof indirizzo !== 'string') return null;
  let url: URL;
  try {
    url = new URL(indirizzo);
  } catch {
    return null;
  }
  if (!url.pathname.startsWith(PEZZO_PRIVATO)) return null;
  let percorso: string;
  try {
    percorso = decodeURIComponent(url.pathname.slice(PEZZO_PRIVATO.length));
  } catch {
    return null;
  }
  // Niente risalite: il percorso è quello di un file dentro il magazzino, non un modo per uscirne.
  if (!percorso || percorso.split('/').some((p) => p === '' || p === '.' || p === '..')) return null;
  return percorso;
}

/** L'errore dello storage dice che il magazzino non esiste (la 500 non è ancora applicata)? */
export function secchioMancante(errore: unknown): boolean {
  const e = errore as { message?: unknown; statusCode?: unknown; error?: unknown } | null;
  const testo = `${String(e?.message ?? '')} ${String(e?.error ?? '')}`;
  return /bucket not found/i.test(testo);
}
