'use client';

import { useRef, Suspense, useEffect, useState } from 'react';
import { traduciErroreAuth } from '@/lib/errors';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Mail, ArrowRight } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { safeInternalPath } from '@/lib/safe-redirect';
import { toast } from 'sonner';
import Turnstile, { type ManopolaAntiBot } from '@/components/Turnstile';
import { useGettoneInArrivo } from '@/components/hooks/useGettoneInArrivo';
import { ANTI_ROBOT_IN_RITARDO } from '@/lib/auth/errori-anti-robot';
import { LoadingState } from '@/components/ui/LoadingState';
import { Button } from '@/components/ui/Button';
import { Input, PasswordInput } from '@/components/ui/Field';
import { AuthShell, AuthAlternatives, SellerRiderRecruit } from '@/components/ui/AuthShell';
import { trackSignedIn } from '@/lib/analytics/events';
import { indirizzoContatto } from '@/lib/contatti-pubblici';
import { avvisoAlRitornoSullAccesso, indirizzoSenzaLaSessione, type AvvisoDiAccesso } from '@/lib/auth/link-email';
import {
  esitoDellaRispostaDiAccesso,
  messaggioDellaRottaDiAccesso,
  memoriaDellaScheda,
  percorsoVerificaEmail,
  ricordaEmailDaConfermare,
} from '@/lib/auth/conferma-email';
import { chiediLinkDiRecupero, LINK_INVIATO_OVUNQUE, LINK_INVIATO_STESSO_BROWSER } from '@/lib/auth/chiedi-link-di-recupero';

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? '';
const RIQUADRO_ROTTO_ACCESSO = 'Il controllo anti-robot non si è caricato: ricarica la pagina o entra con Google.';
const RIQUADRO_ROTTO_LINK = 'Il controllo anti-robot non si è caricato: ricarica la pagina e riprova.';

// Traduzioni dei messaggi più comuni che Supabase restituisce in inglese.
// Tutto ciò che non matcha cade nel fallback generico.
/**
 * Il ripiego di QUESTA schermata, dopo la traduzione condivisa.
 *
 * Il corpo di questa funzione viveva solo qui e nessun altro poteva usarlo: registrazione
 * e cambio password chiamavano `friendlyError`, che di errori Auth non sapeva niente, e
 * si vedevano uscire l'inglese. Adesso la traduzione sta in `lib/errors.ts`, condivisa.
 *
 * Qui restano le due reti larghe — «contiene password», «contiene email» — perche' qui
 * sono giuste: su una schermata di accesso ogni errore parla di accesso. Nella funzione
 * condivisa sarebbero sbagliate, perche' lei vede ogni errore dell'applicazione.
 */
function translateAuthError(msg: string): string {
  const condivisa = traduciErroreAuth(msg);
  if (condivisa) return condivisa;
  const m = String(msg || '').toLowerCase();
  // R01-004 — «Password dimenticata?» ripremuto entro un minuto: Supabase risponde «For security
  // purposes, you can only request this after 37 seconds». Si dice coi secondi, con la frase di
  // /reset-password per la stessa richiesta (lib/auth/errori-nuova-password.ts).
  const secondi = m.match(/after (\d+) seconds?/)?.[1];
  if (secondi) {
    const n = Math.max(1, Number(secondi));
    return `Hai appena chiesto un link: puoi chiederne un altro fra ${n} ${n === 1 ? 'secondo' : 'secondi'}.`;
  }
  if (m.includes('rate limit') || m.includes('too many'))
    return 'Troppi tentativi. Riprova fra qualche minuto.';
  if (m.includes('password')) return 'Password non valida';
  if (m.includes('email')) return 'Email non valida';
  return 'Accesso non riuscito. Riprova.';
}

// Le aree riservate a un ruolo (le stesse di ROLE_PROTECTED nel portiere, lib/auth/decisione-portiere.ts)
// e la home di ciascuno, dove si atterra dopo l'accesso.
const AREA_DEL_RUOLO: Record<string, string> = { admin: '/admin', seller: '/seller', rider: '/rider' };
const HOME_DEL_RUOLO: Record<string, string> = { admin: '/admin', seller: '/seller/dashboard', rider: '/rider' };

/**
 * R23-006 — Il percorso dove si arriva davvero, non la stringa: '/rider/..', '/admin/../' e '/.'
 * portano su '/', '/%73eller/dashboard' su /seller/dashboard.
 */
function percorsoRisolto(ritorno: string): string {
  const { pathname } = new URL(ritorno, 'http://percorso.interno');
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

const SignInForm = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  /**
   * 22/8/2026 — IL GETTONE ANTI-BOT SI CONSUMA AL PRIMO TENTATIVO.
   *
   * Cloudflare lo da' valido una volta sola. Se qualcosa va storto — la
   * password sbagliata, l'email gia' presa — quel gettone e' gia' stato speso:
   * al secondo tentativo il server lo rifiuta, e il messaggio parla di anti-bot
   * su una schermata dove non c'e' niente da ripremere. La persona resta fuori
   * dal proprio account per un errore di battitura. Qui se ne chiede uno nuovo.
   */
  const antiBot = useRef<ManopolaAntiBot>(null);
  /**
   * 2/12/2026 — IL PRIMO «ACCEDI» DICEVA «COMPLETA IL CONTROLLO ANTI-BOT».
   *
   * Nicola, dal telefono: il primo tocco dava l'errore, il secondo lo faceva entrare. Il browser
   * scrive email e password da solo, e si preme «Accedi» prima che il riquadro di Cloudflare abbia
   * dato il gettone (ci mette qualche secondo). Adesso il pulsante dice «Controllo anti-robot…» e
   * l'accesso parte da solo appena il gettone arriva (lib/auth/gettone-in-arrivo.ts).
   */
  const inArrivo = useGettoneInArrivo();
  const rigeneraGettone = () => {
    setCaptchaToken('');
    inArrivo.tolto();
    antiBot.current?.reset();
  };
  const [aspettoGettone, setAspettoGettone] = useState(false);
  /** Il gettone da mandare: quello che c'è, altrimenti si aspetta che arrivi. '' = non è arrivato. */
  const gettoneDaMandare = async (): Promise<string> => {
    if (captchaToken) return captchaToken;
    setAspettoGettone(true);
    try {
      return await inArrivo.attendi();
    } finally {
      setAspettoGettone(false);
    }
  };

  // #115 — Se il controllo anti-bot non si carica (rete che blocca Cloudflare,
  // estensione che lo taglia, guasto loro), il modulo non resta bloccato per
  // sempre: si dice cosa e' successo e si lascia mandare. La verifica vera e'
  // comunque sul server, quindi non si apre nessun buco.
  const [captchaRotto, setCaptchaRotto] = useState<string | null>(null);
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnTo = safeInternalPath(searchParams.get('returnTo'), '/');
  /**
   * 15/10/2026 (R13) — L'ERRORE NELL'INDIRIZZO ADESSO SI LEGGE.
   *
   * Chi apriva il link di conferma su un altro dispositivo finiva qui con
   * `?error=callback_failed`, e la pagina leggeva solo `returnTo`: nessuna
   * parola, e la persona pensava di aver sbagliato qualcosa. Il frammento (#…)
   * il server non lo vede, quindi lo si legge qui, dopo il montaggio.
   */
  const [avviso, setAvviso] = useState<AvvisoDiAccesso | null>(null);
  // S10 (5/11/2026) — L'errore resta sotto il campo, non solo nell'avviso che
  // sparisce dopo quattro secondi.
  const [erroreAccesso, setErroreAccesso] = useState<string | undefined>();
  const erroreDelRitorno = searchParams.get('error');
  /**
   * 13/11/2026 (R21-018) — Dopo troppi tentativi la rotta dice quanto aspettare
   * (`Retry-After`): «Accedi» resta spento col conto alla rovescia fino alla
   * scadenza. Prima restava premibile e ogni tocco prendeva lo stesso 429.
   */
  const [attesa, setAttesa] = useState(0);
  /**
   * 13/11/2026 (R21-018, secondo giro) — Il conto si rifà sulla scadenza
   * (l'ora in cui il server torna ad accettare), non scalando un secondo a ogni
   * timer: con la scheda in secondo piano i timer si fermano ma l'orologio va
   * avanti, e alla ripresa «Accedi» restava spento a scadenza già passata.
   */
  const [scadenzaAttesa, setScadenzaAttesa] = useState(0);
  useEffect(() => {
    if (scadenzaAttesa <= 0) return;
    const aggiorna = () => {
      const resto = Math.max(0, Math.ceil((scadenzaAttesa - Date.now()) / 1000));
      setAttesa(resto);
      if (resto === 0) {
        // Finita l'attesa, la frase «Riprova fra 5 minuti» non è più vera.
        setErroreAccesso(undefined);
        setScadenzaAttesa(0);
      }
    };
    aggiorna();
    const t = setInterval(aggiorna, 1000);
    document.addEventListener('visibilitychange', aggiorna);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', aggiorna);
    };
  }, [scadenzaAttesa]);

  // Difesa lato client: se Supabase ha mandato l'utente qui invece che
  // su /reset-password (Site URL configurata male), intercetta il flusso
  // di recovery e redirigi alla pagina giusta — preservando l'hash con
  // il token di accesso.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.location.hash.includes('type=recovery')) {
      router.replace('/reset-password' + window.location.hash);
      return;
    }
    setAvviso(avvisoAlRitornoSullAccesso(erroreDelRitorno, window.location.hash));
    // Una sessione lasciata nel frammento non deve restare nella barra degli
    // indirizzi (e nella cronologia): l'avviso e' gia' stato letto. Nello
    // stesso colpo `error` diventa il codice che, senza frammento, dice la
    // stessa cosa: alla ricarica «email confermata» non diventa un errore.
    const pulito = indirizzoSenzaLaSessione(
      erroreDelRitorno,
      window.location.hash,
      window.location.pathname,
      window.location.search,
    );
    if (pulito !== null) window.history.replaceState(window.history.state, '', pulito);
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') router.replace('/reset-password');
    });
    return () => sub.subscription.unsubscribe();
  }, [router, erroreDelRitorno]);

  /** Chi ha l'email da confermare va dove puo' farsi rimandare il link, con l'email gia' scritta. */
  const vaiAllaVerifica = () => {
    ricordaEmailDaConfermare(memoriaDellaScheda(), email);
    router.push(percorsoVerificaEmail(returnTo));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // S10 (5/11/2026) — Senza gettone il server rifiuta sempre («CAPTCHA
    // mancante»): se il riquadro non si e' caricato non si promette «prova lo
    // stesso», si dice cosa fare.
    if (TURNSTILE_SITE_KEY && !captchaToken && captchaRotto) {
      toast.error(RIQUADRO_ROTTO_ACCESSO);
      return;
    }
    // Collaudo del 2/12 — Un invio alla volta: «Accedi» e «Password dimenticata?» spendono lo stesso
    // gettone, e il server ne accetta uno solo.
    if (attesa > 0 || isLoading || sendingReset) return;
    setErroreAccesso(undefined);
    setIsLoading(true);
    try {
      // 2/12/2026 — Senza gettone non si manda niente: si aspetta che il riquadro lo dia.
      const gettone = TURNSTILE_SITE_KEY ? await gettoneDaMandare() : captchaToken;
      if (TURNSTILE_SITE_KEY && !gettone) {
        // Si è cambiata pagina durante l'attesa: niente avvisi sulla pagina dopo.
        if (inArrivo.chiusa()) return;
        // Il riquadro si è rotto durante l'attesa: lo stesso messaggio del riquadro, non «toccalo».
        toast.error(inArrivo.rotto() ? RIQUADRO_ROTTO_ACCESSO : ANTI_ROBOT_IN_RITARDO);
        return;
      }
      /**
       * 22/8/2026 — I FRENI CONTRO CHI PROVA MILLE PASSWORD NON PROTEGGEVANO
       * NIENTE, PERCHE' L'ACCESSO NON CI PASSAVA.
       *
       * Esistono due rotte server (`/api/auth/signin` e `/api/auth/signup`),
       * un modulo che le serve e le loro prove. Dentro ci sono due freni: dieci
       * tentativi ogni cinque minuti per indirizzo di RETE, e altrettanti per
       * indirizzo EMAIL — il secondo chiude proprio il caso che il primo lascia
       * aperto, cioe' chi prova mille password su un account solo cambiando
       * rete a ogni tentativo.
       *
       * Nessuno le chiamava. Il modulo di accesso parlava direttamente con
       * Supabase dal browser: quei freni erano codice morto che dava
       * l'impressione che una difesa esistesse. Contro chi prova password a
       * raffica restava solo quello che fa Supabase dal suo lato, che qui non
       * e' configurato e da qui non si misura.
       *
       * Adesso l'accesso passa dal server, e la sessione che torna indietro
       * viene installata nel browser: da fuori non cambia niente, ma i due
       * freni sono in funzione.
       */
      const risposta = await fetch('/api/auth/signin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password, captchaToken: gettone || undefined }),
      });
      const corpo = await risposta.json().catch(() => null);
      const esito = esitoDellaRispostaDiAccesso(risposta.ok, corpo, risposta.headers?.get?.('Retry-After'));
      // 15/10/2026 (R43) — Prima questo caso finiva nel ripiego e usciva
      // «Email non valida» (il messaggio contiene la parola «email»): la
      // persona aveva la password giusta e veniva rimandata indietro.
      if (esito.tipo === 'email-da-confermare') {
        toast.info('La tua email non è ancora confermata: qui puoi farti rimandare il link.');
        vaiAllaVerifica();
        return;
      }
      if (esito.tipo === 'errore') {
        const dallaRotta = messaggioDellaRottaDiAccesso(esito);
        if (dallaRotta) {
          rigeneraGettone();
          if (esito.attesaSecondi) setScadenzaAttesa(Date.now() + esito.attesaSecondi * 1000);
          setErroreAccesso(dallaRotta);
          toast.error(dallaRotta);
          requestAnimationFrame(() => document.getElementById('signin-password')?.focus());
          return;
        }
        throw new Error(esito.messaggio);
      }
      const data = corpo as { user?: { id: string; email_confirmed_at?: string | null }; session?: { access_token: string; refresh_token: string } } | null;
      // La sessione arriva dal server: qui si installa nel browser, cosi' tutto
      // il resto del sito la vede come prima.
      if (data?.session?.access_token && data.session.refresh_token) {
        const { error: errSessione } = await supabase.auth.setSession({
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
        });
        if (errSessione) throw errSessione;
      }

      // Gate verifica email anche client-side (difesa in profondità)
      if (data?.user && !data.user.email_confirmed_at) {
        toast.error('Devi confermare la tua email prima di accedere');
        vaiAllaVerifica();
        return;
      }

      toast.success('Accesso effettuato!');
      // 30/8/2026 (R168) — Da qui si entra con email e password, e prima non lo
      // diceva: il canale restava «sconosciuto» e i due ingressi non si
      // potevano confrontare.
      if (data?.user?.id) trackSignedIn(data.user.id, 'email');
      // Senza un ritorno atterra sulla home del ruolo (seller/rider/admin) così,
      // dopo un cambio account, non resti sulla pagina del ruolo precedente.
      // R10-001 — Un ritorno (già pulito da `safeInternalPath`: un indirizzo
      // esterno diventa '/') vale per tutti i ruoli, per esempio verso /accetta-condizioni;
      // ma se il suo percorso è '/' (anche con ?query o #frammento) o sta nell'area di un
      // ALTRO ruolo, amministratore, negozio e fattorino vanno sulla home del proprio.
      let dest = returnTo;
      if (data?.user?.id) {
        try {
          const { data: prof } = await supabase
            .from('profiles').select('role').eq('id', data.user.id).single();
          const casa = prof?.role ? HOME_DEL_RUOLO[prof.role as string] : undefined;
          if (casa) {
            const percorso = percorsoRisolto(returnTo);
            // 28/11/2026 — L'amministratore che accede atterra SEMPRE sul suo pannello, anche se il ritorno
            // punta all'area negozio o fattorino. Nicola, 28/11 00:41: entrato con l'account di assistenza,
            // si è trovato il menu da venditore e «Questo è il cruscotto di un negozio» («hai reso l'admin
            // un venditore»). La regola del 26/11 (R23-005) lo lasciava lì: tolta. Nelle aree degli altri
            // ruoli l'amministratore ci entra ancora, ma solo se ci va lui, non dopo l'accesso.
            const inAreaAltrui = Object.entries(AREA_DEL_RUOLO).some(
              ([ruolo, area]) => ruolo !== prof?.role && (percorso === area || percorso.startsWith(`${area}/`)),
            );
            if (percorso === '/' || inAreaAltrui) dest = casa;
          } else if (percorsoRisolto(returnTo) === '/') {
            // 1/12/2026 — Nicola: l'agente entra nella sua pagina «quando vuole, senza dover aprire ogni volta il
            // link». Senza un ritorno chiesto, un agente attivo atterra sulla sua pagina e non sulla home.
            const io = await fetch('/api/agente/io', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null), () => null) as { data?: { agente?: boolean } } | null;
            if (io?.data?.agente === true) dest = '/agente';
          }
        } catch { /* fallback: returnTo */ }
      }
      router.push(dest);
      router.refresh();
    } catch (error) {
      rigeneraGettone();
      const messaggio = translateAuthError(error instanceof Error ? error.message : '');
      setErroreAccesso(messaggio);
      toast.error(messaggio);
      requestAnimationFrame(() => document.getElementById('signin-password')?.focus());
    } finally {
      setIsLoading(false);
    }
  };

  const handleResetPassword = async () => {
    if (!email.trim()) {
      toast.error('Inserisci la tua email per ricevere il link di reset');
      return;
    }
    // CUC-R16-010 — Senza gettone anche la richiesta del link non può riuscire: si dice prima cosa fare,
    // come per «Accedi», invece di mandarla e leggere un errore sul gettone.
    if (TURNSTILE_SITE_KEY && !captchaToken && captchaRotto) {
      toast.error(RIQUADRO_ROTTO_LINK);
      return;
    }
    if (sendingReset || isLoading) return;
    setSendingReset(true);
    // R23-013 — Col CAPTCHA acceso su Supabase anche la richiesta del link vuole il gettone; vale una
    // volta sola, quindi dopo averlo mandato se ne chiede uno nuovo per l'accesso.
    // 2/12/2026 — Se il riquadro non l'ha ancora dato, lo si aspetta come per «Accedi».
    const gettone = (TURNSTILE_SITE_KEY ? await gettoneDaMandare() : captchaToken) || undefined;
    if (TURNSTILE_SITE_KEY && !gettone) {
      setSendingReset(false);
      if (inArrivo.chiusa()) return;
      toast.error(inArrivo.rotto() ? RIQUADRO_ROTTO_LINK : ANTI_ROBOT_IN_RITARDO);
      return;
    }
    // Si toglie subito dallo stato: un «Accedi» premuto mentre la richiesta è in corso non lo rimanda.
    if (gettone) {
      setCaptchaToken('');
      inArrivo.tolto();
    }
    try {
      // R08-001 (onda 3) — Il link lo prepara il nostro server e si apre da qualunque dispositivo;
      // se quella strada non è pronta si ripiega sul link di Supabase, e lo si dice
      // (lib/auth/chiedi-link-di-recupero.ts).
      const esito = await chiediLinkDiRecupero(
        { email: email.trim(), captchaToken: gettone, origine: typeof window !== 'undefined' ? window.location.origin : undefined },
        { client: supabase },
      );
      if (esito.esito === 'rifiutato') toast.error(esito.messaggio);
      else toast.success(esito.ovunque ? LINK_INVIATO_OVUNQUE : LINK_INVIATO_STESSO_BROWSER);
    } catch (err) {
      toast.error(translateAuthError(err instanceof Error ? err.message : ''));
    } finally {
      if (gettone) rigeneraGettone();
      setSendingReset(false);
    }
  };

  // Preserva returnTo verso la registrazione (es. checkout → login → registrati).
  const signUpHref = returnTo && returnTo !== '/'
    ? `/sign-up?returnTo=${encodeURIComponent(returnTo)}`
    : '/sign-up';

  return (
    <>
      <h1 className="font-serif text-[34px] font-extrabold leading-tight text-ink-900">
        Bentornato su MyCity
      </h1>
      <p className="mt-1.5 mb-7 text-[15px] leading-relaxed text-ink-600">
        Accedi per seguire i tuoi ordini e i negozi preferiti.
      </p>
      {/* 25/11/2026 — Più account (lib/account/piu-account.ts): chi aggiunge un account lo sa. */}
      {searchParams.get('aggiungi') === '1' && (
        <p role="status" className="-mt-4 mb-6 rounded-xl border border-primary-200 bg-primary-50 p-3 text-sm text-ink-800">
          Stai aggiungendo un altro account. Quello con cui eri dentro resta salvato su questo dispositivo:
          ci torni dal menu dell’account, con «Passa a…».
        </p>
      )}

      {avviso && (
        <p
          role={avviso.tono === 'errore' ? 'alert' : 'status'}
          className={`mb-5 rounded-lg border p-3 text-sm ${
            avviso.tono === 'errore'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-olive-200 bg-olive-50 text-olive-900'
          }`}
        >
          {avviso.testo}
        </p>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          id="signin-email"
          label="Email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="la-tua@email.it"
          autoComplete="email"
          inputMode="email"
          leading={<Mail size={18} aria-hidden />}
          required
        />
        <PasswordInput
          id="signin-password"
          label="Password"
          value={password}
          onChange={(e) => { setPassword(e.target.value); setErroreAccesso(undefined); }}
          placeholder="••••••••"
          autoComplete="current-password"
          required
          error={erroreAccesso}
          labelAction={
            <button
              type="button"
              onClick={handleResetPassword}
              disabled={sendingReset || isLoading}
              // R10-003 — Era alto 16 px (solo text-xs): troppo piccolo per il pollice, e a 4 px dal
              // campo. L'area di tocco arriva a 44 px e cresce verso l'alto (-mt-3), non sopra il campo:
              // fra il bottone e il campo restano 8 px (mb-1 piu' lo spazio dell'etichetta).
              className="-mr-2 -mt-3 mb-1 inline-flex min-h-[44px] items-center px-2 text-xs text-primary-700 hover:underline disabled:opacity-50"
            >
              {sendingReset ? (aspettoGettone ? 'Controllo anti-robot…' : 'Invio…') : 'Password dimenticata?'}
            </button>
          }
        />
        {TURNSTILE_SITE_KEY && (
          <div className="flex justify-center">
            <Turnstile
              ref={antiBot}
              siteKey={TURNSTILE_SITE_KEY}
              onVerify={(t) => { setCaptchaToken(t); setCaptchaRotto(null); inArrivo.arrivato(t); }}
              onExpire={() => setCaptchaToken('')}
              onError={(motivo) => { setCaptchaRotto(motivo); inArrivo.smetti('rotto'); }}
              inArrivo={inArrivo}
            />
          </div>
        )}
        {captchaRotto && (
          <p role="alert" className="text-center text-sm text-ink-600">
            {captchaRotto} Senza questo controllo l&apos;accesso con email non può partire:
            ricarica la pagina, oppure entra con Google qui sotto. Se non funziona, scrivici a{' '}
            <a className="underline" href={`mailto:${indirizzoContatto('info')}`}>{indirizzoContatto('info')}</a>.
          </p>
        )}
        <Button type="submit" size="lg" loading={isLoading} disabled={attesa > 0 || sendingReset} iconRight={ArrowRight} fullWidth>
          {isLoading
            ? aspettoGettone ? 'Controllo anti-robot…' : 'Accesso in corso…'
            : attesa > 0
              ? `Puoi riprovare fra ${Math.floor(attesa / 60)}:${String(attesa % 60).padStart(2, '0')}`
              : 'Accedi'}
        </Button>
      </form>

      <AuthAlternatives returnTo={returnTo} />

      <p className="mt-6 text-sm text-ink-600">
        Non hai un account?{' '}
        <Link href={signUpHref} className="font-bold text-primary-700 hover:underline">
          Registrati
        </Link>
      </p>

      <SellerRiderRecruit />
    </>
  );
};

const SignIn = () => (
  <Suspense fallback={<LoadingState variant="inline" />}>
    <AuthShell back={{ href: '/', label: 'Torna alla home' }}>
      <SignInForm />
    </AuthShell>
  </Suspense>
);

export default SignIn;
