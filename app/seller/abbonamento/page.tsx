'use client';

import { useEffect, useState } from 'react';
import AnalisiAziendale from '@/components/seller/AnalisiAziendale';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Check, CheckCircle2 } from 'lucide-react';
import OffertaSuMisura from '@/components/seller/OffertaSuMisura';
import SellerPageTitle from '@/components/seller/SellerPageTitle';
import VisitaSdg from '@/components/seller/VisitaSdg';
import AbbonamentoUnico from '@/components/seller/AbbonamentoUnico';
import { LoadingState } from '@/components/ui/LoadingState';
import { FASCE, FRASE_PARTNER, REALIZZATI_DA, RESOCONTO_MENSILE, SERVIZI_AGENZIA } from '@/lib/agenzia/preventivo';
import { PAGAMENTO_ONLINE_SERVIZI } from '@/lib/agenzia/pagamento-servizi';
import { descriviAttivita } from '@/lib/agenzia/tipi-attivita';
import { hrefServizio } from '@/lib/agenzia/indirizzi-servizi';
import { ETICHETTE_SERVIZI } from '@/components/seller/servizi-nel-menu';
import { CHIAVE_PREVENTIVO, leggiPreventivoAgenzia } from '@/components/seller/preventivo-agenzia';
import { useProfile } from '@/components/hooks/useProfile';
import { decidiAccessoArea } from '@/lib/auth/decisione-portiere';

/** L'Aiuto del pannello del negozio: il portiere lo apre solo al negozio approvato (e all'admin). */
const AIUTO_DEL_PANNELLO = '/seller/help';
/** I contatti pubblici: si aprono a tutti, anche al negozio in verifica (stessa strada di «Dati del negozio»). */
const CONTATTI_PUBBLICI = '/contact';

/**
 * LA PAGINA ABBONAMENTO — 24/11/2026.
 *
 * Nicola, dal telefono: «qua nel preventivo non posso selezionare l'abbonamento… togli la sezione
 * preventivo, perché ognuna di quelle sezioni è di per sé un preventivo… fai in modo che ci sia poi
 * un bottone che manda alla pagina dove si sceglie quell'abbonamento». Questa è quella pagina.
 * Cosa manca e cosa ricevi stanno nelle pagine dei servizi (/seller/servizi/<slug>).
 *
 * 07/12/2026 — UN ABBONAMENTO SOLO (listino firmato da Nicola il 06/12 alle 23:05; lib/agenzia/abbonamento-unico.ts).
 * Prima qui c'erano le tre fasce selezionabili, coi canoni, il primo mese a metà e il pareggio, e i
 * bottoni «Paga e attiva» e «Voglio il …: contattatemi». La cassa conosce ancora le tre fasce: una
 * scelta fatta qui avrebbe registrato un prezzo diverso da quello del listino nuovo. Adesso chi non è
 * abbonato legge un abbonamento solo e lo fa attivare su WhatsApp; l'offerta su misura per fascia
 * torna col lavoro del 9/12, quando si decide cosa comprende l'abbonamento unico.
 * Chi è già abbonato vede il suo abbonamento come prima.
 */
export default function PaginaAbbonamento() {
  const { data: p, isLoading, isError, error, refetch } = useQuery({
    queryKey: CHIAVE_PREVENTIVO,
    queryFn: leggiPreventivoAgenzia,
  });

  // 11/12/2026 — Col pagamento non riuscito si dice dove scrivere: il negozio in verifica ha l'Aiuto chiuso dal
  // portiere, come in «Dati del negozio» (PianoNelProfilo) gli si indicano i contatti. Finché il profilo non è
  // letto non si nomina nessun canale.
  const { profile } = useProfile();
  const canaleDelPagamento: 'aiuto' | 'contatti' | null = !profile
    ? null
    : decidiAccessoArea({
        role: profile.role === 'seller' || profile.role === 'admin' ? profile.role : undefined,
        approved: profile.is_approved === true,
        allowed: ['seller', 'admin'],
        pathname: AIUTO_DEL_PANNELLO,
      }).azione === 'entra'
      ? 'aiuto'
      : 'contatti';

  // Il ritorno dalla cassa Stripe: ?pagato=1 (pagato) o ?pagato=0 (annullato). Letto dall'indirizzo,
  // senza useSearchParams, che chiederebbe un confine Suspense a tutta la pagina.
  const [ritorno, setRitorno] = useState<'pagato' | 'annullato' | null>(null);
  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get('pagato');
    if (v === '1') setRitorno('pagato');
    else if (v === '0') setRitorno('annullato');
  }, []);

  if (isLoading) return <LoadingState />;

  if (isError || !p) {
    return (
      <div className="max-w-3xl">
        <SellerPageTitle eyebrow="Servizi" title="Abbonamento" />
        <div className="rounded-2xl border-2 border-cream-300 bg-surface-0 p-5">
          <p className="font-semibold text-ink-900">Non sono riuscito a preparare la pagina</p>
          <p className="mt-1 text-sm text-ink-600">
            {error instanceof Error ? error.message : 'La lettura non è riuscita.'} Non vuol dire che manchi qualcosa.
          </p>
          <button type="button" onClick={() => refetch()} className="mt-3 rounded-lg bg-primary-700 px-4 py-2 text-sm font-bold text-white hover:bg-primary-800">
            Riprova
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl">
      <SellerPageTitle
        eyebrow="Servizi"
        title={p.attivo ? `Il tuo abbonamento ${FASCE[p.attivo.fascia].nome}` : 'L’abbonamento ai servizi'}
        sub={`${descriviAttivita(p.tipoAttivita)}. Foto e video, sito web, gestione dei social con Google Maps e analisi del business: cosa facciamo per te e come si attiva.`}
      />
      <p className="-mt-2 mb-4 text-sm font-semibold text-primary-700">{FRASE_PARTNER}</p>
      {/* 27/11/2026 — Il giorno della visita di SDG scelto nel link: la prima cosa che il titolare rilegge entrando. */}
      <VisitaSdg />
      {/* Le pagine dei servizi, per chi vuole rileggere cosa riceve prima di scegliere (collaudo del 24/11). */}
      <nav aria-label="I servizi compresi" className="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <span className="text-ink-600">Cosa ricevi:</span>
        {SERVIZI_AGENZIA.map((id) => (
          <Link key={id} href={hrefServizio(id)} className="font-semibold text-primary-700 underline underline-offset-2">{ETICHETTE_SERVIZI[id]}</Link>
        ))}
      </nav>

      {/* Lo stato dell'abbonamento: già pagato, appena pagato, o pagamento annullato (24/11). */}
      {p.attivo ? (
        <div role="status" className={`mb-4 rounded-2xl border-2 p-4 ${p.attivo.stato === 'active' ? 'border-olive-300 bg-olive-50' : 'border-amber-300 bg-amber-50'}`}>
          {p.attivo.stato === 'active' ? (
            <p className="font-semibold text-ink-900 inline-flex items-center gap-2">
              <CheckCircle2 size={18} className="text-olive-700" aria-hidden /> Il tuo abbonamento {FASCE[p.attivo.fascia].nome} è attivo
            </p>
          ) : (
            <p className="font-semibold text-ink-900 inline-flex items-center gap-2">
              <AlertTriangle size={18} className="text-amber-700" aria-hidden /> Il pagamento del tuo abbonamento {FASCE[p.attivo.fascia].nome} non è riuscito
            </p>
          )}
          <p className="text-sm text-ink-700 mt-1">
            {p.attivo.incluso
              ? 'È incluso: non paghi niente, e non c’è un abbonamento da scegliere.'
              : p.attivo.stato === 'active'
              ? `Lo realizza ${REALIZZATI_DA}: ti contattiamo per fissare l’incontro nel locale. Per cambiarlo o disdirlo scrivici.`
              : canaleDelPagamento === 'aiuto'
              ? <>Scrivici dall’<Link href={AIUTO_DEL_PANNELLO} className="font-semibold underline">Aiuto</Link>: sistemiamo insieme il pagamento.</>
              : canaleDelPagamento === 'contatti'
              ? <><Link href={CONTATTI_PUBBLICI} className="font-semibold underline">Scrivici</Link> e sistemiamo insieme il pagamento.</>
              : 'Sistemiamo insieme il pagamento.'}
          </p>
        </div>
      ) : PAGAMENTO_ONLINE_SERVIZI && ritorno === 'pagato' ? (
        <div role="status" className="mb-4 rounded-2xl border-2 border-olive-300 bg-olive-50 p-4">
          <p className="font-semibold text-ink-900">Pagamento ricevuto, grazie!</p>
          <p className="text-sm text-ink-700 mt-1">L’abbonamento si attiva in pochi secondi: ricarica la pagina fra un momento.</p>
        </div>
      ) : PAGAMENTO_ONLINE_SERVIZI && ritorno === 'annullato' ? (
        <div role="status" className="mb-4 rounded-2xl border-2 border-cream-300 bg-cream-50 p-4">
          <p className="font-semibold text-ink-900">Pagamento annullato</p>
          <p className="text-sm text-ink-700 mt-1">Non ti abbiamo addebitato niente. Puoi riprovare quando vuoi.</p>
        </div>
      ) : null}

      <article className="rounded-2xl border border-cream-300 bg-white p-5 sm:p-8 shadow-warm [&>section:first-child]:mt-0">
        {/* L'offerta su misura (24/11) dice cosa fa ogni fascia: resta a chi è già abbonato, con la sua. */}
        {p.attivo && <OffertaSuMisura offerta={p.offerta} fascia={p.attivo.fascia} />}
        {/* 25/11/2026 — L'analisi del business dell'attività (Nicola): parte generale e parte specifica. */}
        <AnalisiAziendale corta analisi={p.analisiAziendale} stato={p.analisiAziendaleStato} fascia={p.attivo?.fascia} dettaglioHref={hrefServizio('analisi')} />

        {/* 07/12/2026 — Un abbonamento solo, al posto di Base, Business e Premium. Chi è già abbonato non sceglie (28/11). */}
        {!p.attivo && (
          <section className="mt-6" aria-labelledby="l-abbonamento">
            <h2 id="l-abbonamento" className="font-serif text-lg font-bold text-ink-900">Quanto costa e come si attiva</h2>
            {/* Disdetta e commissione stanno dentro, prima del bottone (R07). */}
            <AbbonamentoUnico attivita={p.attivita} email={p.email} />
            <p className="mt-4 flex gap-2 text-sm text-ink-800"><Check size={16} className="mt-0.5 shrink-0 text-olive-700" aria-hidden /> {RESOCONTO_MENSILE}</p>
          </section>
        )}
      </article>

      <div className="mt-5 flex flex-wrap gap-3">
        <Link href="/seller/dashboard" className="inline-flex items-center px-3 py-2.5 text-sm font-semibold text-primary-700 underline underline-offset-2">
          Torna alla dashboard
        </Link>
      </div>
    </div>
  );
}
