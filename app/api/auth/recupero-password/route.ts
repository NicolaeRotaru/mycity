import { NextResponse } from 'next/server';
import { rateLimitAsync, getClientIp } from '@/lib/rate-limit';
import { verifyTurnstileToken } from '@/lib/captcha';
import { ApiErrors, apiError } from '@/lib/api/responses';
import { jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { getAdminSupabase } from '@/lib/supabase/server';
import { sendEmail } from '@/lib/email/client';
import { env } from '@/lib/env';
import { logger } from '@/lib/logger';
import { dopoLaRisposta } from '@/lib/api/dopo-la-risposta';
import { conFilaPerRichiesta } from '@/lib/api/fila-per-richiesta';
import { emailPlausibile } from '@/lib/auth/conferma-email';
import { CODICE_RECUPERO_DA_SUPABASE } from '@/lib/auth/chiedi-link-di-recupero';
import { emailRecuperoPassword, linkDiRecupero } from '@/lib/auth/email-recupero-password';

export const runtime = 'nodejs';

/**
 * 28/11/2026 (R08-001, onda 3) — IL LINK DELLA NUOVA PASSWORD LO PREPARA IL SERVER.
 *
 * Il link che Supabase spediva da solo (`resetPasswordForEmail` dal browser, flusso PKCE) si
 * apriva soltanto nel browser che l'aveva chiesto. Qui si chiede a Supabase il `token_hash` del
 * recupero e lo si spedisce con la nostra posta verso /auth/confirm, che lo verifica sul server:
 * il link si apre da qualunque dispositivo. Perché e come: lib/auth/chiedi-link-di-recupero.ts.
 *
 * Quando questa strada non è pronta si risponde 503 `RECUPERO_DA_SUPABASE` e la pagina torna al
 * link di Supabase: i controlli di configurazione stanno PRIMA della verifica anti-robot, così il
 * gettone resta buono per quel ripiego.
 *
 * Collaudo dell'onda 3 — DUE BUCHI CHIUSI.
 *  ① Il freno per indirizzo email contava anche le richieste col gettone anti-robot falso: tre
 *    richieste con l'email della vittima, da una rete sola e senza superare il controllo, la
 *    chiudevano fuori per un quarto d'ora (429), e ripetute ogni quarto d'ora per sempre. Ora
 *    prima del controllo c'è solo il freno per rete; quello per email conta solo chi lo supera.
 *    (Chi lo supera fa partire un link vero, che arriva alla vittima: non la chiude fuori.)
 *  ② La risposta arrivava prima per un'email senza account (niente email da spedire): la
 *    differenza di tempi diceva chi è iscritto. Ora il link si prepara e si spedisce DOPO la
 *    risposta (`dopoLaRisposta`), quindi la risposta è la stessa, negli stessi tempi, che l'account
 *    ci sia o no. Il prezzo: un guasto della posta in quel momento non torna più alla pagina (che
 *    quindi non ripiega su Supabase); resta nei registri come errore.
 */

function riprovaFra(secondi: number): string {
  const minuti = Math.max(1, Math.ceil((Number.isFinite(secondi) ? secondi : 60) / 60));
  return `Hai chiesto troppi link. Riprova fra ${minuti} ${minuti === 1 ? 'minuto' : 'minuti'}.`;
}

function ripiega(motivo: string): NextResponse {
  logger.warn('[recupero-password] il link lo manda Supabase', { motivo });
  return apiError(503, 'Il link si chiede per l’altra strada.', CODICE_RECUPERO_DA_SUPABASE);
}

/** Supabase dice che l'email non ha un account: per chi chiede non cambia niente. */
function senzaAccount(errore: { status?: unknown; code?: unknown }): boolean {
  return errore.status === 404 || errore.code === 'user_not_found';
}

/** Dopo la risposta: il token_hash del recupero e la nostra email. Niente parte da Supabase. */
async function preparaESpedisciIlLink(email: string): Promise<void> {
  const { data, error } = await getAdminSupabase().auth.admin.generateLink({ type: 'recovery', email });
  if (error) {
    if (senzaAccount(error as { status?: unknown; code?: unknown })) return;
    logger.error('[recupero-password] link non generato', {
      codice: (error as { code?: unknown }).code ?? (error as { status?: unknown }).status ?? null,
    });
    return;
  }
  const tokenHash = (data as { properties?: { hashed_token?: string } } | null)?.properties?.hashed_token ?? null;
  if (!tokenHash) {
    logger.error('[recupero-password] link senza token_hash');
    return;
  }
  const posta = emailRecuperoPassword(linkDiRecupero(env.appUrl(), tokenHash));
  const inviata = await sendEmail({
    to: email,
    ...posta,
    tipo: 'transazionale',
    tags: [{ name: 'tipo', value: 'recupero-password' }],
  });
  if (!inviata.ok) {
    logger.error('[recupero-password] email del link non partita', {
      motivo: 'skipped' in inviata ? inviata.reason : inviata.error,
    });
  }
}

export const POST = conFilaPerRichiesta(async (req: Request): Promise<NextResponse> => {
  // 1) La strada è pronta? Senza posta o senza la verifica anti-robot sul server si ripiega subito.
  if (!env.resendKey() || !env.resendFrom()) return ripiega('posta non configurata');
  if (!env.turnstileSecretKey() && process.env.NODE_ENV === 'production') {
    return ripiega('anti-robot non verificabile dal server');
  }

  // 2) Prima del controllo anti-robot, solo il freno per rete: quello per email lo potrebbe
  //    consumare chiunque scriva l'email di un altro (collaudo dell'onda 3, ①).
  const ip = getClientIp(req);
  const freno = await rateLimitAsync({ key: `recupero-password:${ip}`, max: 5, windowMs: 15 * 60_000 });
  if (!freno.allowed) return ApiErrors.rateLimited(freno.retryAfterSec, riprovaFra(freno.retryAfterSec));

  let corpo: { email?: unknown; captchaToken?: unknown };
  try {
    corpo = await jsonRichiesta(req, TETTO_JSON);
  } catch {
    return ApiErrors.invalidRequest('Richiesta non leggibile');
  }
  const email = typeof corpo?.email === 'string' ? corpo.email.trim().toLowerCase() : '';
  const gettone = typeof corpo?.captchaToken === 'string' ? corpo.captchaToken : '';
  if (!emailPlausibile(email)) return ApiErrors.invalidRequest('Scrivi l’email con cui ti sei registrato.');

  // 3) Il gettone anti-robot, verificato qui: Supabase questa volta non lo vede.
  const antiRobot = await verifyTurnstileToken(gettone, ip);
  if (!antiRobot.ok) return ApiErrors.invalidRequest(antiRobot.reason);

  // 4) Il freno per indirizzo, solo per chi ha superato il controllo: è il tetto alle email che
  //    la stessa casella riceve, non un modo per chiuderla fuori.
  const frenoEmail = await rateLimitAsync({ key: `recupero-password-email:${email}`, max: 3, windowMs: 15 * 60_000 });
  if (!frenoEmail.allowed) return ApiErrors.rateLimited(frenoEmail.retryAfterSec, riprovaFra(frenoEmail.retryAfterSec));

  // 5) Link e posta dopo la risposta: stessi tempi con e senza account (collaudo dell'onda 3, ②).
  dopoLaRisposta(() => preparaESpedisciIlLink(email), 'link di recupero password');
  return NextResponse.json({ ok: true }, { status: 200 });
});
