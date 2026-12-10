import type { getAdminSupabase } from '@/lib/supabase/server';

/**
 * IL SITO DEL PULSANTE CONTA COME SITO DEL NEGOZIO? — settimo collaudo, 10/12/2026.
 *
 * Il pulsante «Genera il mio sito» (migrazione 999zt) mette online un sito del negozio. Il sesto giro lo contava solo
 * sulla pagina «Sito web» del negozio gratis. Le altre schermate continuavano a dire «non hai ancora un sito»:
 * - il link pubblico del preventivo;
 * - la stessa pagina per chi è abbonato;
 * - «La tua attività su 12 voci» in dashboard;
 * - il primo numero dell'Analisi.
 * Adesso tutte leggono la stessa risposta, calcolata qui, lato server.
 *
 * LA SCELTA, IN UNA RIGA SOLA. In attesa di Nicola, il sito del pulsante conta come sito del negozio dappertutto,
 * offerta su misura compresa. Se Nicola dice di no, `IL_SITO_DEL_PULSANTE_CONTA` diventa `false` e ogni schermata
 * torna a guardare solo il sito scritto dal negozio.
 *
 * Fuori da qui esce solo il sì o il no: mai l'indirizzo del sito né lo stato della corsa (il link pubblico è
 * aperto a chiunque abbia il codice).
 */
export const IL_SITO_DEL_PULSANTE_CONTA = true;

type Admin = ReturnType<typeof getAdminSupabase>;

/**
 * Il negozio ha online un sito fatto col pulsante? Conta solo se il sito c'è: la prima corsa ancora in preparazione
 * no; una corsa nuova con il sito di prima ancora online sì. Si legge solo il codice del negozio, non il sito (che
 * pesa fino a 200 KB). Una lettura caduta, o la tabella che non c'è ancora, vale «no».
 */
export async function haIlSitoDelPulsante(admin: Admin, sellerId: string): Promise<boolean> {
  if (!IL_SITO_DEL_PULSANTE_CONTA) return false;
  const r = await admin.from('siti_dal_pulsante').select('seller_id').eq('seller_id', sellerId).not('sito', 'is', null).maybeSingle();
  return !r.error && !!r.data;
}
