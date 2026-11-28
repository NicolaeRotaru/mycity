import { NextResponse } from 'next/server';
import { authServer } from '@/lib/supabase/auth-server';
import { rateLimitAsync, getClientIp } from '@/lib/rate-limit';
import { verifyTurnstileToken } from '@/lib/captcha';
import { ApiErrors } from '@/lib/api/responses';
import { jsonRichiesta, TETTO_JSON } from '@/lib/api/corpo';
import { CODICE_EMAIL_DA_CONFERMARE, eEmailNonConfermata } from '@/lib/auth/conferma-email';
import { verbalizzaSenzaTrattenere, versioneAccettata } from '@/lib/auth/accettazione-testi';
import { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { esitoErroreDiAccesso } from '@/lib/auth/errore-di-accesso';

export const runtime = 'nodejs';

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

/** La stessa risposta per i due modi in cui Supabase dice «email non confermata». */
function rispostaEmailDaConfermare() {
  return NextResponse.json(
    {
      ok: false,
      error: {
        code: CODICE_EMAIL_DA_CONFERMARE,
        message: 'Devi confermare la tua email prima di accedere. Controlla la posta.',
      },
    },
    { status: 403 },
  );
}

/**
 * 13/11/2026 (R21-018) — L'ATTESA SI DICE IN MINUTI, NON «QUALCHE MINUTO».
 *
 * Il freno sa l'attesa al secondo (`retryAfterSec`), ma la frase era scritta
 * fissa: «Riprova tra qualche minuto». Chi riprovava dopo un minuto trovava lo
 * stesso messaggio senza capire perché. Adesso la frase dice i minuti,
 * arrotondati per eccesso (261 secondi sono «5 minuti»), su tutti e tre i rami.
 */
function riprovaFra(secondi: number): string {
  const minuti = Math.max(1, Math.ceil((Number.isFinite(secondi) ? secondi : 60) / 60));
  return `Riprova fra ${minuti} ${minuti === 1 ? 'minuto' : 'minuti'}.`;
}

/**
 * 26/11/2026 (R07-001) — IL GETTONE ANTI-ROBOT SI SPENDE UNA VOLTA SOLA.
 *
 * Un gettone Turnstile Cloudflare lo dà valido una volta: la seconda verifica
 * risponde «timeout-or-duplicate». Qui il server lo verificava e poi lo passava
 * a Supabase. Col CAPTCHA di Supabase spento Supabase lo ignora; il giorno che
 * lo si accende, Supabase lo verifica di nuovo, lo trova già speso, e ogni
 * accesso con email cade.
 *
 * Adesso il gettone lo verifica uno solo, deciso dalla configurazione:
 *  - `CAPTCHA_SU_SUPABASE_ACCESO=1` (o `true`): verifica Supabase, il server
 *    non chiama siteverify. Va impostata INSIEME al CAPTCHA acceso su Supabase,
 *    mai prima: col CAPTCHA di Supabase spento nessuno controllerebbe il gettone.
 *  - spenta (qualunque altro valore, o assente): verifica il server, come
 *    prima, e Supabase col suo CAPTCHA spento il gettone non lo guarda.
 */
function captchaVerificatoDaSupabase(): boolean {
  return /^(1|true)$/i.test((process.env.CAPTCHA_SU_SUPABASE_ACCESO ?? '').trim());
}

export async function POST(request: Request) {
  // Rate limit per IP: 10 tentativi / 5 min (anti brute-force)
  const ip = getClientIp(request);
  const rl = await rateLimitAsync({ key: `signin:${ip}`, max: 10, windowMs: 5 * 60_000 });
  if (!rl.allowed) {
    return ApiErrors.rateLimited(rl.retryAfterSec, `Troppi tentativi di accesso. ${riprovaFra(rl.retryAfterSec)}`);
  }

  let body: { email?: unknown; password?: unknown; captchaToken?: unknown };
  try {
    body = await jsonRichiesta(request, TETTO_JSON);
  } catch {
    return ApiErrors.invalidRequest('Body JSON non valido');
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const captchaToken = typeof body.captchaToken === 'string' ? body.captchaToken : '';

  if (!EMAIL_RE.test(email) || email.length > 254) {
    return ApiErrors.invalidRequest('Email non valida');
  }
  if (password.length < 6 || password.length > 200) {
    return ApiErrors.invalidRequest('Password non valida');
  }

  // Secondo limite, sull'indirizzo email invece che sull'indirizzo di rete: chi
  // prova mille password su un account solo cambiando rete a ogni tentativo
  // aggirava il limite per IP. Le due misure insieme chiudono i due casi —
  // molti account da una rete, e un account da molte reti.
  const rlEmail = await rateLimitAsync({ key: `signin-email:${email}`, max: 10, windowMs: 5 * 60_000 });
  if (!rlEmail.allowed) {
    return ApiErrors.rateLimited(rlEmail.retryAfterSec, `Troppi tentativi su questo account. ${riprovaFra(rlEmail.retryAfterSec)}`);
  }

  if (!captchaVerificatoDaSupabase()) {
    const cap = await verifyTurnstileToken(captchaToken, ip);
    if (!cap.ok) {
      return ApiErrors.invalidRequest(cap.reason);
    }
  }

  try {
    const { data, error, client } = await authServer.signIn(email, password, { captchaToken });
    if (error) {
      // Il gettone rifiutato da Supabase si dice come lo dice il server, non
      // come una password sbagliata.
      // CUC-R16-010 — Col CAPTCHA verificato da Supabase, il gettone MANCANTE torna anche lui come
      // captcha_failed: «non valido» faceva dire alla pagina «è stato rigenerato, premi di nuovo», che non
      // può riuscire. «mancante» dice di ricaricare la pagina (lib/auth/errori-anti-robot.ts).
      if (error.code === 'captcha_failed') return ApiErrors.invalidRequest(captchaToken ? 'CAPTCHA non valido' : 'CAPTCHA mancante');
      /**
       * 15/10/2026 (R43) — «PASSWORD SBAGLIATA» A CHI AVEVA SOLO L'EMAIL DA CONFERMARE.
       *
       * Qui QUALSIASI errore diventava «Email o password non corretti». Con la
       * conferma dell'email accesa, Supabase risponde «Email not confirmed» a
       * chi ha la password giusta ma non ha ancora aperto il link: quella
       * persona leggeva la colpa sbagliata, provava a cambiare password e
       * restava fuori. Supabase lo dice solo dopo aver controllato la
       * password, quindi chi tira a indovinare non scopre niente di nuovo.
       */
      if (eEmailNonConfermata(error)) return rispostaEmailDaConfermare();
      const esito = esitoErroreDiAccesso(error);
      if (esito === 'troppi_tentativi') {
        return ApiErrors.rateLimited(60, `Troppi tentativi di accesso. ${riprovaFra(60)}`);
      }
      if (esito === 'servizio_giu') {
        return ApiErrors.unavailable("Il servizio di accesso non risponde in questo momento. Riprova fra poco: la password non c'entra.");
      }
      return ApiErrors.unauthorized('Email o password non corretti');
    }

    // Gate verifica email: blocca login se non confermata
    if (data?.user && !data.user.email_confirmed_at) {
      // Logout pulito per non lasciare cookie semi-validi
      try { await client.auth.signOut(); } catch { /* noop */ }
      return rispostaEmailDaConfermare();
    }

    /**
     * 15/10/2026 (R13) — IL VERBALE ANCHE PER CHI ENTRA CON LA PASSWORD.
     *
     * Chi apriva il link di conferma su un altro dispositivo vedeva fallire il
     * ritorno, l'unico punto che metteva a verbale Termini e Informativa: poi
     * entrava da qui, e la riga non si scriveva mai. Adesso il primo accesso
     * la scrive anche da qui, con la versione che la persona aveva davanti
     * quando si e' registrata. Non blocca mai l'accesso: se il database non
     * risponde entro `TETTO_VERBALE_MS`, si entra lo stesso.
     */
    const versione = versioneAccettata(data?.user, null);
    if (data?.user?.id && versione) {
      const verbale = await verbalizzaSenzaTrattenere(getAdminSupabase, {
        utenteId: data.user.id,
        versione,
        ip,
        userAgent: request.headers.get('user-agent'),
      });
      if (verbale === 'scaduto' || verbale === 'rotto' || verbale === 'non-scritta') {
        logger.warn('[signin] accettazione dei testi non registrata', { esito: verbale });
      }
    }

    return NextResponse.json(data, { status: 200 });
  } catch {
    return ApiErrors.internal('Errore durante il login');
  }
}
