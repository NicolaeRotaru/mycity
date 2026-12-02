/**
 * COSA SI DICE QUANDO IL CONTROLLO ANTI-ROBOT (TURNSTILE) NON PASSA — in un posto solo, senza import.
 *
 * 28/11/2026 (onda 3, R16-010) — Le due frasi vivevano dentro `traduciErroreAuth` (lib/errors.ts).
 * /reset-password però traduce i suoi errori con `traduciErroreNuovaPassword`
 * (lib/auth/errori-nuova-password.ts), che non può importare lib/errors.ts (lib/errors.ts importa già
 * da lei: sarebbe un giro) e del gettone non sapeva niente: senza gettone la pagina diceva «Qualcosa
 * non ha funzionato. Riprova», un riprova che non può riuscire. Qui le frasi e il riconoscimento
 * stanno in un modulo che non importa niente, così tutte e due le traduzioni dicono la stessa cosa.
 *
 * Due casi, che sembrano uguali e non lo sono:
 *  - il gettone NON C'È o non si è potuto verificare (il riquadro non si è caricato, la pagina non ne
 *    ha uno, Cloudflare non risponde): niente è stato «rigenerato», bisogna ricaricare la pagina;
 *  - il gettone c'era ed è stato rifiutato (già speso, scaduto): la pagina ne chiede uno nuovo e basta
 *    premere di nuovo.
 */

export const ANTI_ROBOT_NON_COMPLETATO =
  'Il controllo anti-robot non si è potuto completare, quindi la richiesta non è partita. Ricarica la pagina e riprova.';
export const ANTI_ROBOT_SCADUTO = 'Il controllo anti-bot è scaduto: è stato rigenerato, premi di nuovo.';

/** I testi del gettone mancante o non verificabile: di Supabase Auth (GoTrue) e del nostro server (lib/captcha.ts). */
const GETTONE_MANCANTE =
  /no captcha response|captcha_token|captcha verification process failed|missing-input-response|captcha mancante/;

/** La frase per un errore del controllo anti-robot, o `null` se l'errore non parla del controllo. */
export function traduciErroreAntiRobot(messaggio: unknown): string | null {
  const m = String(messaggio ?? '').toLowerCase();
  if (!m) return null;
  if (GETTONE_MANCANTE.test(m)) return ANTI_ROBOT_NON_COMPLETATO;
  if (m.includes('captcha') || m.includes('turnstile')) return ANTI_ROBOT_SCADUTO;
  return null;
}

/**
 * 2/12/2026 — Chi preme prima che il riquadro dia il gettone adesso aspetta (lib/auth/gettone-in-arrivo.ts).
 * Questa è la frase per quando l'attesa finisce senza gettone: il riquadro chiede un tocco, oppure non ha
 * risposto in tempo. Non «completa il controllo», che fa pensare a una casella da spuntare che non c'è.
 */
export const ANTI_ROBOT_IN_RITARDO =
  'Il controllo anti-robot non ha ancora finito. Guarda il riquadro sopra il pulsante: se chiede un tocco, toccalo, poi premi di nuovo.';
