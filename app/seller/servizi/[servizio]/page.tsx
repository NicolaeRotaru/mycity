'use client';

import Link from 'next/link';
import { notFound, useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Check } from 'lucide-react';
import SellerPageTitle from '@/components/seller/SellerPageTitle';
import SchedeDellAnalisi from '@/components/seller/SchedeDellAnalisi';
import { LoadingState } from '@/components/ui/LoadingState';
import { useProfile } from '@/components/hooks/useProfile';
import { decidiAccessoArea } from '@/lib/auth/decisione-portiere';
import { Button } from '@/components/ui/Button';
import { FASCE, FRASE_PARTNER, LISTINO, servizioDaSlug } from '@/lib/agenzia/preventivo';
import AbbonamentoUnico from '@/components/seller/AbbonamentoUnico';
import { PERCORSO_ABBONAMENTO } from '@/lib/agenzia/indirizzi-servizi';
import AnteprimaServizio from '@/components/seller/AnteprimaServizio';
import GeneraIlSito, { DOMANDA_DEL_SITO, cosaMostra, letturaDaMostrare } from '@/components/seller/GeneraIlSito';
import { GIA_A_POSTO, pulsanteFermo } from '@/lib/agenzia/sito-dal-pulsante-pagina';
import AnalisiDelBusiness from '@/components/seller/AnalisiDelBusiness';
import OffertaSuMisura from '@/components/seller/OffertaSuMisura';
import SitoConsegnato from '@/components/seller/lavoro-consegnato/SitoConsegnato';
import PianoEditorialeConsegnato from '@/components/seller/lavoro-consegnato/PianoEditorialeConsegnato';
import AnalisiConsegnata from '@/components/seller/lavoro-consegnato/AnalisiConsegnata';
import LavoroDellOrdineDelTitolare from '@/components/seller/lavoro-consegnato/LavoroDellOrdine';
import { parteDaMostrare, parteDellOrdine } from '@/lib/agenzia/lavoro-consegnato/quale-parte';
import {
  CHIAVE_LAVORO_CONSEGNATO,
  leggiLavoroConsegnato,
  CHIAVE_BOZZA_AD,
  CHIAVE_PREVENTIVO,
  CHIAVE_SCHEDA_E_APERTA,
  leggiBozzaDellAd,
  leggiPreventivoAgenzia,
  leggiSchedaEAperta,
} from '@/components/seller/preventivo-agenzia';

/**
 * UN SERVIZIO, CON LA SUA VOCE NEL MENU — 23/11/2026, rifatto il 24/11/2026.
 *
 * Nicola (24/11): «ognuna di quelle sezioni è di per sé un preventivo… togli anche l'opzione di
 * scegliere preventivo dentro ogni voce… fai in modo che ci sia poi un bottone che manda alla
 * pagina dove si sceglie quell'abbonamento». La pagina di un servizio dice:
 *  · perché te lo proponiamo, coi dati veri della vetrina;
 *  · cosa ricevi, già pronto (la bozza del sito, il piano dei post con la scheda Google, i formati);
 *  · com'è compreso nell'abbonamento: dal 07/12/2026 uno solo, 100 € al mese col primo mese gratis, che
 *    si attiva su WhatsApp (components/seller/AbbonamentoUnico.tsx). Prima: Base, Business e Premium coi canoni.
 * L'analisi del business (24/11/2026) al posto di «cosa ricevi» mostra la sua analisi già pronta e
 * il modulo «I tuoi canali»; la pagina «Sito web» mostra la bozza scritta dall'AD, quando c'è.
 *
 * Il «perché» e i canoni arrivano dal calcolo del server (/api/seller/preventivo): la pagina non
 * decide niente. Se il servizio non manca (per esempio il sito c'è già), lo dice.
 */
export default function PaginaDelServizio() {
  const params = useParams<{ servizio: string }>();
  const id = servizioDaSlug(String(params?.servizio ?? ''));
  if (!id) notFound();

  const { data: p, isLoading, isError, refetch } = useQuery({ queryKey: CHIAVE_PREVENTIVO, queryFn: leggiPreventivoAgenzia });
  // 26/11/2026 — La scheda e «ha pagato?» dalla stessa risposta: il rapporto dell'imprenditore non mostra mai
  // l'assaggio a chi ha pagato perché una seconda chiamata è lenta o fallisce (revisione di mycity#336).
  const { data: schedaEAbbonamento, isLoading: schedaInLettura, isError: schedaNonLetta } = useQuery({ queryKey: CHIAVE_SCHEDA_E_APERTA, queryFn: leggiSchedaEAperta });
  const scheda = schedaEAbbonamento?.scheda ?? null;
  const haPagato: boolean | null = schedaEAbbonamento ? schedaEAbbonamento.aperta : null;
  // 24/11/2026 — La bozza del sito scritta dall'AD, se c'è: la pagina «Sito web» mostra quella.
  const { data: bozzaAd } = useQuery({ queryKey: CHIAVE_BOZZA_AD, queryFn: leggiBozzaDellAd, enabled: id === 'sito_web' });
  // 27/11/2026 — Chi ha già il lavoro consegnato (SDG col Premium, il Caffè di Piacenza col sito Business) vede quello, non il preventivo.
  // Se la lettura fallisce (`lavoroInErrore`) resta la pagina di sempre: mai una pagina vuota.
  const { data: letto, isLoading: lavoroInLettura } = useQuery({ queryKey: CHIAVE_LAVORO_CONSEGNATO, queryFn: leggiLavoroConsegnato, retry: false });
  const lavoro = letto?.lavoro ?? null;
  const parte = parteDaMostrare(id, lavoro);
  // 28/11/2026 — Chi ha accettato il preventivo vede il lavoro nato col suo ordine (bozza del sito, piano, analisi).
  const ordine = letto?.ordine ?? null;
  const parteOrdine = parte ? null : parteDellOrdine(id, ordine);
  const voce = LISTINO[id];
  // L'Aiuto del pannello il portiere lo apre solo al negozio approvato: al negozio in verifica il link porta ai contatti
  // pubblici (la stessa regola del riquadro del piano nel profilo, components/seller/PianoNelProfilo.tsx).
  const { profile: profiloLetto } = useProfile();
  const aiutoAperto =
    decidiAccessoArea({
      role: profiloLetto?.role === 'seller' || profiloLetto?.role === 'admin' ? profiloLetto.role : undefined,
      approved: profiloLetto?.is_approved === true,
      allowed: ['seller', 'admin'],
      pathname: '/seller/help',
    }).azione === 'entra';
  // La stessa domanda del riquadro (una lettura sola): col riquadro visibile la pagina non manda più all'Aiuto per
  // rifare il sito, perché il riquadro sopra lo rifà (M5).
  const { data: sitoLetto, isError: sitoNonLetto } = useQuery({ ...DOMANDA_DEL_SITO, enabled: id === 'sito_web' });
  const letturaSito = letturaDaMostrare(sitoLetto, sitoNonLetto);
  // 10/12/2026 (sesto collaudo, M1) — Il sito del pulsante online è un sito. Il server lo conta già nel preventivo
  // (`p.sitoDelPulsante`, lib/agenzia/sito-del-pulsante-conta.ts); la lettura del riquadro serve quando il sito arriva
  // con la pagina aperta e il preventivo letto prima. Settimo collaudo (m-a): il sì del server vale anche quando la
  // lettura del riquadro non riesce o il negozio non è approvato. Decisione di Nicola del 10/12/2026 alle 22:10: il sito
  // del pulsante conta dappertutto, senza interruttore. Nono collaudo (G-1): tutte e due le strade leggono la riga del
  // negozio nel database, mai l'indirizzo scritto in «I tuoi canali».
  const sitoDelPulsante = id === 'sito_web' && (p?.sitoDelPulsante === true || letturaSito?.stato?.online === true);
  const riga = sitoDelPulsante ? null : (p?.righe.find((r) => r.id === id) ?? null);
  const giaAPosto = !!p && !riga && (p.giaAPosto.includes(id) || sitoDelPulsante);
  // 10/12/2026 (quinto collaudo del pulsante «Genera il mio sito»). Il riquadro aspetta la vetrina: prima si vedeva
  // «Genera il mio sito» per un attimo anche a chi un sito suo ce l'ha. Se la vetrina non si legge, la scelta
  // prudente è trattarla come «a posto»: il riquadro si mostra solo se ha qualcosa da dire.
  const invitoNascosto = giaAPosto || isError;
  const riquadroVisibile = id === 'sito_web' && !isLoading && cosaMostra(letturaSito, invitoNascosto) === 'riquadro';
  // Settimo collaudo (m-e): «lo rifai dal riquadro» solo se il riquadro ha il pulsante acceso.
  const statoDelRiquadro = !riquadroVisibile
    ? 'nascosto'
    : letturaSito?.stato?.stato === 'in_corso'
      ? 'in_corso'
      : pulsanteFermo(letturaSito?.stato?.conto ?? null) ? 'fermo' : 'pulsante';
  const fraseGiaAPosto = statoDelRiquadro === 'in_corso'
    ? GIA_A_POSTO.inCorso
    : statoDelRiquadro === 'pulsante'
      ? GIA_A_POSTO.rifallo
      : sitoDelPulsante ? GIA_A_POSTO.delPulsante : null;

  return (
    <div className="max-w-2xl">
      <SellerPageTitle eyebrow="Servizi" title={voce.titolo} sub={voce.descrizione} />
      {/* 5/12/2026 — «Analisi di mercato» e «Le tue vendite» sono una voce sola nel menu: due schede. */}
      {id === 'analisi' && <SchedeDellAnalisi attiva="mercato" />}

      {/* Il partner che realizza il servizio (Nicola, 24/11): nella pagina, non nel menu. */}
      <p className="mb-4 text-sm font-semibold text-primary-700">{FRASE_PARTNER}</p>

      {lavoroInLettura ? (
        <LoadingState />
      ) : parte && lavoro ? (
        <>
          {parte === 'sito' && lavoro.sito && <SitoConsegnato sito={lavoro.sito} fascia={lavoro.fascia} />}
          {parte === 'social' && lavoro.social && <PianoEditorialeConsegnato social={lavoro.social} />}
          {parte === 'analisi' && lavoro.analisi && <AnalisiConsegnata analisi={lavoro.analisi} />}
        </>
      ) : parteOrdine && ordine ? (
        <LavoroDellOrdineDelTitolare parte={parteOrdine} ordine={ordine} />
      ) : (
        <>
      {/* 09/12/2026 — Nicola: il negozio preme, l'AD scrive il sito e il sito va online qui (migrazione 999zt).
          Solo per chi non ha un lavoro consegnato né il sito dall'ordine: per loro ci sono i due rami qui sopra.
          10/12 (collaudo): a chi un sito suo ce l'ha già («Questo ce l'hai già») il riquadro si nasconde da sé, ma
          solo se non ha niente da dire: una corsa in corso o un sito del pulsante online restano visibili. */}
      {id === 'sito_web' && !isLoading && <GeneraIlSito giaAPosto={invitoNascosto} />}
      {isLoading && <LoadingState />}

      {isError && (
        <div className="rounded-2xl border-2 border-cream-300 bg-surface-0 p-5">
          <p className="font-semibold text-ink-900">Non sono riuscito a leggere la tua vetrina</p>
          <p className="mt-1 text-sm text-ink-600">Non vuol dire che manchi qualcosa: vuol dire che la lettura non è riuscita.</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button href={PERCORSO_ABBONAMENTO} iconRight={ArrowRight}>Scegli l&apos;abbonamento</Button>
            <button type="button" onClick={() => refetch()} className="text-sm font-semibold text-primary-700 underline underline-offset-2">
              Riprova
            </button>
          </div>
        </div>
      )}

      {riga && (
        <section className="mb-4 rounded-2xl border border-cream-300 bg-white p-5 sm:p-6 shadow-warm">
          <h2 className="text-sm font-bold text-ink-900">Perché te lo proponiamo</h2>
          <ul className="mt-1 list-disc pl-5 text-sm text-ink-700">
            {riga.perche.map((frase) => <li key={frase}>{frase}</li>)}
          </ul>
        </section>
      )}

      {/* Le cose precise che facciamo per lui in questo servizio, coi suoi dati (24/11).
          07/12/2026 — Solo a chi è già abbonato, con la sua fascia: le quantità delle fasce vecchie non valgono più
          per chi si abbona adesso, e cosa comprende l'abbonamento unico si decide il 9/12. */}
      {p?.attivo && <div className="mb-4"><OffertaSuMisura offerta={p.offerta} fascia={p.attivo.fascia} servizi={[id]} titolo={`Cosa facciamo per te, col ${FASCE[p.attivo.fascia].nome}`} completa={false} /></div>}

      {giaAPosto && (
        <section className="mb-4 rounded-2xl border border-cream-300 bg-cream-50 p-5">
          <p className="font-semibold text-ink-900 inline-flex items-center gap-2">
            <Check size={18} className="text-olive-700" aria-hidden /> Questo ce l&apos;hai già
          </p>
          {fraseGiaAPosto ? (
            // Sesto collaudo (M1): col sito del pulsante «dalla tua vetrina» non era vero (la vetrina non lo mostra).
            <p className="mt-1 text-sm text-ink-700">{fraseGiaAPosto}</p>
          ) : (
            <p className="mt-1 text-sm text-ink-700">
              Dalla tua vetrina risulta a posto. Se vuoi rifarlo o migliorarlo,{' '}
              <Link href={aiutoAperto ? '/seller/help' : '/contact'} className="font-semibold text-primary-700 underline underline-offset-2">{aiutoAperto ? 'scrivici dall\u2019Aiuto' : 'scrivici'}</Link>.
            </p>
          )}
        </section>
      )}

      {/* Cosa ricevi, già pronto: si vede anche prima di sceglierlo (Nicola, 23/11). L'analisi del
          business (24/11) è la sua analisi vera, coi canali da scrivere. */}
      {p && id === 'analisi' && <AnalisiDelBusiness scheda={scheda} fascia={p.attivo?.fascia ?? null} haPagato={haPagato} letturaFallita={!schedaInLettura && schedaNonLetta} sitoDelPulsante={p.sitoDelPulsante === true} indirizzoNostro={p.indirizzoNostro ?? null} />}
      {p && !giaAPosto && id !== 'analisi' && (
        <AnteprimaServizio id={id} nome={p.attivita} tipo={p.tipoAttivita} giorno={p.data} nascita={p.nascitaAttivita} scheda={scheda} bozzaAd={bozzaAd} riquadroDelSito={statoDelRiquadro} />
      )}

      {/* 28/11/2026 — Nicola, su «PROVA - Raquel Cafè»: «perché c'è la scelta dell'abbonamento se il cliente è già
          iscritto?». Chi ha già un abbonamento (attivo o col pagamento in ritardo) non vede più le tre fasce né il pulsante. */}
      {p && !p.attivo && (
        <section className="mt-4 rounded-2xl border border-cream-300 bg-white p-5 sm:p-6 shadow-warm" aria-labelledby="compreso-nei-piani">
          {/* 07/12/2026 — Un abbonamento solo (lib/agenzia/abbonamento-unico.ts): via le tre fasce coi prezzi e
              «Scegli l'abbonamento». Fino al 9/12 si attiva su WhatsApp, a mano. */}
          <h2 id="compreso-nei-piani" className="text-sm font-bold text-ink-900">È compreso nell’abbonamento</h2>
          <AbbonamentoUnico attivita={p.attivita} email={p.email} />
        </section>
      )}
        </>
      )}
    </div>
  );
}
