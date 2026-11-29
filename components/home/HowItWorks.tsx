import { Store, ShoppingBag, Banknote, ArrowRight, type LucideIcon } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import HomeCtaLink from '@/components/home/HomeCtaLink';
import { QUANDO_ARRIVA_SENZA_NEGOZIO } from '@/lib/promesse-pubbliche';

/**
 * Come funziona — 3 step per il nuovo visitatore.
 *
 * Sta subito sotto l'hero: prima di chiedere all'utente di sfogliare, gli
 * spieghiamo il modello (negozi locali + paghi alla consegna + consegna a casa).
 * È la sezione che toglie il freno #1 di chi non conosce il servizio
 * ("come funziona, e quando pago?"). Server component: nessuno stato.
 *
 * NB: il framing su account/registrazione è ONESTO — l'account serve solo
 * alla conferma dell'ordine; carrello e indirizzo si compilano da ospite.
 *
 * 29/11/2026 — SUL TELEFONO I TRE PASSI SONO RIGHE, NON TRE RIQUADRI ALTI. Nicola: «falla per tutta la home».
 * Tre riquadri uno sotto l'altro, ognuno col cerchio sopra e il testo sotto, prendevano circa due terzi di
 * schermo. Sotto md ogni passo è una riga: il cerchio a sinistra, titolo e frase a destra; i riquadri si
 * stringono (p-f3, gap-f2). La riga cerchio + titolo resta quella di R12-007: sotto md diventa `contents`,
 * così cerchio, titolo e frase si mettono nella griglia del riquadro. Dal computer in su, come prima.
 *
 * La riga solo se c'è posto. Il collaudo l'ha misurato: a 320 punti col testo al 200% cerchio, margini e
 * distanza crescono col testo, alla frase restavano 8 punti e la pagina scorreva di lato di 71. Ora la riga
 * vale solo se il riquadro è largo almeno 16rem (container query: il `rem` lì dentro segue il testo vero,
 * anche ingrandito). Sotto, torna il disegno di prima, che va a capo da solo (R12-007).
 */

type Step = {
  n: number;
  Icon: LucideIcon;
  color: 'primary' | 'accent' | 'olive';
  title: string;
  desc: string;
};

const STEPS: Step[] = [
  {
    n: 1,
    Icon: Store,
    color: 'primary',
    title: 'Scegli',
    desc: 'Sfoglia i negozi e i prodotti di Piacenza, dai commercianti della tua via.',
  },
  {
    n: 2,
    Icon: ShoppingBag,
    color: 'accent',
    title: 'Ordina',
    desc: 'Aggiungi al carrello e inserisci l’indirizzo. L’account serve solo per confermare l’ordine.',
  },
  {
    n: 3,
    Icon: Banknote,
    color: 'olive',
    title: 'Ricevi e paghi alla consegna',
    // 28/10/2026 — Erano i minuti della veloce scritti a mano: la promessa firmata da Nicola il 26/10 è
    // «in giornata», negli orari del negozio. La frase nasce da lib/promesse-pubbliche.ts.
    desc: `Te lo portiamo a casa ${QUANDO_ARRIVA_SENZA_NEGOZIO}. Paghi al fattorino quando arriva: zero rischi.`,
  },
];

const CIRCLE: Record<Step['color'], string> = {
  primary: 'bg-primary-100 text-primary-700',
  accent: 'bg-accent-100 text-accent-700',
  olive: 'bg-olive-100 text-olive-700',
};

export default function HowItWorks({ className }: { className?: string }) {
  return (
    <section className={className ?? 'container mx-auto px-4 sm:px-6 py-6'}>
      <div className="text-center mb-5">
        <span className="inline-flex items-center gap-1.5 text-primary-700 text-xs font-bold uppercase tracking-label">
          Semplice e senza pensieri
        </span>
        <h2 className="text-2xl md:text-3xl font-serif font-bold text-ink-900 mt-1">
          Come funziona, in 3 passi
        </h2>
      </div>

      <ol className="grid grid-cols-1 md:grid-cols-3 gap-f2 md:gap-6">
        {STEPS.map((s) => (
          <li key={s.n} className="[container-type:inline-size]">
            <Card variant="elevated" padding="lg" as="article" className="h-full !p-[min(1.5rem,7vw)] max-md:[@container(min-width:16rem)]:grid max-md:[@container(min-width:16rem)]:grid-cols-[auto_minmax(0,1fr)] max-md:[@container(min-width:16rem)]:items-center max-md:[@container(min-width:16rem)]:gap-x-f2 max-md:[@container(min-width:16rem)]:gap-y-1 max-md:[@container(min-width:16rem)]:!p-f3">
              {/* R12-007 — A 320 px col testo al 200% il titolo accanto al cerchio non ci stava e la home
                  scorreva di lato: ora, se non c'è posto, il titolo va sotto il cerchio e le parole vanno a capo.
                  R12-007 (giro 2) — Il margine della scheda si stringe con lo schermo (min(1.5rem, 7vw)): a 280 px
                  al 200% «Ordina» non stava nel testo e si spezzava; da 343 px in su il margine è quello di prima. */}
              <div className="flex flex-wrap items-center gap-3 mb-4 max-md:[@container(min-width:16rem)]:contents">
                <span className={`relative shrink-0 w-12 h-12 rounded-full flex items-center justify-center max-md:[@container(min-width:16rem)]:row-span-2 max-md:[@container(min-width:16rem)]:self-start ${CIRCLE[s.color]}`}>
                  <s.Icon size={22} strokeWidth={2.2} />
                  <span className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-ink-900 text-white text-xs font-bold flex items-center justify-center ring-2 ring-white">
                    {s.n}
                  </span>
                </span>
                <h3 className="min-w-0 grow basis-24 break-words font-serif font-bold text-ink-900 text-lg leading-tight">{s.title}</h3>
              </div>
              <p className="text-sm text-ink-600 leading-relaxed max-md:[@container(min-width:16rem)]:col-start-2">{s.desc}</p>
            </Card>
          </li>
        ))}
      </ol>

      {/* Era un secondo pulsante pieno con lo stesso testo dell'hero — «Inizia a esplorare» —
          e lo stesso indirizzo: due chiamate principali identiche sulla stessa pagina, che si
          rubano l'attenzione a vicenda. La principale sta nell'hero e porta ai prodotti; qui
          resta un link, che è quello che serve dopo aver letto i tre passi. */}
      <div className="flex justify-center mt-6">
        <HomeCtaLink
          href="/categorie"
          ctaId="howitworks_cta"
          location="how_it_works"
          className="inline-flex items-center gap-1.5 min-h-[44px] px-3 text-primary-700 hover:text-primary-800 font-semibold underline underline-offset-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-700 focus-visible:ring-offset-2 rounded-full"
        >
          Sfoglia le categorie
          <ArrowRight size={18} strokeWidth={2.2} />
        </HomeCtaLink>
      </div>
    </section>
  );
}
