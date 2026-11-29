import { NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase/server';
import { withCronAuth } from '@/lib/api/middleware';
import { chiamataDelCalendarioFerma, rispostaDelFermo } from '@/lib/cron/fermo-dei-lavori';
import { logger } from '@/lib/logger';
import { giroDeiSeiMesi } from '@/lib/account/archiviazione';

export const runtime = 'nodejs';

/**
 * IL GIRO DEI 6 MESI DELL'ARCHIVIO — 29/11/2026.
 *
 * Nicola, 29/11: «dopo 6 mesi di archivio si tolgono da soli i dati personali del titolare. Il lavoro resta,
 * senza la persona.» Ogni notte prende le attività archiviate da più di 6 mesi, mai riaperte e non ancora
 * ripulite, e toglie la persona (lib/account/archiviazione.ts → togliLaPersona). Niente deleteUser: la
 * cascata si porterebbe via il lavoro.
 *
 * Un'attività con un guasto non si segna: la notte dopo si riprova, e la risposta 500 la fa vedere al
 * sorvegliante dei lavori. Sotto il fermo dei lavori a orario come tutti gli altri.
 */
const handler = withCronAuth(async (req): Promise<NextResponse> => {
  if (chiamataDelCalendarioFerma(req)) return rispostaDelFermo();
  const admin = getAdminSupabase();

  let esito;
  try {
    esito = await giroDeiSeiMesi(admin, new Date());
  } catch (e) {
    logger.error('[cron] archivio-sei-mesi: lettura fallita', { errore: String(e) });
    return NextResponse.json({ ok: false, error: 'lettura dell\'archivio non riuscita' }, { status: 500 });
  }

  for (const g of esito.guasti) {
    logger.error('[cron] archivio-sei-mesi: persona non tolta, si riprova domani', g);
  }
  logger.info('[cron] archivio-sei-mesi', { esaminate: esito.esaminate, ripulite: esito.ripulite, guasti: esito.guasti.length });
  const ok = esito.guasti.length === 0;
  return NextResponse.json(
    { ok, esaminate: esito.esaminate, ripulite: esito.ripulite, guasti: esito.guasti.length },
    { status: ok ? 200 : 500 },
  );
});

export const GET = handler;
export const POST = handler;
