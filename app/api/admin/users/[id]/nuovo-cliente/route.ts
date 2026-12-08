import { NextResponse, type NextRequest } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase/server';
import { withAdminAuthRateLimit } from '@/lib/api/middleware';
import { ApiErrors } from '@/lib/api/responses';
import { mandaAlFlussoSeHaIlNome } from '@/lib/agenzia/nuovo-cliente-una-volta';

export const runtime = 'nodejs';

/**
 * IL NOME SCRITTO DA NICOLA FA PARTIRE LA SCHEDA CLIENTI — 07/12/2026.
 *
 * Admin → Utenti salva il nome di un negozio scrivendo direttamente nel database, e da lì il flusso n8n 16
 * non partiva mai (collaudo del 7/12). La pagina, dopo aver dato il primo nome a un negozio, chiama questa
 * rotta: il server rilegge il negozio e manda la scheda solo se ha un nome e non è già partita
 * (lib/agenzia/nuovo-cliente-una-volta.ts). Chiamarla due volte non manda due schede.
 */
async function handler(_req: NextRequest, targetId: string) {
  if (!targetId?.trim()) return ApiErrors.invalidRequest('ID utente non valido.');
  let admin;
  try { admin = getAdminSupabase(); } catch { return ApiErrors.unavailable(); }
  const esito = await mandaAlFlussoSeHaIlNome(admin, targetId);
  return NextResponse.json({ ok: true, esito });
}

export const POST = withAdminAuthRateLimit(
  { name: 'admin-nuovo-cliente', max: 60, windowMs: 60 * 60_000 },
  ({ req, params }) => handler(req, String(params.id)),
);
