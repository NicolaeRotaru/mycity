import { NextResponse } from 'next/server';
import { rateLimitAsync, getClientIp } from '@/lib/rate-limit';
import { verifyTurnstileToken } from '@/lib/captcha';
import { ApiErrors, apiError } from '@/lib/api/responses';
import { jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { getAdminSupabase } from '@/lib/supabase/server';
import { sendEmail } from '@/lib/email/client';
import { env } from '@/lib/env';
import { logger } from '@/lib/logger';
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
 * La risposta è la stessa che l'email abbia un account o no (nessuno scopre chi è iscritto).
 * Quando questa strada non è pronta si risponde 503 `RECUPERO_DA_SUPABASE` e la pagina torna al
 * link di Supabase: i controlli di configurazione stanno PRIMA della verifica anti-robot, così il
 * gettone resta buono per quel ripiego.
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

const FATTO = () => NextResponse.json({ ok: true }, { status: 200 });

/**
 * Dopo la verifica il gettone anti-robot è speso. Se Supabase verifica anche lui i gettoni
 * (`CAPTCHA_SU_SUPABASE_ACCESO`, come in app/api/auth/signin), il ripiego col gettone già usato
 * verrebbe rifiutato come «anti-robot non valido»: allora si dice di riprovare, che è la verità.
 */
function dopoIlGettone(motivo: string): NextResponse {
  if (/^(1|true)$/i.test((process.env.CAPTCHA_SU_SUPABASE_ACCESO ?? '').trim())) {
    logger.warn('[recupero-password] link non spedito', { motivo });
    return ApiErrors.badGateway('Non siamo riusciti a mandare l’email in questo momento. Riprova fra qualche minuto.');
  }
  return ripiega(motivo);
}

export async function POST(req: Request): Promise<NextResponse> {
  // 1) La strada è pronta? Senza posta o senza la verifica anti-robot sul server si ripiega subito.
  if (!env.resendKey() || !env.resendFrom()) return ripiega('posta non configurata');
  if (!env.turnstileSecretKey() && process.env.NODE_ENV === 'production') {
    return ripiega('anti-robot non verificabile dal server');
  }

  // 2) Il freno, per rete e per indirizzo: questa rotta manda email a chi la chiede.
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

  const frenoEmail = await rateLimitAsync({ key: `recupero-password-email:${email}`, max: 3, windowMs: 15 * 60_000 });
  if (!frenoEmail.allowed) return ApiErrors.rateLimited(frenoEmail.retryAfterSec, riprovaFra(frenoEmail.retryAfterSec));

  // 3) Il gettone anti-robot, verificato qui: Supabase questa volta non lo vede.
  const antiRobot = await verifyTurnstileToken(gettone, ip);
  if (!antiRobot.ok) return ApiErrors.invalidRequest(antiRobot.reason);

  // 4) Il token_hash del recupero. Nessuna email parte da Supabase: la spediamo noi.
  let tokenHash: string | null = null;
  try {
    const { data, error } = await getAdminSupabase().auth.admin.generateLink({ type: 'recovery', email });
    if (error) {
      if (senzaAccount(error as { status?: unknown; code?: unknown })) return FATTO();
      return dopoIlGettone(`link non generato (${(error as { code?: unknown }).code ?? (error as { status?: unknown }).status ?? 'errore'})`);
    }
    tokenHash = (data as { properties?: { hashed_token?: string } } | null)?.properties?.hashed_token ?? null;
  } catch (e) {
    return dopoIlGettone(`link non generato (${e instanceof Error ? e.message : 'errore'})`);
  }
  if (!tokenHash) return dopoIlGettone('link senza token_hash');

  // 5) La nostra posta. Se non parte, la pagina chiede a Supabase.
  const posta = emailRecuperoPassword(linkDiRecupero(env.appUrl(), tokenHash));
  const inviata = await sendEmail({ to: email, ...posta, tipo: 'transazionale', tags: [{ name: 'tipo', value: 'recupero-password' }] });
  if (!inviata.ok) return dopoIlGettone('email non partita');

  return FATTO();
}
