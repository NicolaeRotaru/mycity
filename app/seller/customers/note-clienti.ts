import { supabase } from '@/lib/supabase/client';
import { tabellaNonAncoraCreata } from '@/lib/digitalizzazione/tabella-mancante';

/**
 * LE NOTE DEL NEGOZIO SUI SUOI CLIENTI — 4/12/2026 (migrations/999zq, `note_sui_clienti`).
 *
 * «Vuole il pane ben cotto», «paga sempre in contanti»: la voce europea «gestione dei clienti» è
 * questo, ricordarsi le persone. Il negozio legge e scrive solo le sue note, e solo su chi ha comprato
 * da lui (lo controlla il database). Finché la migrazione non è applicata la tabella non c'è: le note
 * non compaiono, e la lista si scarica lo stesso senza.
 */

export const LUNGHEZZA_MASSIMA_NOTA = 500;
export const CHIAVE_NOTE_CLIENTI = ['seller', 'note-sui-clienti'] as const;

export type NoteClienti = { disponibili: boolean; note: Record<string, string> };

export async function leggiNoteClienti(): Promise<NoteClienti> {
  const { data, error } = await supabase.from('note_sui_clienti').select('cliente_id, nota');
  if (error) {
    if (tabellaNonAncoraCreata(error)) return { disponibili: false, note: {} };
    throw error;
  }
  const note: Record<string, string> = {};
  for (const r of (data ?? []) as Array<{ cliente_id: string; nota: string | null }>) {
    if (r.nota && r.nota.trim()) note[r.cliente_id] = r.nota;
  }
  return { disponibili: true, note };
}

/**
 * Il testo che si salva: senza spazi ai lati, al massimo 500 caratteri. Vuoto vuol dire «nessuna nota».
 * Si taglia per caratteri veri e non per unità di JavaScript: un'emoji conta 2 unità ma 1 carattere,
 * e tagliarla a metà lascerebbe un pezzo che il database rifiuta o salva storto.
 */
export function notaPulita(testo: string): string {
  return Array.from(testo.trim()).slice(0, LUNGHEZZA_MASSIMA_NOTA).join('');
}

export async function salvaNotaCliente(clienteId: string, testo: string): Promise<void> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Non autenticato');
  const { error } = await supabase
    .from('note_sui_clienti')
    .upsert(
      // La data di aggiornamento la mette il database (grilletto nella migrazione 999zq).
      { seller_id: user.id, cliente_id: clienteId, nota: notaPulita(testo) },
      { onConflict: 'seller_id,cliente_id' },
    );
  if (error) throw error;
}
