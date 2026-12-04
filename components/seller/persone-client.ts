import { supabase } from '@/lib/supabase/client';
import { tabellaNonAncoraCreata } from '@/lib/digitalizzazione/tabella-mancante';
import { emailPulita, type StatoPersona } from '@/lib/digitalizzazione/persone-del-negozio';

/**
 * LE PERSONE DEL NEGOZIO, LETTE E SCRITTE DAL BROWSER — 4/12/2026, notte.
 *
 * Col client della sessione: le regole di migrations/999zq dicono che il negozio scrive solo email
 * (all'invito) e stato (dopo), e che non può collegare un account. La lettura si filtra sul negozio
 * per nome: una persona invitata da un altro negozio vede anche quella riga, e non è sua.
 * Si scrive con `.insert()`, non `.upsert()`: l'upsert prova a riscrivere seller_id ed email, che il
 * browser non può toccare, e fallirebbe sempre.
 */

export const CHIAVE_PERSONE = ['seller', 'persone-del-negozio'] as const;

export type Persona = { id: string; email: string; stato: StatoPersona; invitato_il: string; collaboratore_id: string | null };
export type PersoneDelNegozio = { disponibili: boolean; persone: Persona[] };

async function chiSono(): Promise<string> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Non autenticato');
  return user.id;
}

export async function leggiPersone(): Promise<PersoneDelNegozio> {
  const sellerId = await chiSono();
  const { data, error } = await supabase
    .from('collaboratori_del_negozio')
    .select('id, email, stato, invitato_il, collaboratore_id')
    .eq('seller_id', sellerId)
    .order('invitato_il', { ascending: true });
  if (error) {
    if (tabellaNonAncoraCreata(error)) return { disponibili: false, persone: [] };
    throw error;
  }
  return { disponibili: true, persone: (data ?? []) as Persona[] };
}

/** Lancia l'errore del database così com'è: il messaggio lo sceglie `messaggioErroreInvito`. */
export async function aggiungiPersona(email: string): Promise<void> {
  const sellerId = await chiSono();
  const { error } = await supabase.from('collaboratori_del_negozio').insert({ seller_id: sellerId, email: emailPulita(email) });
  if (error) throw error;
}

/** Archiviare, o rimettere nell'elenco un'archiviata mai entrata. Il database rifiuta il resto. */
export async function cambiaStatoPersona(id: string, stato: 'invitato' | 'archiviato'): Promise<void> {
  const { error } = await supabase.from('collaboratori_del_negozio').update({ stato }).eq('id', id);
  if (error) throw error;
}
