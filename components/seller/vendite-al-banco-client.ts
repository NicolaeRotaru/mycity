import { supabase } from '@/lib/supabase/client';
import { tabellaNonAncoraCreata } from '@/lib/digitalizzazione/tabella-mancante';
import { giornoDiPiacenza } from '@/lib/digitalizzazione/fondamenta';

/**
 * LE VENDITE AL BANCO, LETTE E SCRITTE DAL BROWSER — 4/12/2026, notte.
 *
 * Col client della sessione del negozio: le regole di migrations/999zq dicono che legge solo le sue
 * righe, e che scrive solo righe «a_mano», per un giorno non nel futuro. Le righe della cassa le
 * scrive solo il server. Niente cancellazione: un giorno sbagliato si riscrive (anche a zero).
 * La data di aggiornamento la mette il database.
 */

export const CHIAVE_VENDITE_AL_BANCO = ['seller', 'vendite-al-banco'] as const;
/** Quanti giorni indietro mostra la pagina. */
export const GIORNI_MOSTRATI = 60;

export type RigaBanco = { giorno: string; origine: 'a_mano' | 'cassa'; totale_cents: number; scontrini: number | null };
export type VenditeAlBanco = { disponibili: boolean; righe: RigaBanco[] };

export async function leggiVenditeAlBanco(): Promise<VenditeAlBanco> {
  const { data, error } = await supabase
    .from('vendite_al_banco')
    .select('giorno, origine, totale_cents, scontrini')
    .gte('giorno', giornoDiPiacenza(GIORNI_MOSTRATI - 1))
    .order('giorno', { ascending: false })
    .limit(GIORNI_MOSTRATI * 2);
  if (error) {
    if (tabellaNonAncoraCreata(error)) return { disponibili: false, righe: [] };
    throw error;
  }
  return { disponibili: true, righe: (data ?? []) as RigaBanco[] };
}

export async function salvaVenditaAlBanco(v: { giorno: string; totaleCents: number; scontrini: number | null }): Promise<void> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Non autenticato');
  const { error } = await supabase
    .from('vendite_al_banco')
    .upsert(
      { seller_id: user.id, giorno: v.giorno, origine: 'a_mano', totale_cents: v.totaleCents, scontrini: v.scontrini },
      { onConflict: 'seller_id,giorno,origine' },
    );
  if (error) throw error;
}
