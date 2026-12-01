// GET /api/agente/io — «sono un agente attivo?». Serve al menu dell'account e all'accesso per portare l'agente alla
// sua pagina senza il link d'invito.
//
// 1/12/2026 — Nicola: «È veramente uno sbatti gigantesco dover ogni volta aprire un nuovo link, inviarlo. Fai in
// modo che questo link sia definitivo per quell'account […] da quel momento in poi quell'account può entrare dentro
// quella pagina quando vuole». Essere agente era già per sempre (una riga attiva in `agenti`, migrazione 865), ma
// nel sito non c'era nessuna porta per tornarci: dopo l'accesso si finiva sulla home, e il link già usato diceva
// «chiedi a Nicola un link nuovo». Qui si risponde solo sì o no, per l'account collegato: la tabella resta chiusa
// al browser. L'admin ha già il suo pannello: per lui la risposta è sempre «no».

import { NextResponse } from 'next/server';
import { withAuthRateLimit } from '@/lib/api/middleware';
import { logger } from '@/lib/logger';
import { agenteDi } from '@/lib/agenti/inviti';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = withAuthRateLimit({ name: 'agente-io', max: 600, windowMs: 60 * 60_000 }, async ({ user, profile }) => {
  let agente = false;
  if (profile?.role !== 'admin') {
    try {
      agente = (await agenteDi(user.id))?.attivo === true;
    } catch (errore) {
      // Senza risposta il menu resta com'è: nessuna voce in più, nessun errore a schermo.
      logger.warn('[agente-io] controllo non riuscito', { errore: String(errore) });
    }
  }
  return NextResponse.json({ ok: true, data: { agente } }, { headers: { 'Cache-Control': 'no-store' } });
});
