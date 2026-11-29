import type { SupabaseClient } from '@supabase/supabase-js';
import { aggiornaPianoCompleto, type OrdineSdg } from './ordine-sdg';
import { PEZZI_ORDINE, aggiornaIlPezzo, type ColonnePezzi } from './pezzi-dell-ordine';

/**
 * RACCOGLIERE QUELLO CHE L'AD HA FINITO — 29/11/2026.
 *
 * Dopo il sì del titolare l'AD scrive il piano, il sito e l'analisi (flusso 14 di n8n), e il marketplace va a
 * vedere se sono tornati. Fino al 29/11 ci andava solo quando qualcuno apriva «Ordini di SDG»: un sito finito poteva
 * aspettare ore prima di andare online. Adesso lo fanno due porte con la stessa regola: quella pagina e il lavoro
 * a orario `siti-dei-clienti`, ogni dieci minuti.
 */
export type OrdineConIPezzi = OrdineSdg & ColonnePezzi;

/** L'ordine aspetta ancora qualcosa dall'AD. */
export const aspettaLAd = (o: OrdineConIPezzi) => o.piano_completo_stato === 'in_corso' || o.sito_stato === 'in_corso' || o.analisi_stato === 'in_corso';

/** Uno dopo l'altro sullo stesso ordine: ognuno parte dall'ordine già aggiornato dal precedente. */
export async function aggiornaUnOrdine(admin: SupabaseClient, o: OrdineConIPezzi): Promise<OrdineConIPezzi> {
  let x = (await aggiornaPianoCompleto(admin, o)) as OrdineConIPezzi;
  for (const pezzo of PEZZI_ORDINE) x = await aggiornaIlPezzo(admin, x, pezzo);
  return x;
}
