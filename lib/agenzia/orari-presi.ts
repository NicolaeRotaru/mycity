import { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';

/**
 * LE ORE DELLA VISITA GIÀ PRESE — 2/12/2026 (prima stava in app/preventivo/[codice]/page.tsx).
 *
 * Le ore già fissate da altre attività, da oggi in poi (preventivi_con_codice.visita_il, migrazione 999b). Le legge
 * la pagina del link per barrarle, e il server della conferma per sapere se c'è ancora un giorno libero (il giorno
 * è obbligatorio finché ce n'è uno). Se non si leggono (o manca la 999b), nessuna: tutte libere.
 * Coi servizi e con «Solo MyCity» il calendario è uno solo: la stessa ora non va a due attività.
 */
export async function orariGiaPresi(): Promise<string[]> {
  try {
    const { data, error } = await getAdminSupabase()
      .from('preventivi_con_codice')
      .select('visita_il')
      .gte('visita_il', new Date().toISOString());
    if (error) throw new Error(error.message);
    return ((data ?? []) as { visita_il: string | null }[]).map((r) => r.visita_il).filter((v): v is string => Boolean(v));
  } catch (errore) {
    logger.warn('[preventivo-codice] ore della visita già prese non lette: tutte libere', { errore: String(errore) });
    return [];
  }
}
