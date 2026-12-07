'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase/client';
import { useProfile } from '@/components/hooks/useProfile';
import { LoadingState } from '@/components/ui/LoadingState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Button } from '@/components/ui/Button';
import { SubscriptionBanner } from '@/components/seller/SubscriptionBanner';
import SellerShell from '@/components/seller/SellerShell';
import { Store, Mail, Home, Pencil, X, PauseCircle, Clock, ArrowLeft } from 'lucide-react';
// 31/8/2026 (R037) — La commissione qui non si ribatte a mano: viene da dove la
// tratteniamo davvero, cosi' il giorno che cambia questa pagina non resta indietro.
import { FRASE_PREZZO_NEGOZI } from '@/app/seller/earnings/commissione';
import { percorsoInRevisione } from '@/lib/auth/decisione-portiere';
import { cosaMancaAlNegozioPerLApprovazione, cosaMancaInDettaglio, inUnaFrase, nomeEPosizioneDaScrivere } from '@/lib/admin/regole-approvazione';
import { PERCORSO_ABBONAMENTO, hrefServizio } from '@/lib/agenzia/indirizzi-servizi';
import { SERVIZI_AGENZIA } from '@/lib/agenzia/preventivo';
import { ETICHETTE_SERVIZI } from '@/components/seller/servizi-nel-menu';
import { CHIAVE_PREVENTIVO, leggiPreventivoAgenzia } from '@/components/seller/preventivo-agenzia';

/**
 * Ondata 10 — lo stato della richiesta del negozio, letto davvero.
 *
 * Il layout decideva «in attesa / rifiutato / sospeso» su approval_status e
 * rejection_reason, ma useProfile quei campi non li legge: in produzione
 * erano sempre vuoti, e ogni negozio non approvato — anche chi la richiesta
 * non l'aveva mai mandata — leggeva «Stiamo verificando i dati, entro 48
 * ore». Ogni profilo nasce 'pending': la richiesta vera è quella con
 * approval_requested_at (la scrive l'invio del modulo su /sell, come lì).
 * La chiave sta sotto ['profile'], così l'invio da /sell la rinfresca.
 */
type StatoRichiestaNegozio = {
  approval_status: string | null;
  approval_requested_at: string | null;
  rejection_reason: string | null;
  // 2/12/2026 — Per dire al negozio in attesa cosa manca all'approvazione (lib/admin/regole-approvazione.ts).
  business_vat_number?: string | null;
  legal_first_name?: string | null;
  legal_last_name?: string | null;
  legal_fiscal_code?: string | null;
  legal_birth_date?: string | null;
  // 07/12/2026 — Nome e posizione: senza, l'approvazione non passa (iscritto con le sole spunte).
  store_name?: string | null;
  store_address?: string | null;
  store_lat?: number | null;
  store_lng?: number | null;
};

export default function SellerLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const { profile, isAuthenticated, isLoading, isSeller, isAdmin, isBuyer, isRider, isError, refetch } = useProfile();
  const isApproved = !!profile?.is_approved;
  const allowed = (isSeller && isApproved) || isAdmin;
  type SellerProfileExt = Partial<StatoRichiestaNegozio>;
  const profileExt = profile as (typeof profile & SellerProfileExt) | null;
  const profileId = profile?.id ?? '';
  const daLeggereLaRichiesta = isSeller && !isApproved && !!profileId;
  const richiesta = useQuery({
    queryKey: ['profile', 'stato-richiesta-negozio', profileId] as const,
    enabled: daLeggereLaRichiesta,
    queryFn: async (): Promise<StatoRichiestaNegozio> => {
      const { data, error } = await supabase
        .from('profiles')
        .select('approval_status, approval_requested_at, rejection_reason, business_vat_number, legal_first_name, legal_last_name, legal_fiscal_code, legal_birth_date, store_name, store_address, store_lat, store_lng')
        .eq('id', profileId)
        .single();
      if (error) throw error;
      return data as StatoRichiestaNegozio;
    },
  });
  const statoRichiesta = daLeggereLaRichiesta ? richiesta.data ?? null : null;
  const approvalStatus = statoRichiesta?.approval_status ?? profileExt?.approval_status ?? undefined;
  const rejectionReason = statoRichiesta?.rejection_reason ?? profileExt?.rejection_reason ?? null;
  const richiestaInviata = !!(statoRichiesta?.approval_requested_at ?? profileExt?.approval_requested_at);
  // Lato severo: se lo stato non si legge, non si promette nessuna verifica.
  // «Non ancora riuscita» vale come illeggibile: senza rete la lettura resta in
  // pausa (né in caricamento né in errore) e il dato è vuoto, e la frase
  // definitiva «non ci è ancora arrivata» sarebbe una notizia falsa.
  const statoIllegibile = daLeggereLaRichiesta && richiesta.status !== 'success' && !statoRichiesta;
  // 2/12/2026 — Cosa manca per approvarlo, letto davvero; se la lettura non riesce non si dice niente (lato prudente).
  const mancaPerApprovare = statoRichiesta ? cosaMancaAlNegozioPerLApprovazione(statoRichiesta) : null;
  const dettaglioMancante = statoRichiesta ? cosaMancaInDettaglio(statoRichiesta) : null;
  const partitaIvaDaCorreggere = dettaglioMancante?.partitaIva === 'non-valida';
  // 07/12/2026 — Nome e posizione si scrivono con «Modifica richiesta» (/sell): «Dati del negozio» non ha il nome.
  const nomeOPosizione = dettaglioMancante ? nomeEPosizioneDaScrivere(dettaglioMancante) : null;
  const restoInDatiDelNegozio = !!dettaglioMancante && (dettaglioMancante.partitaIva === 'manca' || dettaglioMancante.chiFirma.length > 0);
  const restoDaScrivere = !dettaglioMancante
    ? ''
    : dettaglioMancante.partitaIva === 'manca' && dettaglioMancante.chiFirma.length > 0
      ? 'La partita IVA e i dati di chi firma li scrivi'
      : dettaglioMancante.partitaIva === 'manca'
        ? 'La partita IVA la scrivi'
        : 'I dati di chi firma li scrivi';
  // 28/11/2026 — Chi ha accettato il preventivo ha già l'abbonamento mentre aspetta l'approvazione: il pulsante
  // «Scegli l'abbonamento» si mostra solo a chi risulta senza. Se la lettura non riesce non si mostra (lato prudente).
  const { data: preventivoInAttesa } = useQuery({
    queryKey: CHIAVE_PREVENTIVO,
    queryFn: leggiPreventivoAgenzia,
    enabled: daLeggereLaRichiesta && richiestaInviata,
    retry: false,
  });
  const senzaAbbonamento = !!preventivoInAttesa && !preventivoInAttesa.attivo;
  const isPending   = isSeller && approvalStatus === 'pending';
  const isSuspended = isSeller && approvalStatus === 'suspended';
  const isRejected  = isSeller && approvalStatus === 'rejected';
  // 2/12/2026 — Al negozio in attesa manca qualcosa per essere approvato (letto davvero, mai a lettura fallita).
  const manca = isPending && richiestaInviata && !!mancaPerApprovare && mancaPerApprovare.length > 0;
  // Fallback per database senza migration 021/022: se non c'e' status,
  // un seller non approvato e' trattato come pending
  const pending = isSeller && !isApproved && !isSuspended && !isRejected;
  // 13/11/2026 (R19-023) — Un profilo che non si è letto (guasto, oppure
  // lettura in pausa senza rete) non è «un altro tipo di account»: al negozio
  // approvato si diceva di iscriversi di nuovo. Il ruolo si giudica solo su un
  // profilo letto davvero; altrimenti si dice che la lettura non è riuscita.
  const profiloNonLetto = isAuthenticated && !profile;
  const wrongRole = isAuthenticated && !!profile && !isSeller && !isAdmin; // buyer o rider qui

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated) {
      router.replace('/sign-in?returnTo=/seller');
    }
    // Niente più redirect silenzioso per wrong-role: mostriamo schermata
  }, [isAuthenticated, isLoading, router]);

  // Con in memoria un dato che dice «richiesta non mandata» e una rilettura in
  // corso (es. appena inviata da /sell), si aspetta la rilettura invece di
  // mostrare il dato vecchio.
  const rileggeUnNonInviata = daLeggereLaRichiesta && richiesta.isFetching && !richiestaInviata;
  if (isLoading || !isAuthenticated || (daLeggereLaRichiesta && richiesta.isLoading) || rileggeUnNonInviata) {
    return <LoadingState />;
  }

  if (profiloNonLetto) {
    return (
      <ErrorState
        title="Non riesco a leggere i dati del tuo account"
        description={
          isError
            ? 'La lettura non è riuscita. Non vuol dire che il tuo negozio non ci sia più: riprova fra un momento.'
            : 'Sembra che manchi la connessione. Non vuol dire che il tuo negozio non ci sia più: riprova appena torna la rete.'
        }
        onRetry={refetch ? () => refetch() : undefined}
      />
    );
  }

  // Buyer o rider che ha cliccato /seller per sbaglio (o ha digitato la URL)
  if (wrongRole) {
    return (
      <div className="container mx-auto p-6 max-w-2xl">
        <div className="bg-white border-2 border-primary-200 rounded-2xl p-8 text-center">
          <div className="w-20 h-20 mx-auto rounded-2xl bg-primary-100 flex items-center justify-center mb-4">
            <Store size={32} className="text-primary-600" aria-hidden />
          </div>
          <h1 className="text-2xl font-extrabold text-ink-900 mb-2">Quest'area è per i venditori</h1>
          <p className="text-ink-600 mb-1">
            Il tuo account è {isBuyer ? 'un acquirente' : isRider ? 'un rider' : 'di altro tipo'},
            quindi non vedi la dashboard venditori.
          </p>
          <p className="text-sm text-ink-500 mb-6 max-w-md mx-auto">
            Se hai un'attività e vuoi vendere su MyCity puoi inviare la richiesta. Approvazione entro 48 ore lavorative,
            poi avrai una vetrina dedicata. {FRASE_PREZZO_NEGOZI}
          </p>
          <div className="flex flex-wrap gap-2 justify-center text-sm">
            <Link
              href="/sell"
              className="inline-flex items-center gap-1.5 bg-gradient-to-r from-primary-600 to-secondary-600 hover:from-primary-700 hover:to-secondary-700 text-white px-5 py-2.5 rounded-lg font-bold shadow-warm"
            >
              <Store size={16} aria-hidden /> Diventa venditore
            </Link>
            <Link
              href={isRider ? '/rider' : '/'}
              className="inline-flex items-center gap-1.5 bg-cream-100 hover:bg-cream-200 text-ink-900 px-5 py-2.5 rounded-lg font-semibold"
            >
              <ArrowLeft size={16} aria-hidden /> Torna alla mia area
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // 26/11/2026 (R06-012) — L'area negozio lascia entrare l'admin, ma le storie si scrivono solo a
  // nome di un negozio approvato (migrazione 404): la foto si caricava prima, l'inserimento era
  // rifiutato e la foto restava orfana nel deposito. All'admin si dice la cosa prima di caricare.
  if (isAdmin && /^\/seller\/stories(\/|$)/.test(pathname)) {
    return (
      <div className="container mx-auto p-6 max-w-2xl">
        <div className="bg-white border-2 border-primary-200 rounded-2xl p-8 text-center">
          <h1 className="text-2xl font-extrabold text-ink-900 mb-2">Le storie sono dei negozi</h1>
          <p className="text-ink-600 mb-4 max-w-md mx-auto">
            Una storia si pubblica a nome di un negozio approvato: con un account amministratore non si può,
            e la foto resterebbe caricata senza storia. Accedi con l’account del negozio.
          </p>
          <Button href="/admin" icon={ArrowLeft}>Torna all’area admin</Button>
        </div>
      </div>
    );
  }

  if (isSuspended) {
    return (
      <SellerShell menu="solo_account">
      <div className="container mx-auto max-w-2xl">
        <div className="bg-white border-2 border-accent-200 rounded-2xl p-8 text-center">
          <div className="w-20 h-20 mx-auto rounded-2xl bg-accent-100 flex items-center justify-center mb-4">
            <PauseCircle size={32} className="text-accent-500" aria-hidden />
          </div>
          <h1 className="text-2xl font-extrabold text-ink-900 mb-2">Negozio temporaneamente sospeso</h1>
          <p className="text-ink-600 mb-4 max-w-md mx-auto">
            Un amministratore ha sospeso il tuo negozio. La vendita è bloccata fino a quando non verrà riattivato.
            Contatta il supporto per chiarimenti.
          </p>
          <div className="flex flex-wrap gap-2 justify-center text-sm mt-4">
            <Link href="/contact" className="inline-flex items-center gap-1.5 bg-accent-500 hover:bg-accent-600 text-ink-900 px-5 py-2.5 rounded-lg font-bold shadow-warm">
              <Mail size={16} aria-hidden /> Contatta il supporto
            </Link>
            <Link href="/?shop=1" className="inline-flex items-center gap-1.5 bg-cream-100 hover:bg-cream-200 text-ink-900 px-5 py-2.5 rounded-lg font-semibold">
              <Home size={16} aria-hidden /> Vai al marketplace
            </Link>
          </div>
        </div>
      </div>
      </SellerShell>
    );
  }

  if (isRejected) {
    return (
      <SellerShell menu="solo_account">
      <div className="container mx-auto max-w-2xl">
        <div className="bg-white border-2 border-secondary-200 rounded-2xl p-8 text-center">
          <div className="w-20 h-20 mx-auto rounded-2xl bg-secondary-100 flex items-center justify-center mb-4">
            <X size={32} className="text-secondary-600" aria-hidden />
          </div>
          <h1 className="text-2xl font-extrabold text-ink-900 mb-2">Richiesta non approvata</h1>
          {rejectionReason && (
            <p className="text-sm text-secondary-700 bg-secondary-50 border border-secondary-200 rounded-lg px-3 py-2 max-w-md mx-auto mb-3">
              <strong>Motivo:</strong> {rejectionReason}
            </p>
          )}
          <p className="text-ink-600 mb-4 max-w-md mx-auto">
            La tua candidatura come venditore non è stata approvata. Puoi correggere i dati e ripresentare la richiesta.
          </p>
          <div className="flex flex-wrap gap-2 justify-center text-sm mt-4">
            <Button href="/sell" icon={Pencil}>Ripresenta la richiesta</Button>
            <Button href="/?shop=1" variant="secondary" icon={Home}>Vai al marketplace</Button>
          </div>
        </div>
      </div>
      </SellerShell>
    );
  }

  if ((isPending || pending) && !richiestaInviata) {
    // La richiesta non ci è arrivata (o non sappiamo se è arrivata): niente
    // «stiamo verificando». /sell legge lo stato vero e mostra il modulo o l'attesa.
    return (
      <SellerShell menu="solo_account">
      <div className="container mx-auto max-w-2xl">
        <div className="bg-white border-2 border-primary-200 rounded-2xl p-8 text-center">
          <div className="w-20 h-20 mx-auto rounded-2xl bg-primary-100 flex items-center justify-center mb-4">
            <Store size={32} className="text-primary-600" aria-hidden />
          </div>
          <h1 className="text-2xl font-extrabold text-ink-900 mb-2">
            {statoIllegibile ? 'Il tuo negozio non è ancora attivo' : 'Manca un passo: la richiesta di attivazione'}
          </h1>
          <p className="text-ink-600 mb-4 max-w-md mx-auto">
            {statoIllegibile
              ? 'Non siamo riusciti a leggere lo stato della tua richiesta. Nella pagina della richiesta vedi se è già in valutazione o se manca ancora qualcosa.'
              : 'Il tuo account negozio è creato: manca solo un passo, le spunte di Termini, Privacy e dati veri. Bastano quelle, e da lì entri nel tuo pannello. Gli altri dati li scrivi quando vuoi.'}
          </p>
          <div className="flex flex-wrap gap-2 justify-center text-sm mt-4">
            <Button href="/sell" icon={Pencil}>{statoIllegibile ? 'Vedi la tua richiesta' : 'Invia la richiesta'}</Button>
            <Button href="/?shop=1" variant="secondary" icon={Home}>Vai al marketplace</Button>
          </div>
        </div>
      </div>
      </SellerShell>
    );
  }

  // 24/11/2026 — Modalità demo: chi è in attesa di approvazione vede i servizi, sceglie e paga
  // l'abbonamento, senza il resto del pannello (le rotte lo ricontrollano sul server).
  // 28/11/2026 — Dentro il guscio del negozio, col menu ridotto e il riquadro dell'account in fondo (Nicola:
  // «vorrei che fosse così dentro tutti i profili dei venditori»). Anche le altre schermate d'attesa qui sotto
  // e sopra (richiesta da mandare, sospeso, rifiutato) stanno nel guscio, col solo riquadro dell'account.
  if (isPending && richiestaInviata && percorsoInRevisione(pathname)) {
    return (
      <SellerShell menu="in_verifica">
        <p className="mb-4 rounded-xl border border-accent-200 bg-accent-50 px-3 py-2 text-sm text-ink-700">
          Il tuo negozio è in verifica: intanto prepari i tuoi prodotti e scegli l’abbonamento ai servizi. Sul marketplace
          non si vede niente finché non è approvato e attivo.{' '}
          <Link href="/seller/profile" className="font-semibold underline">Dati del negozio</Link>
          {' · '}
          <Link href="/seller/products" className="font-semibold underline">I tuoi prodotti</Link>
          {' · '}
          <Link href={PERCORSO_ABBONAMENTO} className="font-semibold underline">L’abbonamento</Link>
          {SERVIZI_AGENZIA.map((id) => (
            <span key={id}>
              {' · '}
              <Link href={hrefServizio(id)} className="font-semibold underline">{ETICHETTE_SERVIZI[id]}</Link>
            </span>
          ))}
          {' · '}
          {/* 2/12/2026 — Chi firma si scrive in «Dati del negozio», insieme alla partita IVA (prima il link era /sell). */}
          <Link href="/seller/dashboard" className="font-semibold underline">Pagina d’attesa</Link>
        </p>
        {children}
      </SellerShell>
    );
  }

  if (isPending || pending) {
    return (
      <SellerShell menu={isPending && richiestaInviata ? 'in_verifica' : 'solo_account'}>
      <div className="container mx-auto max-w-2xl">
        <div className="bg-white border-2 border-accent-200 rounded-2xl p-8 text-center">
          <div className="w-20 h-20 mx-auto rounded-2xl bg-accent-100 flex items-center justify-center mb-4">
            <Clock size={32} className="text-accent-500" aria-hidden />
          </div>
          {/* 07/12/2026 — Nicola: «ed è già attivo». Chi ha mandato la richiesta prepara subito negozio e prodotti;
              ai clienti si mostra dopo l'approvazione. Prima diceva «La dashboard sarà disponibile non appena…». */}
          <h1 className="text-2xl font-extrabold text-ink-900 mb-2">
            {isPending && richiestaInviata ? 'Il tuo negozio è attivo: i clienti lo vedono dopo l’approvazione' : 'Negozio in attesa di approvazione'}
          </h1>
          {/* 2/12/2026 (collaudo) — «Stiamo verificando, entro 48 ore» non sta sopra «ci manca»: la verifica parte da lì. */}
          <p className="text-ink-600 mb-4 max-w-md mx-auto">
            {isPending && richiestaInviata && 'Intanto prepari i dati del negozio e i tuoi prodotti. '}
            {manca
              ? 'La verifica parte appena hai scritto quello che manca: da lì ti rispondiamo entro 48 ore lavorative.'
              : isPending && richiestaInviata
              ? 'Stiamo verificando i dati della tua attività: ti rispondiamo entro 48 ore lavorative.'
              : 'Stiamo verificando i dati della tua attività. La dashboard sarà disponibile non appena il nostro team avrà approvato la richiesta (entro 48 ore lavorative).'}
          </p>
          {/* 2/12/2026 — Prima: «se non l'hai fatto, scrivi i dati di chi firma». Al titolare entrato dal link
              manca anche la partita IVA, che l'approvazione pretende: adesso l'elenco vero, dalla regola di chi approva. */}
          {manca && mancaPerApprovare && (
            <p className="text-sm font-semibold text-ink-900 mb-f3 max-w-md mx-auto rounded-lg bg-accent-50 border border-accent-200 px-f2 py-f1">
              Per approvare il tuo negozio ci manca {inUnaFrase(mancaPerApprovare)}.
              {nomeOPosizione && (
                <> {nomeOPosizione} con <Link href="/sell" className="underline">«Modifica richiesta»</Link>.</>
              )}
              {partitaIvaDaCorreggere && ' La partita IVA la correggi con «Modifica richiesta».'}
              {restoInDatiDelNegozio && (
                <> {restoDaScrivere} in <Link href="/seller/profile" className="underline">«Dati del negozio»</Link>.</>
              )}
            </p>
          )}
          <div className="flex flex-wrap gap-2 justify-center text-sm mt-4">
            {isPending && richiestaInviata && <Button href="/seller/profile">Dati del negozio</Button>}
            {isPending && richiestaInviata && <Button href="/seller/products">Prepara i tuoi prodotti</Button>}
            {isPending && richiestaInviata && senzaAbbonamento && <Button href={PERCORSO_ABBONAMENTO}>Scegli l’abbonamento</Button>}
            <Button href="/sell" variant="secondary" icon={Pencil}>Modifica richiesta</Button>
            <Button href="/?shop=1" icon={Home}>Vai al marketplace</Button>
            <Button href="/contact" variant="secondary" icon={Mail}>Contatti</Button>
          </div>
        </div>
      </div>
      </SellerShell>
    );
  }

  if (!allowed) {
    return (
      <div className="container mx-auto p-8 text-center">
        <p className="text-ink-500 text-lg">Accesso riservato ai venditori approvati.</p>
        <div className="mt-4"><Button href="/sell">Invia richiesta</Button></div>
      </div>
    );
  }

  return (
    <SellerShell>
      {isSeller && <SubscriptionBanner status={profile?.subscription_status} />}
      {children}
    </SellerShell>
  );
}
