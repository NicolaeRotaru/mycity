import Link from 'next/link';
import { Bike, Mail, ArrowRight } from 'lucide-react';
import { FRASE_FATTORINI_DI_PERSONA, mailtoFattorini } from '@/lib/fattorini-di-persona';

/**
 * 28/11/2026 (onda3 R07-008, R07-009) — Consegnare con MyCity: per ora di persona.
 *
 * Ci arrivano le porte del sito che prima reclutavano dal modulo (iscrizione, accesso, FAQ,
 * «Lavora con noi») e il fattorino che ha già un account non ancora attivo: il portiere lo manda
 * qui invece che sulla home senza una parola (lib/auth/decisione-portiere.ts). Il perché è in
 * lib/fattorini-di-persona.ts (decisione 1 del 26/10). Ci arrivano anche il fattorino sospeso e quello
 * non accettato: la pagina parla anche a loro (COLL-R07-009).
 */
export const metadata = {
  title: 'Consegnare con MyCity · MyCity',
  description: 'Per ora i fattorini li cerchiamo di persona, a Piacenza. Se ti interessa consegnare con noi, scrivici.',
  alternates: { canonical: '/fattorini' },
};

export default function FattoriniPage() {
  return (
    <div className="container mx-auto max-w-2xl px-4 py-12 sm:px-6">
      <span className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-lg bg-primary-100 text-primary-700">
        <Bike size={24} strokeWidth={2.2} aria-hidden />
      </span>
      <h1 className="mb-3 font-serif text-3xl font-extrabold leading-tight text-ink-900 sm:text-4xl break-words">
        Consegnare con MyCity
      </h1>
      <p className="mb-6 text-lg leading-relaxed text-ink-700">
        {FRASE_FATTORINI_DI_PERSONA} Dal sito non ci si candida e non si caricano documenti.
      </p>

      <section className="mb-5 rounded-2xl border border-cream-300 bg-white p-5 shadow-warm-sm sm:p-6">
        <h2 className="mb-2 text-lg font-bold text-ink-900">Ti interessa consegnare?</h2>
        <p className="mb-4 text-sm leading-relaxed text-ink-600">
          Scrivici due righe: chi sei, con che mezzo ti muovi e quando saresti libero. Se c&apos;è
          posto ci sentiamo e ci vediamo, e patente e assicurazione le guardiamo insieme.
          Oggi non promettiamo né turni né un compenso fisso: ne parliamo caso per caso.
        </p>
        <a
          href={mailtoFattorini()}
          className="inline-flex max-w-full items-center gap-2 rounded-full bg-primary-700 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-primary-800"
        >
          <Mail size={16} strokeWidth={2.2} className="shrink-0" aria-hidden />
          <span className="min-w-0 [overflow-wrap:anywhere]">Scrivici</span>
        </a>
      </section>

      {/* 28/11/2026 (onda3, cucitura B: COLL-R07-009) — Qui arriva OGNI fattorino non attivo: il portiere
          sa solo «approvato sì o no» (lib/auth/decisione-portiere.ts), quindi anche chi è stato sospeso o
          non è stato accettato. Prima la pagina parlava solo dell'account mai attivato («ti attiviamo
          noi… non c'è niente da rifare»), che a un sospeso diceva una cosa falsa. */}
      <section id="account-in-attesa" className="mb-8 rounded-2xl border border-cream-300 bg-cream-50 p-5 sm:p-6">
        <h2 className="mb-2 text-lg font-bold text-ink-900">Hai già un account da fattorino?</h2>
        <p className="text-sm leading-relaxed text-ink-600">
          L&apos;area dei fattorini si apre quando ti attiviamo noi, dopo esserci conosciuti: fino ad
          allora resta chiusa, e non c&apos;è niente da rifare. Se non ci siamo ancora sentiti, scrivici
          dall&apos;indirizzo email del tuo account.
        </p>
        <p id="account-sospeso" className="mt-3 text-sm leading-relaxed text-ink-600">
          Se invece consegnavi già con noi e il tuo account è stato sospeso, o se non è stato
          accettato, l&apos;area resta chiusa finché non ne parliamo: scrivici dalla stessa email e ti
          diciamo perché e se si può riaprire.
        </p>
      </section>

      <Link href="/" className="inline-flex items-center gap-1.5 text-sm font-bold text-primary-700 hover:underline">
        Torna alla home <ArrowRight size={16} strokeWidth={2.2} aria-hidden />
      </Link>
    </div>
  );
}
