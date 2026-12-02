'use client';

import { VERSIONE_TESTI_LEGALI } from '@/lib/legal/versione';
import { useRef, Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ShoppingCart, Store, Bike, Gift, Mail, User, ArrowRight, type LucideIcon } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { toast } from 'sonner';
import Turnstile, { type ManopolaAntiBot } from '@/components/Turnstile';
import { useGettoneInArrivo } from '@/components/hooks/useGettoneInArrivo';
import { ANTI_ROBOT_IN_RITARDO } from '@/lib/auth/errori-anti-robot';
import { LoadingState } from '@/components/ui/LoadingState';
import { Input, PasswordInput, Checkbox } from '@/components/ui/Field';
import { Button } from '@/components/ui/Button';
import { AuthShell, AuthAlternatives } from '@/components/ui/AuthShell';
import { friendlyError } from '@/lib/errors';
import { INVITI_E_PUNTI_ACCESI } from '@/lib/funzioni-al-lancio';
import { ritornoDopoLaConferma } from '@/lib/analytics/porta-di-ingresso';
import { memoriaDellaScheda, percorsoVerificaEmail, ricordaEmailDaConfermare } from '@/lib/auth/conferma-email';
import { indirizzoContatto } from '@/lib/contatti-pubblici';
import { chiediPermessoDiIscrizione } from './azioni';
import { FRASE_FATTORINI_DI_PERSONA, PAGINA_FATTORINI } from '@/lib/fattorini-di-persona';

/**
 * #79 — Quale versione dei testi legali si sta accettando. Va tenuta allineata
 * alle costanti VERSION di app/privacy/page.tsx e app/terms/page.tsx: se i testi
 * cambiano e questa no, il verbale dice il falso.
 */


/**
 * 28/11/2026 (onda3 R07-008, R07-009) — NIENTE PIÙ MATTONELLA «RIDER».
 *
 * Decisione 1 del 26/10: il reclutamento pubblico dei fattorini è chiuso, li cerchiamo di persona
 * (lib/fattorini-di-persona.ts). La mattonella «Rider · Consegna ordini» (anche preselezionata da
 * ?role=rider) creava un account che il portiere poi teneva fuori, e la pagina dei documenti era
 * chiusa: un'iscrizione che non si poteva finire. Chi arriva con ?role=rider legge la frase e il
 * link alla pagina dei fattorini; il modulo resta per clienti e negozi.
 */
type Role = 'buyer' | 'seller';

const ROLES: { value: Role; Icon: LucideIcon; title: string; subtitle: string }[] = [
  { value: 'buyer',  Icon: ShoppingCart, title: 'Acquirente', subtitle: 'Compra dai negozi locali' },
  { value: 'seller', Icon: Store,        title: 'Venditore',  subtitle: 'Vendi i tuoi prodotti' },
];

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? '';
const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? '';

function isRole(v: string | null): v is Role {
  return v === 'buyer' || v === 'seller';
}

/**
 * 6/9/2026 — CHI VOLEVA SOLO PAGARE IL PANE DOVEVA PRIMA DICHIARARSI.
 *
 * Il modulo apriva con «Come vuoi usare MyCity?» e tre mattonelle — Acquirente,
 * Venditore, Rider — e il pulsante finale diceva «Registrati come acquirente».
 * Chi ci arriva dal carrello o dal checkout non sta scegliendo un mestiere: sta
 * finendo un ordine, e quella domanda e' un passo in piu' dentro il percorso
 * d'acquisto. La risposta e' gia' scritta nel link da cui arriva.
 *
 * Sta fuori dal componente e su una riga sola perche' in questa repo un .tsx
 * non si puo' importare in una prova (jsx: preserve): la prova rilegge QUESTA
 * riga dal sorgente e ci fa passare dentro gli indirizzi veri.
 */
function arrivaDaUnOrdine(returnTo: string): boolean {
  return /^\/(checkout|cart)(\/|\?|$)/.test(returnTo);
}

function SignUpInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // 31/10/2026 — Inviti spenti al lancio (INVITI_E_PUNTI_ACCESI). Il codice ?ref= si
  // ignora: niente «Codice applicato» (l'invito non si registrava mai: la lettura di
  // `profiles` dal browser di chi non ha un account la bloccano le regole del database),
  // niente lettura di `profiles`, niente riga in `referrals`.
  const refCode = INVITI_E_PUNTI_ACCESI ? (searchParams.get('ref')?.trim().toUpperCase() ?? null) : null;
  /**
   * #112 — Dove torna chi si registra.
   *
   * Chi arrivava al checkout come ospite, cliccava «registrati» e confermava
   * l'email, riatterrava sulla home: carrello ancora li', ma l'ordine da
   * ricominciare da capo — e la bozza del checkout, salvata nella scheda del
   * browser, persa insieme alla scheda che il client di posta apre nuova.
   * L'accesso lo faceva gia' bene (`returnTo`), la registrazione no. Il link
   * di conferma porta a /auth/callback, che accetta solo percorsi interni.
   */
  const returnTo = searchParams.get('returnTo') ?? '';
  // Dal carrello o dal checkout si sta comprando: niente scelta del ruolo.
  const dalCarrello = arrivaDaUnOrdine(returnTo);
  // Ruolo preselezionato dai link di reclutamento (/sign-up?role=seller).
  const roleParam = searchParams.get('role');
  const initialRole: Role = dalCarrello ? 'buyer' : isRole(roleParam) ? roleParam : 'buyer';
  // onda3 R07-008 — Un vecchio link «diventa rider» (/sign-up?role=rider): si dice come stanno le cose.
  const cercaDiConsegnare = !dalCarrello && roleParam === 'rider';

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [acceptTos, setAcceptTos] = useState(false);
  const [role, setRole] = useState<Role>(initialRole);
  /**
   * Google non porta il ruolo scelto (signInWithOAuth non ha `data`): handle_new_user crea sempre un
   * cliente. 20/11 (R03-020) per il venditore, che con Google diventava cliente e il negozio non
   * nasceva: a lui Google non si mostra né si consiglia. (Il fattorino, R02-009, non si iscrive più
   * dal sito: onda3 R07-008.)
   */
  const senzaGoogle = role === 'seller';
  /** Cosa si dice quando il riquadro anti-robot si rompe: il motivo di Turnstile e la strada che resta. */
  const riquadroRotto = (motivo: string) =>
    `${motivo} Senza questo controllo l'iscrizione con email non può partire: ${senzaGoogle ? `ricarica la pagina o scrivici a ${indirizzoContatto('info')}.` : 'ricarica la pagina o registrati con Google.'}`;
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
  // 2/12/2026 — Chi preme prima che il riquadro dia il gettone lo aspetta, come sull'accesso
  // (lib/auth/gettone-in-arrivo.ts): niente più «Completa il controllo anti-bot» al primo tocco.
  const inArrivo = useGettoneInArrivo();
  const rigeneraGettone = () => {
    setCaptchaToken('');
    inArrivo.tolto();
    antiBot.current?.reset();
  };

  // #115 — Se il controllo anti-bot non si carica (rete che blocca Cloudflare,
  // estensione che lo taglia, guasto loro), si dice cosa e' successo e cosa fare.
  // 13/11/2026 (R24-016) — Non si promette piu' «puoi provare lo stesso»: senza
  // gettone l'iscrizione viene rifiutata (da Supabase col CAPTCHA acceso, dalla
  // rotta del server con R24-020), ed era un giro senza uscita.
  const [captchaRotto, setCaptchaRotto] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [aspettoGettone, setAspettoGettone] = useState(false);
  /** Il motivo dell'ultimo guasto del riquadro: dopo l'attesa lo stato della pagina è quello di prima del tocco. */
  const motivoRotto = useRef('Il controllo anti-bot non ha risposto.');
  // S10 (5/11/2026) — Gli errori restano accanto al campo (con aria-invalid e
  // role=alert dal componente), non solo nell'avviso che sparisce in 4 secondi.
  const [erroreConsenso, setErroreConsenso] = useState<string | undefined>();
  const [erroreIscrizione, setErroreIscrizione] = useState<string | undefined>();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErroreIscrizione(undefined);
    if (!acceptTos) {
      const msg = 'Spunta la casella per accettare Termini e Privacy';
      setErroreConsenso(msg);
      toast.error(msg);
      requestAnimationFrame(() => document.getElementById('signup-consenso')?.focus());
      return;
    }
    if (TURNSTILE_SITE_KEY && !captchaToken && captchaRotto) {
      // Il messaggio a comparsa dice lo stesso guasto del riquadro sotto il modulo (il motivo arriva
      // da Turnstile: «non ha risposto», «non si è aperto»…), non un altro nome e un'altra causa.
      // 20/11/2026 (R03-020) — A chi ha scelto Venditore non si consiglia Google: con Google nasce un
      // account cliente (vedi sotto, vicino ad AuthAlternatives).
      toast.error(riquadroRotto(captchaRotto));
      return;
    }
    if (isLoading) return;
    setIsLoading(true);
    try {
      let gettone = captchaToken;
      if (TURNSTILE_SITE_KEY && !gettone) {
        setAspettoGettone(true);
        try {
          gettone = await inArrivo.attendi();
        } finally {
          setAspettoGettone(false);
        }
        if (!gettone) {
          // Si è cambiata pagina durante l'attesa: niente avvisi sulla pagina dopo.
          if (inArrivo.chiusa()) return;
          // Il riquadro si è rotto durante l'attesa: lo stesso messaggio del riquadro, non «toccalo».
          toast.error(inArrivo.rotto() ? riquadroRotto(motivoRotto.current) : ANTI_ROBOT_IN_RITARDO);
          return;
        }
      }
      // 27/11/2026 (R12-012) — Prima di creare l'account il server conta le iscrizioni di questa
      // rete (app/sign-up/azioni.ts): sopra la soglia si dice qui e Supabase non viene chiamato.
      // Se il server non risponde (rete, un rilascio nuovo con la scheda aperta da prima) si va
      // avanti come prima: chi vuole aggirare il freno chiama Supabase da sé, e una persona vera
      // non deve restare fuori per un guasto nostro.
      const permesso = await chiediPermessoDiIscrizione().catch(() => null);
      if (permesso && !permesso.ok) {
        setErroreIscrizione(permesso.messaggio);
        toast.error(permesso.messaggio);
        return;
      }
      /**
       * 27/8/2026 (R160) — L'INTENZIONE VIAGGIA COL LINK DI CONFERMA.
       *
       * Chi si registra qui non veniva mai contato come iscritto: la rotta di
       * ritorno decideva «registrazione o accesso?» guardando se l'account era
       * nato da meno di un minuto, e la mail si conferma dopo — a volte il
       * giorno dopo. Usciva sempre «accesso».
       *
       * Adesso il fatto lo dichiara chi lo conosce: questa pagina. Il segnale
       * sta nel percorso di ritorno, non fra i parametri che la rotta
       * riscrive, così sopravvive anche al giro da /accetta-condizioni.
       */
      const base = APP_URL || window.location.origin;
      const emailRedirectTo = ritornoDopoLaConferma(base, returnTo, 'email');
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          // #79 — L'accettazione di Termini e Informativa non veniva registrata
          // da nessuna parte: c'era la spunta nel modulo e basta. Il giorno in
          // cui qualcuno contesta una condizione — un reso, una commissione —
          // non c'e' modo di dimostrare che l'aveva accettata, ne' QUALE
          // versione del testo aveva davanti. La versione viaggia con la
          // registrazione e il server la mette a verbale al primo accesso.
          data: {
            role,
            full_name: fullName.trim() || undefined,
            versione_testi_accettati: VERSIONE_TESTI_LEGALI,
          },
          captchaToken: gettone || undefined,
          emailRedirectTo,
        },
      });
      if (error) throw error;

      // S10 (5/11/2026) — Qui l'invito si scriveva dal browser nella tabella
      // `referrals`, senza nessuna rotta a controllarlo. Dalla migrazione 186 il
      // database quella scrittura la rifiuta: era codice che non poteva più
      // riuscire. Chi riaccende gli inviti (INVITI_E_PUNTI_ACCESI) deve farlo
      // scrivere a una rotta del server, che controlla il codice prima.

      // #214 — Qui l'evento NON si emette piu'. Chi compila il modulo non e'
      // ancora iscritto: deve confermare l'email. Contandolo qui, la stessa
      // persona finiva contata due volte (qui e al rientro dal link) e chi non
      // confermava mai risultava iscritto lo stesso. La sorgente unica e' il
      // rientro da /auth/callback, dove l'iscrizione e' un fatto.
      // 12/11/2026 (R12-011) — «Registrazione completata!» anche a chi aveva già un account
      // (Supabase non lo dice, per non rivelare chi è iscritto): una frase vera in tutti e due i casi.
      toast.success('Ci siamo quasi: controlla la tua email per confermare l’indirizzo.');
      // 15/10/2026 (R43) — Con la conferma accesa qui non c'e' ancora una
      // sessione, e la pagina di verifica cercava l'email solo li': «Reinvia»
      // restava spento. L'email le arriva dalla memoria della scheda, non
      // dall'indirizzo (che finisce nei registri).
      ricordaEmailDaConfermare(memoriaDellaScheda(), email);
      // #112 — La pagina di verifica sa dove si stava andando, e lo dice.
      router.push(percorsoVerificaEmail(returnTo, { daRegistrazione: true }));
    } catch (error) {
      rigeneraGettone();
      const msg = friendlyError(error);
      setErroreIscrizione(msg);
      toast.error(msg);
    } finally {
      setIsLoading(false);
    }
  };

  const selectedRole = ROLES.find((r) => r.value === role)!;

  return (
    <>
      <h1 className="font-serif text-4xl font-extrabold leading-tight text-ink-900">
        Crea il tuo account
      </h1>
      <p className="mt-1.5 mb-7 text-base leading-relaxed text-ink-600">
        Ti serve solo per confermare l&apos;ordine — puoi pagare alla consegna.
      </p>

      {refCode && (
        <div className="mb-5 flex items-center gap-1.5 rounded-lg border border-olive-200 bg-olive-50 p-3 text-sm text-olive-900">
          <Gift size={16} strokeWidth={2.2} className="shrink-0 text-olive-600" aria-hidden />
          {/* 3/9/2026 — QUI SI PROMETTEVA «HAI €5 DI SCONTO SUL PRIMO ORDINE».
              Dall'invito, a chi è invitato, non arriva nessuno sconto: il premio
              va a chi ha invitato, e solo quando questo primo ordine viene
              consegnato (migrazione 089). Quello che l'invitato riceve davvero è
              il benvenuto che spetta a ogni nuovo acquirente: 100 punti, che
              valgono €5 di credito una volta convertiti. */}
          <span>
            <strong>Sei stato invitato!</strong> Codice <span className="font-mono font-bold">{refCode}</span> applicato.{' '}
            {role === 'buyer'
              ? <>Come nuovo acquirente ricevi <strong>100 punti di benvenuto</strong> (valgono 5 € di credito).</>
              : <>Chi ti ha invitato riceverà 5 € di credito quando riceverai il tuo primo ordine.</>}
          </span>
        </div>
      )}

      {cercaDiConsegnare && (
        <div role="status" className="mb-5 flex items-start gap-2 rounded-lg border border-cream-300 bg-cream-50 p-3 text-sm leading-relaxed text-ink-700">
          <Bike size={18} strokeWidth={2.2} className="mt-0.5 shrink-0 text-primary-700" aria-hidden />
          <span>
            {FRASE_FATTORINI_DI_PERSONA} Dal sito non ci si iscrive come fattorino:{' '}
            <Link href={PAGINA_FATTORINI} className="font-bold text-primary-700 underline">leggi come fare</Link>.
          </span>
        </div>
      )}

      {dalCarrello ? null : (
      <fieldset className="mb-5">
        <legend className="mb-2 text-sm font-medium text-ink-700">Come vuoi usare MyCity?</legend>
        <div className="grid grid-cols-2 gap-2">
          {ROLES.map((r) => (
            <button
              key={r.value}
              type="button"
              onClick={() => setRole(r.value)}
              aria-pressed={role === r.value}
              className={`rounded-xl border p-3 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-700 ${
                role === r.value
                  ? 'border-primary-500 bg-primary-50'
                  : 'border-cream-300 hover:border-primary-300'
              }`}
            >
              <r.Icon size={22} strokeWidth={2.2} className={role === r.value ? 'text-primary-700' : 'text-ink-500'} aria-hidden />
              <span className="mt-1 block text-sm font-bold text-ink-900">{r.title}</span>
              <span className="block text-xs leading-tight text-ink-500">{r.subtitle}</span>
            </button>
          ))}
        </div>
      </fieldset>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          id="signup-name"
          label="Nome e cognome"
          type="text"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          placeholder="Mario Rossi"
          autoComplete="name"
          leading={<User size={18} aria-hidden />}
        />
        <Input
          id="signup-email"
          label="Email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="la-tua@email.it"
          required
          autoComplete="email"
          inputMode="email"
          leading={<Mail size={18} aria-hidden />}
        />
        {/* 6/9/2026 — LA REGOLA DELLA PASSWORD SPARIVA ALLA PRIMA LETTERA DIGITATA.
            «Almeno 8 caratteri» stava nel grigio dentro al campo, e quel grigio
            se ne va appena si scrive: la regola spariva proprio nel momento in
            cui serviva. Chi sbagliava se ne accorgeva dall'errore, che torna in
            inglese da Supabase. `hint` resta scritto sotto al campo mentre si
            digita, ed è già collegato al campo per chi legge con la voce. */}
        <PasswordInput
          id="signup-password"
          label="Password"
          value={password}
          onChange={(e) => { setPassword(e.target.value); setErroreIscrizione(undefined); }}
          hint="Almeno 8 caratteri"
          required
          minLength={8}
          autoComplete="new-password"
        />

        <Checkbox
          id="signup-consenso"
          checked={acceptTos}
          onChange={(e) => { setAcceptTos(e.target.checked); if (e.target.checked) setErroreConsenso(undefined); }}
          error={erroreConsenso}
          label={
            <>
              Ho letto e accetto i{' '}
              <Link href="/terms" target="_blank" className="text-primary-700 underline">Termini di servizio</Link>{' '}e l&apos;
              <Link href="/privacy" target="_blank" className="text-primary-700 underline">Informativa sulla privacy</Link>.
            </>
          }
        />

        {TURNSTILE_SITE_KEY && (
          <div className="flex justify-center">
            <Turnstile
              ref={antiBot}
              siteKey={TURNSTILE_SITE_KEY}
              onVerify={(t) => { setCaptchaToken(t); setCaptchaRotto(null); inArrivo.arrivato(t); }}
              onExpire={() => setCaptchaToken('')}
              inArrivo={inArrivo}
              onError={(motivo) => { setCaptchaRotto(motivo); motivoRotto.current = motivo; inArrivo.smetti('rotto'); }}
            />
          </div>
        )}
        {captchaRotto && (
          <p role="alert" className="text-center text-sm text-ink-600">
            {captchaRotto} Senza questo controllo l&apos;iscrizione con email non può partire:
            {senzaGoogle ? ' ricarica la pagina.' : ' ricarica la pagina, oppure registrati con Google qui sotto.'} Se non funziona, scrivici a{' '}
            <a className="underline" href={`mailto:${indirizzoContatto('info')}`}>{indirizzoContatto('info')}</a>.
          </p>
        )}

        {erroreIscrizione && (
          <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
            {erroreIscrizione}
          </p>
        )}
        <Button type="submit" size="lg" loading={isLoading} iconRight={ArrowRight} fullWidth>
          {isLoading
            ? aspettoGettone ? 'Controllo anti-robot…' : 'Registrazione in corso…'
            : dalCarrello
              ? 'Crea l\'account e continua l\'ordine'
              : `Registrati come ${selectedRole.title.toLowerCase()}`}
        </Button>
      </form>

      {/* 20/11/2026 (R03-020) — Il pulsante Google non porta il ruolo scelto (signInWithOAuth non ha
          `data`): con Venditore scelto Google non si mostra, il negozio nasce da email e password.
          (La riga per il fattorino, R02-009, non serve più: dal sito non ci si iscrive come fattorino.) */}
      {role === 'seller' ? (
        <p className="mt-5 text-sm leading-relaxed text-ink-600">
          Con Google si crea un account cliente: i negozi si iscrivono con email e password.
        </p>
      ) : (
        <AuthAlternatives condizioniDalModulo={acceptTos} />
      )}

      <p className="mt-6 text-sm text-ink-600">
        Hai già un account?{' '}
        <Link href={accediHref(returnTo)} className="font-bold text-primary-700 hover:underline">Accedi</Link>
      </p>
    </>
  );
}

/**
 * S10 (5/11/2026) — «Accedi» e «Torna al login» portano con se' la strada
 * dell'ordine, come fa gia' sign-in → sign-up: dopo l'accesso si torna al
 * carrello, non in home.
 */
function accediHref(returnTo: string): string {
  return returnTo && returnTo !== '/' ? `/sign-in?returnTo=${encodeURIComponent(returnTo)}` : '/sign-in';
}

function SignUpShell() {
  const returnTo = useSearchParams().get('returnTo') ?? '';
  return (
    <AuthShell back={{ href: accediHref(returnTo), label: 'Torna al login' }}>
      <SignUpInner />
    </AuthShell>
  );
}

const SignUp = () => (
  <Suspense fallback={<LoadingState variant="inline" />}>
    <SignUpShell />
  </Suspense>
);

export default SignUp;
