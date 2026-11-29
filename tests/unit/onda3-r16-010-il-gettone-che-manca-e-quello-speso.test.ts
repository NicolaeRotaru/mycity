/**
 * R16-010 (onda 3) — «Senza il gettone anti-robot la pagina dice che il gettone "è stato rigenerato",
 * anche quando il riquadro non si è caricato.»
 *
 * La traduzione condivisa (lib/errors.ts, `traduciErroreAuth`) distingue già il gettone che manca da
 * quello speso (onda 1, R07-015). Restava /reset-password, che traduce con
 * lib/auth/errori-nuova-password.ts: lì del gettone non si sapeva niente, e quel file non può
 * importare lib/errors.ts (è lib/errors.ts che importa da lui). Le frasi e il riconoscimento ora
 * stanno in lib/auth/errori-anti-robot.ts, senza import, e lib/errors.ts le usa da lì.
 *
 * Qui anche la parte che il collaudo aveva trovato debole: il gettone SPESO deve restare «rigenerato,
 * premi di nuovo» (spostare invalid-input-response o «CAPTCHA non valido» fra i mancanti lasciava le
 * prove verdi).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { traduciErroreAuth } from '@/lib/errors';
import {
  traduciErroreAntiRobot,
  ANTI_ROBOT_NON_COMPLETATO,
  ANTI_ROBOT_SCADUTO,
} from '@/lib/auth/errori-anti-robot';

const SENZA_GETTONE = [
  'captcha verification process failed',
  'no captcha response (captcha_token) found in request',
  'captcha protection: request disallowed (no captcha_token found)',
  'captcha protection: request disallowed (missing-input-response)',
  'CAPTCHA mancante',
];

const GETTONE_SPESO = [
  'captcha protection: request disallowed (timeout-or-duplicate)',
  'captcha protection: request disallowed (invalid-input-response)',
  'CAPTCHA non valido',
  'Verifica CAPTCHA fallita',
  'turnstile token expired',
];

describe('R16-010 — gettone che manca e gettone speso, in un posto solo', () => {
  it.each(SENZA_GETTONE)('«%s»: niente di rigenerato, si ricarica la pagina', (testo) => {
    expect(traduciErroreAntiRobot(testo)).toBe(ANTI_ROBOT_NON_COMPLETATO);
    expect(ANTI_ROBOT_NON_COMPLETATO).not.toMatch(/rigenerat/i);
    expect(ANTI_ROBOT_NON_COMPLETATO).toMatch(/ricarica la pagina/i);
  });

  it.each(GETTONE_SPESO)('«%s»: il gettone c era ed è stato rifiutato, si preme di nuovo', (testo) => {
    expect(traduciErroreAntiRobot(testo)).toBe(ANTI_ROBOT_SCADUTO);
  });

  it('un errore che non parla del controllo anti-robot non è suo', () => {
    expect(traduciErroreAntiRobot('Invalid login credentials')).toBeNull();
    expect(traduciErroreAntiRobot('')).toBeNull();
    expect(traduciErroreAntiRobot(undefined)).toBeNull();
  });

  it.each([...SENZA_GETTONE, ...GETTONE_SPESO])('la traduzione condivisa dice la stessa frase per «%s»', (testo) => {
    expect(traduciErroreAuth(testo)).toBe(traduciErroreAntiRobot(testo));
  });

  it('il modulo non importa niente: lo può usare anche la traduzione di /reset-password senza fare un giro', () => {
    const sorgente = readFileSync(join(process.cwd(), 'lib/auth/errori-anti-robot.ts'), 'utf8');
    expect(sorgente).not.toMatch(/^\s*import\s/m);
    expect(sorgente).not.toMatch(/\brequire\(/);
  });
});
