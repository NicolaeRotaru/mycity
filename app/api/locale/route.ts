import { NextResponse, type NextRequest } from 'next/server';
import { SUPPORTED_LOCALES } from '@/i18n';
import { jsonRichiesta, rispostaCorpoTroppoGrande, TETTO_JSON } from '@/lib/api/corpo';
import { ApiErrors } from '@/lib/api/responses';

export const runtime = 'nodejs';

/**
 * Setter del cookie locale.
 * POST /api/locale  body: { locale: 'it' | 'en' }
 *
 * Setta cookie NEXT_LOCALE (1 anno, HttpOnly=false perche' UI lo legge,
 * SameSite=Lax, Secure in prod).
 *
 * ⚠️ 6/9/2026 — OGGI QUESTO COOKIE NON CAMBIA LA LINGUA, E VA DETTO QUI.
 *
 * La riga sopra diceva «next-intl risolve il locale via i18n.ts leggendo questo
 * cookie»: non e' piu' vero. In `i18n.ts` il rilevamento e' spento
 * (`RILEVAMENTO_LINGUA_ATTIVO = false`) e `getRequestConfig` torna sempre
 * `DEFAULT_LOCALE`, cioe' italiano; il selettore di lingua e' fuori dal footer
 * (vedi `components/Footer.tsx`) finche' la traduzione non e' completa — oggi
 * la usano 29 file su 347. Quindi: la rotta accetta la scelta e la ricorda, e
 * la pagina resta italiana. E' meta' funzione, ed e' una scelta dichiarata:
 * la prova end-to-end `tests/e2e/10-security-and-i18n.spec.ts` la protegge e
 * diventa rossa il giorno che l'interruttore si rialza.
 *
 * Chi passa di qui ha due strade, e nessuna delle due e' un ritocco a questa
 * rotta: o si riaccende il rilevamento in `i18n.ts` (`resolveLocale` e' gia'
 * scritta) e si rimette `<LocaleSwitcher />` nel footer, o si manda in pensione
 * la coppia rotta+traduzioni. Vanno decise insieme: una lingua che si sceglie e
 * non cambia niente e' peggio di una lingua sola.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: { locale?: unknown };
  try {
    body = await jsonRichiesta(req, TETTO_JSON);
  } catch (e) {
    const troppo = rispostaCorpoTroppoGrande(e);
    if (troppo) return troppo;
    // 27/8/2026 (R016) — DUE FORME DI ERRORE NELLO STESSO SITO. Il contratto e'
    // dichiarato in lib/api/responses.ts — `{ ok: false, error: { code,
    // message } }` — «cosi' il frontend sa esattamente cosa aspettarsi». Qui si
    // rispondeva `{ error: 'stringa' }`, e chi scrive una chiamata nuova la
    // legge nel modo sbagliato: l'errore vero non arriva a schermo e l'utente
    // vede «Operazione non riuscita» senza sapere perche'.
    return ApiErrors.invalidRequest('Invalid JSON');
  }

  const locale = typeof body.locale === 'string' ? body.locale : '';
  if (!(SUPPORTED_LOCALES as readonly string[]).includes(locale)) {
    return ApiErrors.invalidRequest('Unsupported locale');
  }

  const res = NextResponse.json({ ok: true, locale });
  res.cookies.set('NEXT_LOCALE', locale, {
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    httpOnly: false,
  });
  return res;
}
