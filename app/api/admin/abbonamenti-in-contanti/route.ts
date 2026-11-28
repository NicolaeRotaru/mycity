import { NextResponse } from 'next/server';
import { withAdminAuth } from '@/lib/api/middleware';
import { getAdminSupabase } from '@/lib/supabase/server';
import { ApiErrors } from '@/lib/api/responses';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';

/**
 * GLI ABBONAMENTI IN CONTANTI IN CORSO, PER ADMIN — 28/11/2026 (onda3 R04-006).
 *
 * Admin → Preventivi col link sapeva solo la fascia con cui una pagina è sbloccata in contanti. Il
 * canone salvato al «Sì» dell'agente (il promemoria di quanto incassare, migrazione 999) e il giorno
 * dello sblocco non si vedevano: «contanti da ritirare al primo servizio» restava uguale per sempre.
 * Qui, solo lettura: per ogni abbonamento in contanti in corso, fascia, canone e giorno dello sblocco.
 * Lo stato «incassato» non c'è ancora: va deciso con Nicola (dove si segna, chi lo segna, per quale mese).
 */
export const GET = withAdminAuth(async () => {
  const { data, error } = await getAdminSupabase()
    .from('abbonamenti_servizi')
    .select('seller_id, fascia, canone_centesimi, creato_il')
    .eq('origine', 'contanti')
    .in('stato', ['active', 'past_due'])
    .limit(1000);
  if (error) {
    // Senza la 999 la colonna `origine` non c'è: la pagina resta com'era, senza canone.
    logger.warn('[admin] abbonamenti in contanti non letti', { message: error.message });
    return ApiErrors.unavailable('Non riesco a leggere gli abbonamenti in contanti.');
  }
  const righe = ((data ?? []) as Array<{ seller_id: string; fascia: string; canone_centesimi: number | null; creato_il: string }>).map((r) => ({
    sellerId: r.seller_id,
    fascia: r.fascia,
    canoneCentesimi: typeof r.canone_centesimi === 'number' ? r.canone_centesimi : null,
    sbloccatoIl: r.creato_il,
  }));
  return NextResponse.json({ ok: true, data: righe }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
});
