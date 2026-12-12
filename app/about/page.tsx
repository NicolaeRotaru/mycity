import { CONFINE_DELLA_ZONA } from '@/lib/ordini/zona-di-consegna';
import { COMMISSIONE_PERCENTO } from '@/app/seller/earnings/commissione';
import Link from 'next/link';
import { Card } from '@/components/ui/Card';
import {
  Sparkles, MapPin, Handshake, Banknote, Briefcase, Store, ArrowRight,
} from 'lucide-react';
import { loadPublishedCmsPage } from '@/lib/cms';
import CmsPageView from '@/components/cms/CmsPageView';
import { getServerSupabase } from '@/lib/supabase/server';
import { eNegozioDiProva } from '@/lib/negozi-di-prova';
import { logger } from '@/lib/logger';

export const metadata = {
  title: 'Chi siamo · MyCity',
  description: "MyCity è il marketplace dei negozi locali. Compra dai commercianti della tua città, ricevi a casa all'ora che scegli.",
  alternates: { canonical: '/about' },
  openGraph: {
    title: 'Chi siamo · MyCity',
    description: 'Il marketplace dei negozi locali di Piacenza. Compra dai commercianti della tua città.',
    type: 'website',
    locale: 'it_IT',
    siteName: 'MyCity',
    url: '/about',
    // 5/11/2026 — Un openGraph proprio sostituisce quello del sito: senza `images` il link in chat usciva senza copertina.
    images: ['/opengraph-image'],
  },
};

// Copy marketing statica della pagina chi-siamo. Una metrica ("negozi attivi")
// viene resa LIVE da una count query (vedi buildStats); le altre restano claim.
const STATS = [
  // 29/10/2026 — Erano i minuti della veloce come «tempi di consegna» certi: il dato vero è il confine.
  { value: CONFINE_DELLA_ZONA, label: 'il confine della consegna, dal negozio' },
  // 31/10/2026 (ondata 6) — Era «0€ commissioni mensili»: il negozio paga il 10% sul venduto tramite MyCity.
  { value: `${COMMISSIONE_PERCENTO}%`, label: 'per i negozi, solo su quello che vendono tramite MyCity' },
  // 5/11/2026 — Era «Pay-on-delivery», in inglese in una pagina tutta italiana.
  { value: 'Alla consegna', label: 'paghi alla consegna, anche in contanti' },
];

// 4/12/2026 — Il negozio di prova non conta tra i negozi attivi.
// 11/12/2026 — La regola sta in lib/negozi-di-prova.ts, la stessa della mappa del sito (app/sitemap.ts).

/**
 * Conteggio REALE per la riga stat (nessuno schema nuovo): negozi attivi =
 * profili venditore approvati, via una count query (head: true, niente payload).
 * Le "zone" NON sono derivabili in modo affidabile (profiles ha solo
 * `store_address` free-text, nessuna colonna città/provincia) → non vengono
 * fabbricate. Se la query fallisce o ritorna 0, si tiene la copy statica come
 * fallback: tre statistiche invece di quattro (nessun "0" finto in pagina e
 * nessuna frase assoluta al posto del numero).
 *
 * 18/10/2026 — Si contano le righe della vista pubblica dei negozi, che tiene
 * già solo i venditori approvati con un'insegna. Prima si contavano sulla
 * tabella dei profili: dopo le migrazioni 110, 112 e 161 quella tabella mostra
 * a ognuno solo la propria riga, e la pagina avrebbe detto «1 negozio locale
 * attivo» a un negoziante e la frase fissa a tutti gli altri.
 */
async function buildStats(): Promise<typeof STATS> {
  try {
    const supa = await getServerSupabase();
    const { count: conteggio } = await supa
      .from('seller_public_profiles')
      .select('id', { count: 'exact', head: true });
    // I negozi di prova, se la vista li elenca, si tolgono dal conto. Si leggono id e nome dei negozi
    // pubblici (sono pochi) e decide la regola unica: «Provola e Formaggi» resta un negozio vero.
    // 11/12/2026 — Se questa lettura cade, la cifra non si mostra: meglio tre statistiche che un conto
    // che rimette dentro il negozio di prova senza dirlo.
    let storeCount = conteggio;
    if (typeof conteggio === 'number' && conteggio > 0) {
      const { data: negozi, error: erroreNegozi } = await supa
        .from('seller_public_profiles')
        .select('id, store_name');
      if (erroreNegozi) {
        logger.warn('[about] lettura dei negozi pubblici fallita: la cifra dei negozi attivi non si mostra', {
          errore: erroreNegozi.message,
        });
        storeCount = null;
      } else {
        const dellaProva = ((negozi ?? []) as Array<{ id: string; store_name?: string | null }>).filter(eNegozioDiProva).length;
        storeCount = conteggio - dellaProva;
      }
    }

    const stats = [...STATS];
    if (typeof storeCount === 'number' && storeCount > 0) {
      // 13/11/2026 (R21-006) — La frase «100% venditori locali verificati» non c'è più: nessun dato la
      // sostiene. Col numero vero si aggiunge la statistica dei negozi; senza, restano le altre tre.
      stats.splice(1, 0, { value: `${storeCount}`, label: storeCount === 1 ? 'negozio locale attivo' : 'negozi locali attivi' });
    }
    return stats;
  } catch {
    return STATS; // fallback: copy statica
  }
}

/** Sotto lg: colonne larghe almeno 8rem e al massimo mezza riga (gap-4 = 1rem), come le colonne del piede:
 *  col testo ingrandito una sola colonna invece di due che escono dallo schermo. */
const COLONNE_DEI_NUMERI = 'grid-cols-[repeat(auto-fit,minmax(max(8rem,calc((100%_-_1rem)/2)),1fr))]';

const VALUES = [
  {
    Icon: MapPin,
    title: 'Locale, davvero',
    body: 'Solo commercianti del territorio, che approviamo prima di farli entrare. Niente rivenditori anonimi: dietro ogni prodotto c’è una persona che conosci.',
  },
  {
    Icon: Handshake,
    title: 'Equi con i negozi',
    body: 'Commissioni trasparenti e incassi rapidi. Il valore resta in città, nelle tasche di chi lo crea.',
  },
  {
    Icon: Banknote,
    title: 'Semplice per tutti',
    body: 'Paghi alla consegna, in contanti se vuoi. Nessun account obbligatorio per iniziare: la tecnologia sparisce, resta il servizio.',
  },
];

export default async function AboutPage() {
  // Se l'admin ha pubblicato una versione a blocchi di questa pagina, usala;
  // altrimenti resta il contenuto predefinito qui sotto (nessuna regressione).
  const cms = await loadPublishedCmsPage('about');
  if (cms) return <CmsPageView page={cms} />;

  const stats = await buildStats();

  return (
    <div>
      {/* Hero gradient */}
      <header className="bg-gradient-to-br from-primary-700 to-secondary-700 text-white">
        <div className="container mx-auto px-6 max-w-5xl pt-16 pb-20">
          <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-label text-accent-200 mb-3.5">
            <Sparkles size={14} strokeWidth={2.4} aria-hidden /> La nostra storia
          </span>
          <h1 className="font-serif text-4xl md:text-5xl lg:text-6xl font-extrabold leading-[1.05] mb-4 max-w-[16ch] break-words hyphens-auto">
            Il quartiere, a portata di mano.
          </h1>
          <p className="text-lg md:text-xl leading-relaxed text-white/90 max-w-[52ch]">
            MyCity nasce a Piacenza per dare ai negozi di vicinato lo stesso superpotere dei grandi
            e-commerce: vendere online e consegnare a casa, restando ciò che sono — la salumeria
            di fiducia, il fornaio sotto casa, l’enoteca all’angolo.
          </p>
        </div>
      </header>

      {/* Stats row, overlapping the hero */}
      <div className="container mx-auto px-6 max-w-5xl -mt-10 relative z-10">
        <div className={`grid ${COLONNE_DEI_NUMERI} max-[300px]:grid-cols-1 gap-4 ${stats.length === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-4'}`}>
          {stats.map((s) => (
            <div
              key={s.label}
              className="min-w-0 bg-white border border-cream-300 rounded-xl px-5 py-5 shadow-warm"
            >
              <div className="font-serif text-xl sm:text-2xl md:text-3xl font-extrabold text-primary-700 leading-none break-words">
                {s.value}
              </div>
              <div className="text-sm text-ink-500 mt-1.5">{s.label}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="container mx-auto px-6 max-w-5xl">
        {/* Perché esistiamo */}
        {/* R02-002 — A 320 px col testo al 200% «esistiamo» non ci stava e la pagina scorreva di lato:
            il titolo va a capo come quello in cima (break-words hyphens-auto) e la colonna della griglia
            può stringersi (min-w-0), come le caselle dei numeri. */}
        <section className="py-14 md:py-16 grid md:grid-cols-[1.1fr_1fr] gap-10 md:gap-12 items-center">
          <div className="min-w-0">
            <h2 className="font-serif text-3xl md:text-4xl font-extrabold text-ink-900 mb-4 break-words hyphens-auto">
              Perché esistiamo
            </h2>
            <p className="text-lg leading-relaxed text-ink-700 max-w-[64ch]">
              Ogni saracinesca che si abbassa è una storia, un mestiere, un pezzo di città che si
              spegne. Le grandi piattaforme hanno reso comodo comprare lontano; noi vogliamo rendere
              altrettanto comodo comprare <strong>vicino</strong>.
            </p>
            <p className="text-lg leading-relaxed text-ink-700 max-w-[64ch] mt-3.5">
              Con MyCity un negoziante pubblica i suoi prodotti in pochi minuti — anche da una foto
              — e i suoi clienti li ricevono a casa in giornata. Niente vetrine digitali complicate,
              niente commissioni assurde: solo il quartiere che torna a girare.
            </p>
          </div>
          <div
            className="rounded-2xl aspect-[4/3] bg-gradient-to-br from-cream-200 via-cream-100 to-primary-100 border border-cream-300 shadow-card flex items-center justify-center"
            aria-hidden
          >
            <Store size={64} strokeWidth={1.4} className="text-primary-400/70" />
          </div>
        </section>
      </div>

      {/* I nostri valori — banda */}
      <section className="bg-cream-100 border-y border-cream-300">
        <div className="container mx-auto px-6 max-w-5xl py-14 md:py-16">
          <h2 className="min-w-0 font-serif text-3xl md:text-4xl font-extrabold text-ink-900 mb-3 break-words hyphens-auto">
            I nostri valori
          </h2>
          <p className="text-lg leading-relaxed text-ink-700 max-w-[64ch]">
            Tre principi guidano ogni decisione di prodotto.
          </p>
          <div className="grid md:grid-cols-3 gap-4 mt-6">
            {VALUES.map(({ Icon, title, body }) => (
              // R02-002 — Anche qui, a 320 px col testo al 200%, una parola lunga allargava la pagina di 5 px.
              <Card key={title} variant="bordered" radius="xl" padding="lg" className="min-w-0 break-words">
                <span className="w-12 h-12 rounded-lg bg-primary-100 text-primary-700 inline-flex items-center justify-center mb-3.5">
                  <Icon size={22} strokeWidth={2.2} aria-hidden />
                </span>
                <h3 className="text-lg font-bold text-ink-900 mb-1.5">{title}</h3>
                <p className="text-sm leading-relaxed text-ink-600">{body}</p>
              </Card>
            ))}
          </div>
        </div>
      </section>

      <div className="container mx-auto px-6 max-w-5xl">
        {/* Come siamo arrivati qui */}
        <section className="py-14 md:py-16 grid md:grid-cols-[1fr_1.1fr] gap-10 md:gap-12 items-center">
          <div
            className="order-2 md:order-1 rounded-2xl aspect-[4/3] bg-gradient-to-br from-secondary-100 via-cream-100 to-accent-100 border border-cream-300 shadow-card flex items-center justify-center"
            aria-hidden
          >
            <MapPin size={64} strokeWidth={1.4} className="text-secondary-500/70" />
          </div>
          {/* R12-001 — Come il blocco sopra: col testo al 200% a 280 px «arrivati» a 60px era più larga
              della colonna e il titolo entrava nel margine destro. La colonna può stringersi (min-w-0)
              e il titolo va a capo (break-words hyphens-auto). */}
          <div className="order-1 md:order-2 min-w-0">
            <h2 className="font-serif text-3xl md:text-4xl font-extrabold text-ink-900 mb-4 break-words hyphens-auto">
              Come siamo arrivati qui
            </h2>
            <p className="text-lg leading-relaxed text-ink-700 max-w-[64ch]">
              Tutto è partito da una domanda semplice di un gruppo di piacentini: <em>perché posso
              farmi arrivare qualsiasi cosa dall’altra parte del mondo, ma non un etto di coppa dal
              salumiere di fronte?</em>
            </p>
            <p className="text-lg leading-relaxed text-ink-700 max-w-[64ch] mt-3.5">
              Partiamo dal centro di Piacenza, con i primi negozi, le consegne in bici e
              un’app pensata per chi non ha tempo da perdere. Siamo all’inizio: cresceremo un
              quartiere alla volta, sempre con la stessa bussola: la prossimità.
            </p>
          </div>
        </section>

        {/* CTA band scura */}
        <section className="pb-16">
          <div className="bg-ink-900 text-white rounded-2xl p-8 max-sm:p-[min(2rem,10vw)] md:p-11 flex flex-col md:flex-row md:items-center md:justify-between gap-7">
            <div className="min-w-0">
              <h2 className="font-serif text-2xl md:text-3xl font-extrabold text-white mb-2 break-words hyphens-auto">
                Vuoi farne parte?
              </h2>
              <p className="text-white/80 text-base max-w-[46ch]">
                Che tu abbia un negozio, una bici o voglia di costruire qualcosa di utile per la tua
                città — c’è posto per te.
              </p>
            </div>
            {/* R28-004 — Sotto sm i pulsanti vanno uno sotto l'altro a tutta larghezza e l'icona può andare sopra il testo; sotto sm il margine interno si stringe solo se lo schermo è più stretto di 320 px (min(2rem,10vw)), e fino a 300 px il testo è un po' più piccolo: a 280 px col testo al 200% le parole vanno a capo intere, senza uscire dalla fascia. A 100% e sopra i 300 px nulla cambia. */}
            <div className="flex flex-wrap max-sm:flex-col gap-3 min-w-0 max-w-full">
              <Link
                href="/lavora-con-noi"
                className="inline-flex flex-wrap items-center justify-center max-sm:text-center gap-x-2 gap-y-1 rounded-full px-5 max-sm:px-3 py-3 max-[300px]:px-3 max-[300px]:max-w-full max-w-full font-bold text-base max-[300px]:text-sm bg-accent-500 text-ink-900 hover:bg-accent-400 transition-colors"
              >
                <Briefcase size={18} strokeWidth={2.2} aria-hidden /> Lavora con noi
              </Link>
              <Link
                href="/sell"
                className="inline-flex flex-wrap items-center justify-center max-sm:text-center gap-x-2 gap-y-1 rounded-full px-5 max-sm:px-3 py-3 max-[300px]:px-3 max-[300px]:max-w-full max-w-full font-bold text-base max-[300px]:text-sm bg-white/10 text-white border border-white/25 hover:bg-white/20 transition-colors"
              >
                <Store size={18} strokeWidth={2.2} aria-hidden /> Apri un negozio
                <ArrowRight size={16} strokeWidth={2.2} aria-hidden />
              </Link>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
