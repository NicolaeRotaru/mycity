'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { safeInternalPath } from '@/lib/safe-redirect';
import { Mail } from 'lucide-react';
import { supabase, auth } from '@/lib/supabase/client';
import Turnstile, { type ManopolaAntiBot } from '@/components/Turnstile';
import { useTranslations } from 'next-intl';
import {
  leggiEmailDaConfermare,
  memoriaDellaScheda,
  rimandaLinkDiConferma,
  vistaDellaVerifica,
  type EsitoReinvio,
} from '@/lib/auth/conferma-email';

/**
 * 15/10/2026 (R43) — «REINVIA» ERA SEMPRE SPENTO PER CHI NE AVEVA BISOGNO.
 *
 * Con la conferma dell'email accesa, chi si e' appena iscritto non ha una
 * sessione: questa pagina cercava l'email solo li', e cosi' diceva «a la tua
 * email» con il pulsante grigio. Adesso l'email arriva dalla registrazione (o
 * dall'accesso) attraverso la memoria della scheda, e se manca la si chiede in
 * un campo. «Esci» compare solo a chi e' davvero entrato.
 * La logica sta in `lib/auth/conferma-email.ts`.
 */
const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? '';

function VerifyEmailInner() {
  const tStates = useTranslations('states');
  // #112 — Chi si stava registrando dal checkout deve poter tornare al suo
  // ordine, non alla home. Il percorso arriva dalla registrazione e passa dal
  // filtro dei percorsi interni: nessun indirizzo esterno.
  const searchParams = useSearchParams();
  const returnTo = safeInternalPath(searchParams.get('returnTo') ?? '/', '/');
  // R12-011 — Solo chi arriva dalla registrazione può avere già un account senza saperlo.
  const daRegistrazione = searchParams.get('da') === 'registrazione';
  const [emailDellaSessione, setEmailDellaSessione] = useState<string | null>(null);
  const [emailRicordata, setEmailRicordata] = useState<string | null>(null);
  const [emailScritta, setEmailScritta] = useState('');
  const [verified, setVerified] = useState<boolean>(false);
  const [resending, setResending] = useState(false);
  const [esito, setEsito] = useState<EsitoReinvio | null>(null);
  /**
   * 28/11/2026 (onda3 R08-012, cucitura B) — IL REINVIO PORTA IL GETTONE ANTI-ROBOT.
   *
   * Col CAPTCHA acceso su Supabase anche `auth.resend` vuole il gettone (lib/auth/conferma-email.ts lo
   * passa già, R23-014), ma questa pagina, l'unica che rimanda il link, non aveva il riquadro: ogni
   * reinvio sarebbe stato rifiutato. Come nell'accesso: il riquadro c'è solo se c'è la chiave, il
   * gettone vale una volta, e dopo ogni invio se ne chiede uno nuovo.
   */
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaRotto, setCaptchaRotto] = useState<string | null>(null);
  const antiBot = useRef<ManopolaAntiBot>(null);
  // 12/11/2026 (R12-017) — «Reinvia» si spegneva solo durante l'invio: chi lo
  // ripremeva subito prendeva il freno di Supabase e un messaggio rosso. Dopo un
  // invio, o dopo il freno, resta spento col conto alla rovescia.
  const [attesa, setAttesa] = useState(0);
  useEffect(() => {
    if (attesa <= 0) return;
    const t = setTimeout(() => setAttesa((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [attesa]);

  useEffect(() => {
    const ricordata = leggiEmailDaConfermare(memoriaDellaScheda());
    setEmailRicordata(ricordata);
    if (ricordata) setEmailScritta(ricordata);
    (async () => {
      const { data } = await supabase.auth.getUser();
      const u = data?.user;
      setEmailDellaSessione(u?.email ?? null);
      setVerified(!!u?.email_confirmed_at);
    })();
  }, []);

  const vista = vistaDellaVerifica({ emailDellaSessione, emailRicordata, emailScritta, inCorso: resending });

  async function resend(e?: React.FormEvent) {
    e?.preventDefault();
    if (!vista.puoReinviare || attesa > 0) return;
    if (TURNSTILE_SITE_KEY && !captchaToken) {
      setEsito({
        esito: 'errore',
        messaggio: captchaRotto
          ? 'Il controllo anti-robot non si è caricato: ricarica la pagina e riprova.'
          : 'Completa il controllo anti-robot qui sopra, poi premi di nuovo.',
      });
      return;
    }
    // Il gettone vale una volta: si prende adesso e se ne chiede subito uno nuovo per il prossimo invio.
    const gettone = captchaToken || undefined;
    if (gettone) {
      setCaptchaToken('');
      antiBot.current?.reset();
    }
    setResending(true);
    setEsito(null);
    try {
      const base = process.env.NEXT_PUBLIC_APP_URL || window.location.origin;
      const risposta = await rimandaLinkDiConferma(supabase, {
        email: vista.emailPerIlReinvio,
        base,
        returnTo,
        captchaToken: gettone,
      });
      setEsito(risposta);
      if (risposta.attesaSecondi) setAttesa(risposta.attesaSecondi);
    } catch {
      setEsito({ esito: 'errore', messaggio: 'Non siamo riusciti a mandare l’email. Riprova tra qualche minuto.' });
    } finally {
      setResending(false);
    }
  }

  const emailDaMostrare = emailDellaSessione ?? emailRicordata;
  const accediHref = returnTo !== '/' ? `/sign-in?returnTo=${encodeURIComponent(returnTo)}` : '/sign-in';

  return (
    <div className="mx-auto max-w-md p-6">
      <div className="rounded-2xl bg-white p-8 shadow-warm ring-1 ring-cream-300">
        <div className="text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-primary-50 text-primary-600">
            <Mail size={28} strokeWidth={2.2} aria-hidden />
          </div>
          <h1 className="mt-4 text-2xl font-semibold text-ink-900">
            {verified ? 'Email verificata' : 'Verifica la tua email'}
          </h1>
          {verified ? (
            <p className="mt-2 text-sm text-ink-600">
              Tutto a posto. Puoi continuare e usare l&apos;account.
            </p>
          ) : emailDaMostrare && (!daRegistrazione || emailDellaSessione) ? (
            <p className="mt-2 text-sm text-ink-600">
              Ti abbiamo inviato un link di conferma a{' '}
              <span className="font-medium text-ink-900">{emailDaMostrare}</span>.
              Cliccalo per attivare l&apos;account.
            </p>
          ) : emailDaMostrare ? (
            // 12/11/2026 (R12-011) — Diceva «Ti abbiamo inviato un link» anche a chi si
            // registrava con un'email che ha già un account: Supabase risponde «ok» per
            // non rivelare chi è iscritto, ma l'email non parte. Il testo vale per tutti e
            // due i casi, senza dire quale dei due è (nessuno scopre chi è iscritto), e
            // indica la strada a chi l'account ce l'ha già.
            <p className="mt-2 text-sm text-ink-600">
              Se <span className="font-medium text-ink-900">{emailDaMostrare}</span> è un indirizzo nuovo,
              ti abbiamo inviato un link di conferma: cliccalo per attivare l&apos;account. Se hai già un
              account con questa email non ti arriverà nulla: accedi, oppure recupera la password.
            </p>
          ) : (
            <p className="mt-2 text-sm text-ink-600">
              Se ti sei appena registrato, ti abbiamo inviato un link di conferma: cliccalo per attivare
              l&apos;account. Non lo trovi? Scrivi qui sotto la tua email e te lo rimandiamo.
            </p>
          )}
        </div>

        {!verified && (
          <form onSubmit={resend} className="mt-6 space-y-3">
            {vista.chiediEmail && (
              <div>
                <label htmlFor="verify-email-input" className="mb-1 block text-sm font-medium text-ink-700">
                  La tua email
                </label>
                <input
                  id="verify-email-input"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  value={emailScritta}
                  onChange={(e) => setEmailScritta(e.target.value)}
                  placeholder="la-tua@email.it"
                  className="w-full rounded-lg border border-cream-300 px-3 py-2 text-sm text-ink-900 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
                />
                <p className="mt-1 text-xs text-ink-500">
                  Se l&apos;avevi scritta sbagliata quando ti sei registrato, registrati di nuovo con quella giusta.
                </p>
              </div>
            )}
            {TURNSTILE_SITE_KEY && (
              <div className="flex justify-center">
                <Turnstile
                  ref={antiBot}
                  siteKey={TURNSTILE_SITE_KEY}
                  onVerify={(t) => { setCaptchaToken(t); setCaptchaRotto(null); }}
                  onExpire={() => setCaptchaToken('')}
                  onError={(motivo) => setCaptchaRotto(motivo)}
                />
              </div>
            )}
            <button
              type="submit"
              disabled={!vista.puoReinviare || attesa > 0}
              className="w-full rounded-lg bg-primary-700 px-4 py-2 text-sm font-medium text-white hover:bg-primary-800 disabled:opacity-50"
            >
              {resending
                ? tStates('sending')
                : attesa > 0
                  ? `Puoi chiederne un altro fra ${attesa} s`
                  : 'Reinvia email di verifica'}
            </button>
            {/* Collaudo K03 — la frase del freno conta insieme al bottone e, finita
                l'attesa, sparisce: prima restava «fra 55 secondi» col bottone già acceso. */}
            {esito && !(esito.esito === 'attendi' && attesa === 0) && (
              <p
                role="status"
                className={`text-center text-sm ${esito.esito === 'inviato' || esito.esito === 'attendi' ? 'text-olive-700' : 'text-rose-700'}`}
              >
                {esito.esito === 'attendi'
                  ? `Ti abbiamo già mandato un link poco fa: puoi chiederne un altro fra ${attesa} ${attesa === 1 ? 'secondo' : 'secondi'}. Intanto controlla anche lo spam.`
                  : esito.messaggio}
              </p>
            )}
            {vista.mostraEsci ? (
              <button
                type="button"
                onClick={() => auth.signOut().then(() => location.assign('/'))}
                className="w-full rounded-lg px-4 py-2 text-sm text-ink-600 hover:bg-cream-50"
              >
                Esci
              </button>
            ) : (
              <p className="text-center text-sm text-ink-600">
                Hai già un account o hai già confermato?{' '}
                <Link href={accediHref} className="font-medium text-primary-700 hover:underline">
                  Accedi
                </Link>
                {' · '}
                <Link href="/reset-password" className="font-medium text-primary-700 hover:underline">
                  Password dimenticata?
                </Link>
              </p>
            )}
          </form>
        )}

        {verified && (
          <div className="mt-6">
            <Link
              href={returnTo}
              className="block w-full rounded-lg bg-primary-700 px-4 py-2 text-center text-sm font-medium text-white hover:bg-primary-800"
            >
              {returnTo.startsWith('/checkout') ? 'Torna al tuo ordine' : 'Vai alla home'}
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={null}>
      <VerifyEmailInner />
    </Suspense>
  );
}
