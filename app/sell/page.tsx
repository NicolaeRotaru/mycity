'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase/client';
import { toast } from 'sonner';
import { useProfile } from '@/components/hooks/useProfile';
import SellerApplicationForm, { type SellerApplicationData } from '@/components/SellerApplicationForm';
import DatiDelTitolare from '@/components/seller/DatiDelTitolare';
import { friendlyError } from '@/lib/errors';
import { LoadingState } from '@/components/ui/LoadingState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Button } from '@/components/ui/Button';
import { queryKeys, invalidaProfiloDiChiEntrato } from '@/lib/queries/keys';
import { X, Hourglass, Home, Mail, Pencil, Store } from 'lucide-react';
import { tipoDelProfilo } from '@/lib/agenzia/tipi-attivita';
import { cosaMancaAlNegozioPerLApprovazione, cosaMancaInDettaglio, inUnaFrase, nomeEPosizioneDaScrivere, puoChiedereUnNegozio } from '@/lib/admin/regole-approvazione';
import { esciEVaiAllAccesso } from '@/lib/auth/uscita';
import { indirizzoAccessoPerVendere, portatoreDallIndirizzo } from '@/lib/portatori';

/**
 * QUANTO CI METTIAMO A RISPONDERE A CHI CHIEDE DI VENDERE — scritto una volta sola.
 *
 * 6/9/2026 — LA STESSA PAGINA PROMETTEVA DUE TEMPI DIVERSI. Il messaggio subito
 * dopo l'invio diceva «entro 48h», il riquadro «Richiesta in valutazione» — la
 * stessa pagina, dieci righe piu' sotto — diceva «entro 48 ore lavorative».
 * Non e' la stessa promessa: 48 ore di calendario da un venerdi' sera scadono
 * di domenica, 48 ore lavorative scadono martedi'. Il negoziante che scrive
 * venerdi' e non sente nessuno lunedi' pensa che MyCity non risponda — e il
 * primo contatto con un negozio nuovo parte gia' con un dubbio.
 *
 * Due frasi scritte a mano nello stesso file si separano il giorno dopo. Qui
 * il tempo e' UNO: si cambia qui e cambiano tutti e due i punti.
 *
 * (La casa naturale sarebbe `lib/promesse-pubbliche.ts`, dove vivono le altre
 * promesse pubbliche; quel file sta fuori dal perimetro di questo lotto e il
 * trasloco resta da fare.)
 */
const TEMPO_RISPOSTA_NEGOZI = '48 ore lavorative';

const fetchProfile = async () => {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Non autenticato');
  const { data, error } = await supabase.from('profiles').select('*').eq('id', user.id).single();
  if (error) throw error;
  return { ...data, email: user.email };
};

export default function SellPage() {
  const router = useRouter();
  // 4/12/2026 — Chi ha mandato il negozio (`/sell?da=…`, lib/portatori.ts). Si legge dall'indirizzo dopo
  // l'apertura della pagina: così non serve un Suspense e il primo disegno resta uguale a quello del server.
  // Manca o non ha il formato giusto = `null`, e non si manda niente. Mai cookie né localStorage.
  const [portatore, setPortatore] = useState<string | null>(null);
  useEffect(() => { setPortatore(portatoreDallIndirizzo(window.location.search)); }, []);
  const qc = useQueryClient();
  const { isAuthenticated, isLoading: profileLoading, isSeller } = useProfile();

  const { data: profile, isLoading, isError, refetch } = useQuery({ queryKey: queryKeys.profile.me, queryFn: fetchProfile, enabled: isAuthenticated });
  // «Modifica la richiesta»: chi l'ha già mandata può correggerla finché è in attesa
  // (la rotta accetta lo stato pending). Prima il pulsante portava qui e qui non
  // c'era nessun campo da modificare.
  const [modifica, setModifica] = useState(false);

  // Se sei già seller approvato, /sell non ha senso → vai al profilo negozio
  useEffect(() => {
    if (profileLoading || !profile) return;
    if (isSeller && profile.approval_status === 'approved') {
      router.replace('/seller/profile');
    }
  }, [isSeller, profile, profileLoading, router]);

  const submit = useMutation({
    mutationFn: async (form: SellerApplicationData) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Non autenticato');

      // 25/11/2026 — La data di nascita qui non si chiede più (modulo corto, Nicola): la maggiore età
      // si dichiara nella spunta dei dati. Il freno vero resta sul database (migrazione 156) e sulla
      // rotta del titolare: la data si scrive subito dopo l'invio, sotto «Richiesta in valutazione»,
      // e senza quella lo staff non approva (lib/admin/regole-approvazione.ts).

      /**
       * 31/10/2026 (ondata 4) — LA RICHIESTA LA SCRIVE IL SERVER.
       *
       * Qui c'era un aggiornamento del profilo fatto dal browser con dentro
       * `role: 'seller'`. La guardia del database sui profili (migrazione 119)
       * non lascia a nessuno cambiarsi il ruolo da solo — giustamente — e chi si
       * era iscritto come cliente veniva respinto dopo aver compilato tutto il
       * modulo. Adesso decide e scrive /api/seller/apply, che controlla anche
       * chi può chiedere (un negozio sospeso no).
       */
      const risposta = await fetch('/api/seller/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Il portatore viaggia col modulo; il server lo rivaluta e lo salva a parte, solo la prima volta.
        body: JSON.stringify(portatore ? { ...form, portatore } : form),
      });
      if (!risposta.ok) {
        const corpo = (await risposta.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(corpo?.error?.message ?? 'Non è stato possibile inviare la richiesta. Riprova fra un momento.');
      }
    },
    onSuccess: async () => {
      setModifica(false);
      // 07/12/2026 — Nicola: «ed è già attivo». Dopo l'invio si entra nel pannello a preparare negozio e prodotti;
      // ai clienti il negozio si mostra dopo l'approvazione, come prima.
      toast.success('Fatto: il tuo negozio è attivo. Preparalo dal pannello: i clienti lo vedono quando lo approviamo.');
      // Si entra col profilo già riletto: chi era cliente non vede per un attimo «questo account è di un altro tipo».
      await qc.invalidateQueries({ queryKey: queryKeys.profile.all });
      router.push('/seller/dashboard');
    },
    onError: (err: unknown) => toast.error(friendlyError(err)),
  });

  if (profileLoading || isLoading) {
    return <LoadingState />;
  }

  if (!isAuthenticated) {
    return (
      <div className="container mx-auto p-8 max-w-md text-center bg-white rounded-2xl mt-8">
        <h1 className="text-2xl font-bold mb-2">Diventa venditore</h1>
        <p className="text-ink-600 mb-6">Serve un account per inviare la richiesta.</p>
        <Button href={indirizzoAccessoPerVendere(portatore)} size="lg">Accedi o registrati</Button>
      </div>
    );
  }

  // 11/12/2026 — Se il profilo non si legge non si sa chi sei: il modulo vuoto sarebbe quello di chi non ha mai
  // chiesto niente, e rimandarlo sovrascriverebbe una richiesta già fatta. Si dice, con «Riprova».
  if (isError && !profile) {
    return (
      <div className="container mx-auto p-6 max-w-2xl">
        <ErrorState
          title="Non riesco a leggere il tuo profilo"
          description="Non vuol dire che la richiesta non ci sia: vuol dire che non l'ho potuta guardare. Riprova fra un momento."
          retry={() => refetch()}
        />
      </div>
    );
  }

  // STATO: account con un altro ruolo (amministratore, fattorino). 3/12/2026 — Nicola, entrato col suo
  // account da amministratore, ha compilato tutto il modulo e solo all'invio ha letto «Questo account ha
  // già un altro ruolo». La regola è la stessa della rotta: si dice prima, con la via d'uscita.
  if (profile && !puoChiedereUnNegozio(profile.role)) {
    return (
      <div className="container mx-auto p-6 max-w-2xl">
        <AltroRuoloNotice email={profile.email ?? null} ruolo={profile.role ?? null} portatore={portatore} />
      </div>
    );
  }

  // STATO: già in attesa di approvazione.
  // Ondata 10 — «pending» da solo non basta: la funzione del database che crea
  // il profilo fa nascere OGNI profilo in 'pending', anche chi non ha mai
  // mandato niente. La richiesta vera è quella con approval_requested_at
  // (lo scrive l'invio del modulo qui sotto): senza, si mostra il modulo.
  if (profile?.approval_status === 'pending' && profile?.role === 'seller' && profile?.approval_requested_at && !modifica) {
    return (
      <div className="container mx-auto p-6 max-w-2xl">
        <PendingNotice
          requestedAt={profile.approval_requested_at}
          onModifica={() => setModifica(true)}
          manca={cosaMancaAlNegozioPerLApprovazione(profile)}
          dettaglio={cosaMancaInDettaglio(profile)}
        />
        {/* 25/11/2026 — Il modulo corto non chiede chi firma: lo si chiede qui, subito dopo l'invio.
            Senza questi dati lo staff non approva (lib/admin/regole-approvazione.ts). */}
        <div className="mt-4">
          <DatiDelTitolare
            iniziali={{
              legalFirstName:     profile.legal_first_name     ?? '',
              legalLastName:      profile.legal_last_name      ?? '',
              legalFiscalCode:    profile.legal_fiscal_code    ?? '',
              legalBirthDate:     profile.legal_birth_date     ?? '',
              legalResidenceAddr: profile.legal_residence_addr ?? '',
              legalResidenceCity: profile.legal_residence_city ?? '',
              legalResidenceZip:  profile.legal_residence_zip  ?? '',
            }}
            quandoSalvati={() => invalidaProfiloDiChiEntrato(qc)}
          />
        </div>
      </div>
    );
  }

  // STATO: negozio sospeso. La sospensione la toglie lo staff: il modulo qui
  // non si mostra, perché rimandarlo riportava il negozio «in attesa» e lo
  // rimetteva nella coda delle richieste nuove (il server ora lo rifiuta).
  if (profile?.approval_status === 'suspended') {
    return (
      <div className="container mx-auto p-6 max-w-2xl">
        <SuspendedNotice />
      </div>
    );
  }

  // STATO: richiesta rifiutata in passato — può ripresentare
  const wasRejected = profile?.approval_status === 'rejected';

  return (
    <div className="container mx-auto p-4 sm:p-6 max-w-3xl">
      {wasRejected && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 mb-6">
          <h2 className="font-bold text-rose-900 mb-1 flex items-center gap-2"><X size={20} className="text-rose-600 shrink-0" aria-hidden /> Richiesta precedente non approvata</h2>
          {profile.rejection_reason && (
            <p className="text-sm text-rose-800">Motivo: {profile.rejection_reason}</p>
          )}
          <p className="text-sm text-rose-700 mt-1">Correggi i dati indicati e invia nuovamente.</p>
        </div>
      )}

      <SellerApplicationForm
        defaultValues={{
          // 22/11/2026 — Il tipo di attività: chi corregge la richiesta ritrova quello scelto.
          // 07/12/2026 — Solo se l'aveva scelto: un tipo mai detto non diventa «negozio».
          businessType:       profile?.business_type ? tipoDelProfilo(profile.business_type) : undefined,
          businessTypeDetail: profile?.business_type_detail ?? '',
          // 25/11/2026 — Solo i cinque dati che restano nel modulo corto: il resto si scrive dal Profilo.
          storeName:         profile?.store_name ?? '',
          businessVatNumber: profile?.business_vat_number ?? '',
          contactPhone:      profile?.phone ?? '',
          storeAddress:      profile?.store_address ?? '',
          storeLat:          profile?.store_lat ?? undefined,
          storeLng:          profile?.store_lng ?? undefined,
        }}
        emailAccesso={profile?.email ?? null}
        // 07/12/2026 — Chi corregge la richiesta viene a scrivere i dati: la parte facoltativa si apre già.
        datiApertiAllInizio={modifica}
        onSubmit={(data) => submit.mutate(data)}
        isLoading={submit.isPending}
      />
    </div>
  );
}

const NOMI_DEI_RUOLI: Record<string, string> = { admin: 'da amministratore', rider: 'da fattorino' };

function AltroRuoloNotice({ email, ruolo, portatore }: { email: string | null; ruolo: string | null; portatore: string | null }) {
  const router = useRouter();
  const [uscendo, setUscendo] = useState(false);
  const nome = (ruolo && NOMI_DEI_RUOLI[ruolo]) ?? 'con un altro ruolo';
  return (
    <div className="bg-white border-2 border-secondary-200 rounded-2xl p-8 text-center">
      <h1 className="text-2xl font-extrabold text-ink-900 mb-2">Con questo account non si apre un negozio</h1>
      <p className="text-ink-600 mb-2">
        Sei entrato{email ? <> come <strong>{email}</strong></> : null}, che su MyCity è un account {nome}.
      </p>
      <p className="text-ink-600 mb-6">
        Un negozio ha bisogno di un account suo, con un&apos;altra email. Esci e registralo da capo.
      </p>
      <Button
        size="lg"
        loading={uscendo}
        onClick={async () => {
          setUscendo(true);
          try {
            await esciEVaiAllAccesso(router, { verso: indirizzoAccessoPerVendere(portatore, 'sign-up') });
          } catch {
            setUscendo(false);
            toast.error('Uscita non riuscita. Riprova.');
          }
        }}
      >
        Esci e registra il negozio
      </Button>
      {/* 11/12/2026 — Consiglio da collaudatore: a chi usa il sito davvero non serve, resta solo in sviluppo. */}
      {process.env.NODE_ENV !== 'production' && (
        <p className="text-sm text-ink-500 mt-4">
          Per una prova puoi anche aprire questa pagina in una finestra in incognito, senza uscire da qui.
        </p>
      )}
    </div>
  );
}

function SuspendedNotice() {
  return (
    <div className="bg-white border-2 border-secondary-200 rounded-2xl p-8 text-center">
      <h1 className="text-2xl font-extrabold text-ink-900 mb-2">Il tuo negozio è sospeso</h1>
      <p className="text-ink-600 mb-6">
        Non serve rimandare la richiesta: per capire il motivo e riattivare il negozio scrivi all&apos;assistenza.
      </p>
      <Button href="/contact" size="lg">Scrivi all&apos;assistenza</Button>
    </div>
  );
}

function PendingNotice({ requestedAt, onModifica, manca, dettaglio }: { requestedAt: string | null; onModifica: () => void; manca: string[]; dettaglio: ReturnType<typeof cosaMancaInDettaglio> }) {
  // 2/12/2026 — Prima: «Ultimo passo: i dati di chi firma». Al titolare entrato dal link del preventivo manca
  // anche la partita IVA, che l'approvazione pretende per prima: scritti i dati di chi firma, la riga spariva
  // e Nicola leggeva «manca la partita IVA». L'elenco viene dalla stessa regola di chi approva.
  const mancaChiFirma = dettaglio.chiFirma.length > 0;
  // Una partita IVA scritta ma che non torna (dal modulo /sell) si corregge da «Modifica la richiesta»: «Dati del
  // negozio» la scrive una volta sola e risponderebbe «c'è già» (collaudo del 2/12).
  const mancaPartitaIva = dettaglio.partitaIva === 'manca';
  const partitaIvaDaCorreggere = dettaglio.partitaIva === 'non-valida';
  return (
    <div className="bg-white border-2 border-accent-200 rounded-2xl p-8 text-center">
      <div className="w-20 h-20 mx-auto rounded-2xl bg-accent-100 flex items-center justify-center mb-4">
        <Hourglass size={32} className="text-accent-500" aria-hidden />
      </div>
      <h1 className="text-2xl font-extrabold text-ink-900 mb-2">Richiesta in valutazione</h1>
      <p className="text-ink-600 mb-4 max-w-md mx-auto">
        Abbiamo ricevuto la tua candidatura come venditore. Il nostro team la sta valutando.
        {requestedAt && (
          <> Inviata il <strong>{new Date(requestedAt).toLocaleDateString('it', { day: 'numeric', month: 'long', year: 'numeric' })}</strong>.</>
        )}
      </p>
      <p className="text-sm text-ink-500 mb-6">
        {/* Con «ci manca…» qui sotto, la richiesta non si approva ancora: la promessa parte da quando i dati ci sono. */}
        {manca.length > 0 ? (
          <>Completa quello che manca e ti rispondiamo entro <strong>{TEMPO_RISPOSTA_NEGOZI}</strong>, via email e con una notifica in piattaforma.</>
        ) : (
          <>Ti contatteremo entro <strong>{TEMPO_RISPOSTA_NEGOZI}</strong> via email e con una notifica in piattaforma.</>
        )}
        {/* 11/12/2026 — Il negozio è già attivo (Nicola, 7/12): intanto prepara dati del negozio e prodotti dal pannello. */}
        {' '}Intanto puoi già preparare i dati del negozio e i prodotti dal pannello: i clienti li vedono dopo l&apos;approvazione.
      </p>
      {manca.length > 0 && (
        <p className="text-sm font-semibold text-ink-900 mb-f3 rounded-lg bg-accent-50 border border-accent-200 px-f2 py-f1">
          Per approvare il tuo negozio ci manca {inUnaFrase(manca)}.
          {mancaChiFirma && ' I dati di chi firma li scrivi qui sotto.'}
          {mancaPartitaIva && (
            <> La partita IVA la scrivi in <Link href="/seller/profile" className="underline">Dati del negozio</Link>.</>
          )}
          {partitaIvaDaCorreggere && ' La partita IVA la correggi con «Modifica la richiesta», qui sotto.'}
          {/* 07/12/2026 — Iscritto con le sole spunte: nome e posizione si scrivono nel modulo della richiesta. */}
          {nomeEPosizioneDaScrivere(dettaglio) && ` ${nomeEPosizioneDaScrivere(dettaglio)} con «Modifica la richiesta», qui sotto.`}
        </p>
      )}
      <div className="flex flex-wrap gap-2 justify-center text-sm">
        <Button href="/seller/dashboard"><span className="inline-flex items-center gap-2"><Store size={18} aria-hidden /> Vai al pannello del negozio</span></Button>
        {/* ?shop=1: un account negozio senza la modalità acquisto verrebbe rimandato alla dashboard. */}
        <Button href="/?shop=1" variant="secondary"><span className="inline-flex items-center gap-2"><Home size={18} aria-hidden /> Continua a comprare</span></Button>
        <button type="button" onClick={onModifica} className="inline-flex items-center gap-2 bg-cream-100 hover:bg-cream-200 text-ink-900 px-5 py-2.5 rounded-lg font-semibold">
          <Pencil size={18} aria-hidden /> Modifica la richiesta
        </button>
        <Link href="/contact" className="inline-flex items-center gap-2 bg-cream-100 hover:bg-cream-200 text-ink-900 px-5 py-2.5 rounded-lg font-semibold">
          <Mail size={18} aria-hidden /> Contatta il supporto
        </Link>
      </div>
    </div>
  );
}
