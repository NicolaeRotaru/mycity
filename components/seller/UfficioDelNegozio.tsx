'use client';

import Link from 'next/link';
import {
  ArrowRight, Banknote, BarChart3, Briefcase, Calendar, Camera, Gift, Globe, Landmark, Leaf, MessageCircle,
  MessagesSquare, Package, Phone, Receipt, Repeat, Share2, ShoppingBag, Star, Store, Tag, Thermometer, UserCheck, Users,
  Video, Wallet, type LucideIcon,
} from 'lucide-react';
import SellerPageTitle from '@/components/seller/SellerPageTitle';
import { useProfile } from '@/components/hooks/useProfile';
import {
  STANZE, alLavoro, chiamaIlDipendente, dipendentiDellaStanza, inArrivo, siChiama, type Dipendente,
} from '@/lib/seller/ufficio';

/**
 * L'UFFICIO DEL NEGOZIO, A SCHERMO — 08/12/2026 (lib/seller/ufficio.ts).
 *
 * Come l'ufficio del Pannello: una stanza per reparto, una scrivania per dipendente. Chi è al lavoro ha il
 * pallino verde e un bottone («Apri» la sua pagina, o «Chiedigli un lavoro» su WhatsApp se lo facciamo noi);
 * le scrivanie in arrivo hanno il bordo tratteggiato e «Lo voglio prima», che lo chiede su WhatsApp.
 * Armonia: spazi di Fibonacci (p-f2, gap-f2, mt-f1) e titoli sulla scala aurea; niente trama, è un pannello.
 */

const ICONE: Record<string, LucideIcon> = {
  fotografo: Video, social: Share2, sito: Globe, storie: Camera, promozioni: Tag, recensioni_google: Star,
  vetrinista: Store, magazziniere: Package, commesso: Receipt, banco: Banknote, prenotazioni: Calendar,
  anti_spreco: Leaf, responsabile_clienti: Users, centralinista: MessagesSquare, custode_recensioni: Star,
  centralino_whatsapp: Phone, richiamo_clienti: UserCheck, clienti_fissi: Repeat, cassiere: Wallet,
  analista: BarChart3, ragioniere_lunedi: ShoppingBag, buoni_welfare: Gift, haccp: Thermometer, contributi: Landmark,
};

const BOTTONE = 'inline-flex items-center gap-2 rounded-lg px-f2 py-f1 text-sm font-semibold';

function Scrivania({ d, numero, attivita, email }: { d: Dipendente; numero?: string; attivita?: string | null; email?: string | null }) {
  const Icona = ICONE[d.id] ?? Briefcase;
  const alLavoro = d.stato === 'al_lavoro';
  const chiamata = siChiama(d) ? chiamaIlDipendente(numero, d, attivita, email) : null;
  const testoChiamata = alLavoro ? 'Chiedigli un lavoro' : 'Lo voglio prima';
  return (
    <li
      data-testid={`dipendente-${d.id}`}
      data-stato={d.stato}
      className={`flex flex-col rounded-xl p-f2 ${alLavoro ? 'border border-ink-200 bg-white' : 'border-2 border-dashed border-ink-200 bg-ink-50'}`}
    >
      <div className="flex items-start gap-f1">
        <span className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${alLavoro ? 'bg-primary-50 text-primary-700' : 'bg-white text-ink-400'}`}>
          <Icona size={21} aria-hidden />
          <span className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white ${alLavoro ? 'bg-olive-600' : 'bg-amber-400'}`} aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="font-bold text-ink-900">{d.ruolo}</p>
          <p className="text-xs font-semibold text-ink-500">
            {alLavoro ? (d.come === 'lo_facciamo_noi' ? 'Al lavoro · lo facciamo noi' : 'Al lavoro · lo apri tu') : 'In arrivo'}
          </p>
        </div>
      </div>
      <p className="mt-f1 text-sm text-ink-700">{d.cosaFa}</p>
      <p className="mt-f1 text-sm text-ink-600"><span className="font-semibold text-ink-800">Ti risparmia:</span> {d.tiRisparmia}</p>
      <div className="mt-auto flex flex-wrap items-center gap-f1 pt-f2">
        {chiamata && (chiamata.esterno ? (
          <a href={chiamata.href} target="_blank" rel="noopener noreferrer" aria-label={`${testoChiamata}: ${d.ruolo}, su WhatsApp`} className={`${BOTTONE} ${alLavoro ? 'bg-primary-700 text-white hover:bg-primary-800' : 'border border-ink-300 bg-white text-ink-800 hover:border-primary-400'}`}>
            <MessageCircle size={16} aria-hidden /> {testoChiamata}
          </a>
        ) : (
          <Link href={chiamata.href} aria-label={`${testoChiamata}: ${d.ruolo}`} className={`${BOTTONE} border border-ink-300 bg-white text-ink-800 hover:border-primary-400`}>
            {testoChiamata} <ArrowRight size={16} aria-hidden />
          </Link>
        ))}
        {d.stato === 'al_lavoro' && (
          <Link href={d.pagina} prefetch={false} aria-label={`${d.come === 'lo_apri_tu' ? 'Apri' : 'Cosa comprende'}: ${d.ruolo}`} className={d.come === 'lo_apri_tu' ? `${BOTTONE} bg-primary-700 text-white hover:bg-primary-800` : 'text-sm font-semibold text-primary-700 underline underline-offset-2'}>
            {d.come === 'lo_apri_tu' ? <>Apri <ArrowRight size={16} aria-hidden /></> : 'Cosa comprende'}
          </Link>
        )}
      </div>
    </li>
  );
}

export default function UfficioDelNegozio({ numeroWhatsApp }: { numeroWhatsApp?: string }) {
  const { profile, userEmail } = useProfile();
  const attivita = profile?.store_name ?? null;
  const email = profile?.email ?? userEmail ?? null;
  const alLavoroN = alLavoro().length;
  const inArrivoN = inArrivo().length;
  return (
    <div className="max-w-aurea">
      <SellerPageTitle
        eyebrow="Gestione"
        title="Il tuo ufficio"
        sub="Chi lavora per il tuo negozio, stanza per stanza. Chi è al lavoro lo apri o lo chiami quando vuoi; le scrivanie in arrivo le accendiamo prima se ce le chiedi."
      />
      <p data-testid="ufficio-conto" className="mt-f1 text-sm font-semibold text-ink-700">
        {alLavoroN} al lavoro per te · {inArrivoN} in arrivo
      </p>
      {STANZE.map((s) => (
        <section key={s.id} aria-labelledby={`stanza-${s.id}`} className="mt-f3">
          <h2 id={`stanza-${s.id}`} className="font-serif text-aurea-1 font-bold leading-tight text-ink-900">{s.titolo}</h2>
          <p className="text-sm text-ink-500">{s.perche}</p>
          <ul className="mt-f2 grid gap-f2 sm:grid-cols-2 xl:grid-cols-3">
            {dipendentiDellaStanza(s.id).map((d) => (
              <Scrivania key={d.id} d={d} numero={numeroWhatsApp} attivita={attivita} email={email} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
