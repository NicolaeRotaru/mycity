import Link from 'next/link';
import { ShoppingCart, Truck, Undo2, Settings, Store, Bike, Search, Mail, MessageCircle, FileText } from 'lucide-react';
import { linkWhatsApp } from '@/lib/contatto-whatsapp';
import { indirizzoContatto, mailtoContatto } from '@/lib/contatti-pubblici';
import { temiDellaSpedizione } from '@/lib/promesse-pubbliche';
import { PAGINA_FATTORINI } from '@/lib/fattorini-di-persona';

export const metadata = {
  title: 'Centro assistenza · MyCity',
  description: 'Trova risposte, guide e contatti per ogni tua esigenza su MyCity.',
  alternates: { canonical: '/help' },
  openGraph: {
    title: 'Centro assistenza · MyCity',
    description: 'Risposte, guide e contatti per ogni tua esigenza su MyCity.',
    type: 'website',
    locale: 'it_IT',
    siteName: 'MyCity',
    url: '/help',
    // 5/11/2026 — Un openGraph proprio sostituisce quello del sito: senza `images` il link in chat usciva senza copertina.
    images: ['/opengraph-image'],
  },
};

const TOPICS = [
  {
    icon: ShoppingCart,
    title: 'Ordini e pagamenti',
    desc: 'Stato ordine, modifica, annullamento, pagamenti.',
    href: '/faq#ordini',
  },
  {
    icon: Truck,
    title: 'Spedizioni',
    // 3/9/2026 — Nominava il ritiro in negozio, che alla cassa non c'e' e che la pagina
    // Spedizioni infatti non mostra piu': anche questa riga nasce dall'interruttore.
    desc: temiDellaSpedizione(),
    href: '/shipping',
  },
  {
    icon: Undo2,
    title: 'Resi e rimborsi',
    desc: 'Diritto di recesso, garanzia, rimborsi.',
    href: '/returns',
  },
  {
    icon: Settings,
    title: 'Account e impostazioni',
    desc: 'Password, dati personali, notifiche, privacy.',
    href: '/profile/settings',
  },
  {
    icon: Store,
    title: 'Vendere su MyCity',
    desc: 'Apri il tuo negozio, gestisci prodotti e ordini.',
    href: '/sell',
  },
  // 28/11/2026 (onda3 R07-008, cucitura) — Diceva «Nuovo su MyCity? Ti candidi dal sito» e mandava a
  // «Lavora con noi»: dal 26/10 (decisione 1) i fattorini li cerchiamo di persona e dal sito non ci si
  // candida. La scheda porta alla pagina dei fattorini, con la stessa frase delle altre porte.
  {
    icon: Bike,
    title: 'Diventa rider',
    desc: 'Per ora i fattorini li cerchiamo di persona: leggi come fare.',
    href: PAGINA_FATTORINI,
  },
];

export default function HelpPage() {
  const whatsapp = linkWhatsApp(process.env.NEXT_PUBLIC_WHATSAPP_NUMBER, 'Ciao MyCity, ho una domanda');
  return (
    <div className="container mx-auto px-6 py-10 max-w-5xl">
      <div className="text-center mb-10">
        <h1 className="text-3xl md:text-4xl font-extrabold text-ink-900 mb-3 break-words [overflow-wrap:anywhere]">Centro assistenza</h1>
        <p className="text-ink-600">Come possiamo aiutarti?</p>
      </div>

      {/* Search-like CTA */}
      <Link
        href="/faq"
        className="block bg-gradient-to-r from-primary-600 to-secondary-600 text-white rounded-2xl p-8 mb-10 hover:shadow-warm-xl transition-all"
      >
        <div className="text-center">
          <div className="mb-2 flex justify-center"><Search size={32} className="text-white" aria-hidden /></div>
          <h2 className="text-2xl font-bold mb-1 [overflow-wrap:anywhere]">Cerca tra le domande frequenti</h2>
          <p className="text-primary-100">Le risposte alle domande più comuni →</p>
        </div>
      </Link>

      {/* Topics grid */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-10">
        {TOPICS.map((t) => {
          const Icon = t.icon;
          return (
          <Link
            key={t.title}
            href={t.href}
            className="min-w-0 [overflow-wrap:anywhere] bg-white border border-cream-300 rounded-xl p-5 hover:shadow-warm hover:border-primary-300 transition-all"
          >
            <div className="mb-2"><Icon size={28} className="text-primary-600" aria-hidden /></div>
            <div className="font-bold text-ink-900 mb-1">{t.title}</div>
            <div className="text-sm text-ink-600">{t.desc}</div>
          </Link>
          );
        })}
      </div>

      {/* 24/11/2026 — Chi ha già un account cliente non può rifare l'iscrizione da fattorino con la stessa email:
          la strada è scriverci dal modulo contatti, e la pagina lo dice. */}
      <p id="gia-cliente-rider" className="mb-10 text-sm leading-relaxed text-ink-600 [overflow-wrap:anywhere]">
        Hai già un account cliente e vuoi diventare rider?{' '}
        <Link href="/contact" className="font-bold text-primary-700 hover:underline">Scrivici dal modulo contatti</Link>{' '}
        con l’email del tuo account: ti diciamo come candidarti senza rifare l’iscrizione.
      </p>

      {/* Contact options */}
      <div className="bg-cream-50 border border-cream-300 rounded-2xl p-6">
        <h3 className="font-bold text-ink-900 mb-4 text-lg [overflow-wrap:anywhere]">Parla con noi direttamente</h3>
        <div className="grid sm:grid-cols-3 gap-3">
          <a href={mailtoContatto('info')} className="flex min-w-0 items-center gap-3 bg-white border rounded-lg p-3 hover:border-primary-300 transition-colors">
            <Mail size={24} className="text-primary-600 shrink-0" aria-hidden />
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <div className="font-semibold text-sm">Email</div>
              <div className="text-xs text-ink-500">{indirizzoContatto('info')}</div>
            </div>
          </a>
          {whatsapp && (
            <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="flex min-w-0 items-center gap-3 bg-white border rounded-lg p-3 hover:border-olive-300 transition-colors">
              <MessageCircle size={24} className="text-olive-600 shrink-0" aria-hidden />
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <div className="font-semibold text-sm">WhatsApp</div>
                <div className="text-xs text-ink-500">Lun-Ven 9-18</div>
              </div>
            </a>
          )}
          <Link href="/contact" className="flex min-w-0 items-center gap-3 bg-white border rounded-lg p-3 hover:border-primary-300 transition-colors">
            <FileText size={24} className="text-primary-600 shrink-0" aria-hidden />
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <div className="font-semibold text-sm">Form contatti</div>
              <div className="text-xs text-ink-500">Risposta entro 24 ore lavorative</div>
            </div>
          </Link>
        </div>
      </div>
    </div>
  );
}
