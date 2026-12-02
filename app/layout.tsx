import { DESCRIZIONE_DEL_SITO } from '@/lib/site-branding';
import './globals.css';
import localFont from 'next/font/local';
import type { Metadata, Viewport } from 'next';
import Navbar from '@/components/Navbar';
import SellerShoppingBanner from '@/components/SellerShoppingBanner';
import Footer from '@/components/Footer';
import MobileTabBar from '@/components/MobileTabBar';
import SbloccaScorrimentoAlCambioPagina from '@/components/SbloccaScorrimentoAlCambioPagina';
import QueryProvider from '@/components/providers/QueryProvider';
import ToastProvider from '@/components/providers/ToastProvider';
import { ConfirmDialogHost } from '@/components/ConfirmDialog';
import CookieBanner from '@/components/CookieBanner';
import GoogleAnalytics from '@/components/GoogleAnalytics';
import ActivityTracker from '@/components/ActivityTracker';
import DailyCheckIn from '@/components/DailyCheckIn';
import WelcomeCreditBanner from '@/components/WelcomeCreditBanner';
import CartCrossDeviceSync from '@/components/CartCrossDeviceSync';
import RicordaAccount from '@/components/account/RicordaAccount';
import BuyerOnboardingTour from '@/components/BuyerOnboardingTour';
import PWAInstallBanner from '@/components/PWAInstallBanner';
import ServiceWorkerRegister from '@/components/ServiceWorkerRegister';
import PostHogProvider from '@/lib/analytics/posthog';
import EventiAccessoOAuth from '@/components/analytics/EventiAccessoOAuth';
import SentryProvider from '@/lib/analytics/sentry';
import { Suspense } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';
import { cookies } from 'next/headers';
import { CONSENT_COOKIE, sceltaNelCookie } from '@/lib/consent';
import { ATTRIBUTO_TEMA, COOKIE_TEMA, TEMA_SCURO } from '@/lib/design/tema-notturno';
import { indirizzoPubblico } from '@/lib/env';
import { APP_INSTALLABILE_ACCESA } from '@/lib/funzioni-al-lancio';
import { HydrationBoundary } from '@tanstack/react-query';
import { unstable_cache } from 'next/cache';
import { precaricaSito } from '@/lib/queries/precarico';
import { SECONDI_CATALOGO_FRESCO } from '@/lib/queries/cache-pubblica';

/** Le categorie di menu, piede e vetrina, lette una volta per tutti. */
const precaricoDelSito = unstable_cache(precaricaSito, ['sito-precarico'], {
  revalidate: SECONDI_CATALOGO_FRESCO,
  tags: ['sito-precarico'],
});

// `style` con il corsivo dentro NON è un dettaglio: senza, si scarica solo la
// variante dritta e il browser inclina le lettere da solo (corsivo finto). Nel
// sito ci sono diciassette punti che chiedono il corsivo — fra cui la parola
// «veri» del titolone della home, in Fraunces a 60px — e Fraunces un corsivo
// vero, disegnato, ce l'ha. Le regole in più costano qualche riga di CSS: il
// browser scarica un file solo quando c'è davvero del testo che lo usa.
//
// I caratteri stanno in `app/fonts/` e si caricano da qui, non da Google: la costruzione del sito
// non scarica piu' niente e non puo' piu' fallire da sola per la rete. Sono gli stessi di prima
// (Inter variabile con asse del peso; Fraunces 400-800), sottoinsieme latino, dritto e corsivo,
// presi da @fontsource-variable/inter 5.3.0 e @fontsource/fraunces 5.3.0 (licenza OFL accanto).
// `adjustFontFallback` come lo faceva Google per categoria: Arial per Inter, Times New Roman per Fraunces.
const inter = localFont({
  src: [
    { path: './fonts/inter-latin-wght-normal.woff2', weight: '100 900', style: 'normal' },
    { path: './fonts/inter-latin-wght-italic.woff2', weight: '100 900', style: 'italic' },
  ],
  variable: '--font-inter',
  display: 'swap',
  adjustFontFallback: 'Arial',
});
const fraunces = localFont({
  src: [
    { path: './fonts/fraunces-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './fonts/fraunces-latin-400-italic.woff2', weight: '400', style: 'italic' },
    { path: './fonts/fraunces-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: './fonts/fraunces-latin-500-italic.woff2', weight: '500', style: 'italic' },
    { path: './fonts/fraunces-latin-600-normal.woff2', weight: '600', style: 'normal' },
    { path: './fonts/fraunces-latin-600-italic.woff2', weight: '600', style: 'italic' },
    { path: './fonts/fraunces-latin-700-normal.woff2', weight: '700', style: 'normal' },
    { path: './fonts/fraunces-latin-700-italic.woff2', weight: '700', style: 'italic' },
    { path: './fonts/fraunces-latin-800-normal.woff2', weight: '800', style: 'normal' },
    { path: './fonts/fraunces-latin-800-italic.woff2', weight: '800', style: 'italic' },
  ],
  variable: '--font-serif',
  display: 'swap',
  // 25/11/2026 — Questi dieci file NON si precaricano piu': il browser scarica solo quelli che
  // servono, quando trova del testo che li usa. Precaricati tutti, su ogni pagina, erano ~200 KiB
  // che sul telefono passavano davanti alla cosa piu' grande da disegnare (Lighthouse: LCP).
  // Il titolo della home ha il suo precarico, solo in home: components/home-sections/carattere-del-titolo.ts.
  preload: false,
  adjustFontFallback: 'Times New Roman',
});

// metadataBase: rende assoluti i canonical/openGraph relativi delle pagine
// (es. /product/[id], /category/[slug]). Stessa fonte di robots.ts e sitemap.ts:
// l'indirizzo pubblico si calcola in UN posto solo — lib/env.ts — perché quando
// ognuno dei tre teneva la sua copia col ripiego su localhost, bastava la
// variabile mancante su Vercel per dire a Google che il sito sta su un computer
// che non esiste.
const { url: APP_URL, fonte: FONTE_APP_URL } = indirizzoPubblico();

if (FONTE_APP_URL === 'dominio-di-riserva') {
  // Il codice dice ad alta voce quale indirizzo sta usando e perché: senza
  // questa riga la configurazione sbagliata resta muta e il sito sembra sano.
  console.warn(
    `[MyCity] NEXT_PUBLIC_APP_URL non è impostata: il sito si presenta come ${APP_URL}. Impostala nel progetto Vercel.`,
  );
}

/**
 * 3/9/2026 — OGNI PAGINA SI COSTRUISCE AL MOMENTO DELLA RICHIESTA.
 *
 * Non è una scelta di velocità: è la condizione perché il sito abbia il suo
 * JavaScript. La regola di sicurezza che il portiere (`middleware.ts`) mette su
 * ogni risposta accetta soltanto gli script che portano una parola d'ordine
 * diversa a ogni richiesta. Next sa scrivere quella parola dentro i tag
 * `<script>` solo mentre costruisce la pagina per QUELLA richiesta.
 *
 * Una pagina preparata in anticipo viene scritta prima che la parola d'ordine
 * esista. I suoi script non ce l'hanno, il browser li rifiuta tutti, e al
 * cliente arriva un guscio morto: niente carrello, niente accesso, niente
 * cassa. È successo davvero: in una build di produzione erano così tutte e 95
 * le pagine preparate in anticipo — l'accesso, la registrazione, la ricerca, i
 * negozi, il carrello, la cassa, il pannello del negoziante e quello di chi
 * amministra. In sviluppo non si vedeva, perché lì la regola è più larga.
 *
 * Quindi le due cose devono restare d'accordo: finché la regola chiede una
 * parola d'ordine per ogni richiesta, ogni pagina va costruita a ogni
 * richiesta. Questa riga è il lato «costruita a ogni richiesta», e sta nel
 * riquadro principale perché valga anche per le pagine che nasceranno domani:
 * chi ne aggiunge una non deve ricordarsi di niente.
 *
 * Se un giorno si volesse tornare alle pagine preparate in anticipo, va tolta
 * PRIMA la parola d'ordine dalla regola di sicurezza — non questa riga.
 * A guardia dei due lati c'è
 * `tests/unit/nessuna-pagina-arriva-senza-javascript.test.ts`.
 */
export const dynamic = 'force-dynamic';

/** R10-001 — Il manifest solo con l'app installabile accesa; il link lo scrive il <head> qui sotto. */
const MANIFEST = APP_INSTALLABILE_ACCESA ? { manifest: '/manifest.json' } : null;

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),
  title: 'MyCity Piacenza — Marketplace dei negozi della tua città',
  // 29/10/2026 — Senza abbigliamento, che al lancio non c'è (catalogo.categorie): il testo vive in lib/site-branding.
  description: DESCRIZIONE_DEL_SITO,
  // 31/10/2026 — App installabile spenta al lancio (APP_INSTALLABILE_ACCESA): niente manifest.
  // 12/11/2026 (R10-001) — Il manifest e l'icona Apple NON stanno piu' qui: il layout e'
  // force-dynamic e Next 15.5 manda in streaming i metadata, cioe' li scrive nel <body>.
  // Chrome il manifest lo cerca solo fra i figli del <head> («no-manifest»): niente app
  // installabile. Stanno nel <head> scritto a mano qui sotto.
  icons: {
    // Prima il favicon classico: e' l'indirizzo che i lettori piu' vecchi e
    // parecchi aggregatori chiedono da soli (/favicon.ico), e fino a oggi
    // rispondeva 404 perche' il file non esisteva. Poi l'SVG, che i browser
    // moderni preferiscono perche' resta nitido a qualsiasi misura.
    icon: [
      { url: '/favicon.ico', sizes: '16x16 32x32 48x48', type: 'image/x-icon' },
      { url: '/icon-192.svg', type: 'image/svg+xml' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
  },
  // S10 (5/11/2026) — Il canonical «/» stava qui, e Next lo passa a ogni pagina
  // che non ne scrive uno suo: Categorie, Novità, Più venduti, Piccoli prezzi e
  // Promozioni dicevano a Google di essere una copia della home. Adesso il
  // canonical della home lo dichiara app/page.tsx; le altre pagine, se non lo
  // dichiarano, non ne hanno uno falso. Per lo stesso motivo og:url non e' qui.
  openGraph: {
    title: 'MyCity Piacenza — Marketplace dei negozi della tua città',
    // 30/10/2026 (ondata 18) — Diceva «Consegna rapida, pagamento alla consegna.», mentre la descrizione
    // per Google e l'immagine dell'anteprima dicono «all'ora che scegli»: la frase è una sola.
    description: DESCRIZIONE_DEL_SITO,
    type: 'website',
    locale: 'it_IT',
    siteName: 'MyCity',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'MyCity Piacenza',
    description: DESCRIZIONE_DEL_SITO,
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  themeColor: '#C0492C',
  /*
   * 6/9/2026 — LA «ZONA SICURA» DELL'IPHONE ERA SCRITTA DAPPERTUTTO E NON
   * VALEVA DA NESSUNA PARTE.
   *
   * In fondo agli iPhone senza tasto casa c'è la barra grigia con cui si torna
   * alla schermata Home. Il telefono sa quanto è alta e lo dice al sito con
   * `env(safe-area-inset-bottom)`. Le due barre che chiudono un acquisto — la
   * «Conferma ordine» in cassa e la «Aggiungi al carrello» sulla scheda
   * prodotto — quella misura la chiedevano già, e così la barra a schede, i
   * pannelli che salgono dal basso e la scheda del fattorino.
   *
   * Solo che il telefono quella misura la dà a zero finché la pagina non
   * dichiara di volersi prendere tutto lo schermo, bordi arrotondati inclusi.
   * La dichiarazione è questa riga, e non c'era in nessun punto del progetto.
   * Risultato: tutti quei conti valevano zero e i due pulsanti che chiudono
   * l'acquisto finivano sotto la barra grigia, dove il dito preme e non
   * succede niente.
   *
   * Si può accendere adesso perché la misura ha una casa sola: la conta
   * `bottom` una volta (lib/ui/barra-in-fondo.ts) e il padding non la conta
   * più. Prima di quel lavoro, accendere questa riga l'avrebbe contata due
   * volte e la barra sarebbe rimasta staccata dal fondo.
   */
  viewportFit: 'cover',
};

// Schema markup Organization a livello di sito
const orgSchema = {
  '@context': 'https://schema.org',
  '@type': 'OnlineStore',
  name: 'MyCity Piacenza',
  // Senza `url` lo schema descrive un negozio senza indirizzo: Google non sa a
  // quale sito attaccarlo. Stessa fonte del canonical, mai una copia a parte.
  url: APP_URL,
  description: 'Marketplace dei negozi locali di Piacenza con consegna a domicilio.',
  areaServed: {
    '@type': 'City',
    name: 'Piacenza',
    address: { '@type': 'PostalAddress', addressLocality: 'Piacenza', addressRegion: 'PC', addressCountry: 'IT' },
  },
};

// Preconnect ai domini critici per latenza primo paint
// Esperti: Performance Engineer: "preconnect = -100-300ms LCP"
const SUPABASE_HOST = (() => {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    return url ? new URL(url).origin : '';
  } catch { return ''; }
})();

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // i18n: locale rilevato da cookie NEXT_LOCALE + Accept-Language (vedi i18n.ts)
  const locale = await getLocale();
  const messages = await getMessages();
  // Un precarico non riuscito non ferma la pagina: menu, piede e vetrina leggono dal browser come prima.
  const precarico = await precaricoDelSito().catch(() => undefined);
  // Il banner dei cookie parte aperto dal server quando manca una scelta valida (components/CookieBanner.tsx).
  const vasoDeiCookie = await cookies();
  const bannerCookieAperto = !sceltaNelCookie(vasoDeiCookie.get(CONSENT_COOKIE)?.value);
  // 29/11/2026 — La modalità notturna (lib/design/tema-notturno.ts): la pagina arriva già scura, senza
  // lampo bianco e senza uno script nel <head> (la regola di sicurezza ne accetta solo con la parola d'ordine).
  const notte = vasoDeiCookie.get(COOKIE_TEMA)?.value === TEMA_SCURO;

  return (
    <html
      lang={locale}
      suppressHydrationWarning
      className={`${inter.variable} ${fraunces.variable}`}
      {...(notte ? { [ATTRIBUTO_TEMA]: TEMA_SCURO } : {})}
    >
      <head>
        {SUPABASE_HOST && <link rel="preconnect" href={SUPABASE_HOST} crossOrigin="anonymous" />}
        <link rel="preconnect" href="https://js.stripe.com" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://api.stripe.com" />
        <link rel="dns-prefetch" href="https://challenges.cloudflare.com" />
        {/* R10-001 — Qui e non nei metadata: nel <body> Chrome non li legge (vedi sopra). */}
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        {MANIFEST && <link rel="manifest" href={MANIFEST.manifest} />}
      </head>
      {/*
        6/9/2026, secondo giro — DELLA «ZONA SICURA» LEGGEVAMO SOLO IL BORDO DI SOTTO.
        Accendendo `viewportFit: 'cover'` qui sopra, `env(safe-area-inset-*)` smette di
        valere zero su un iPhone senza tasto casa. Il commento della viewport elenca chi
        consuma il bordo DI SOTTO, e va bene. Il problema e' quello che non elencava:
        `safe-area-inset-left` e `safe-area-inset-right` non comparivano in nessun file
        del progetto. Col telefono ruotato, il notch e l'angolo arrotondato si mangiano
        44 punti per lato, e il padding piu' largo che abbiamo e' 24 (`sm:px-6`): il
        marchio in alto a sinistra e i comandi account/carrello in alto a destra
        finivano sotto il bordo. E chi ruota il telefono spesso lo ruota apposta — e'
        uno dei modi con cui chi vede poco si ingrandisce le cose.
        Sta sul <body> e non su un contenitore: la barra in alto e' `relative` sul
        telefono e `md:sticky` sul computer, cioe' resta nel flusso del documento e il
        padding del body la protegge. Il bordo di sotto NON si tocca qui: quello ha gia'
        la sua casa in app/globals.css e in lib/ui/barra-in-fondo.ts, e contarlo due
        volte era il difetto di agosto.
      */}
      <body
        className={`${inter.className} bg-cream-100 text-ink-800`}
        style={{
          paddingLeft: 'env(safe-area-inset-left, 0px)',
          paddingRight: 'env(safe-area-inset-right, 0px)',
        }}
      >
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:bg-primary-700 focus:text-white focus:px-4 focus:py-2 focus:rounded-lg focus:font-semibold"
        >
          Vai al contenuto principale
        </a>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(orgSchema) }}
        />
        <NextIntlClientProvider locale={locale} messages={messages}>
          <QueryProvider>
            <HydrationBoundary state={precarico}>
            <Navbar />
            <SellerShoppingBanner />
            <WelcomeCreditBanner />
            <main id="main-content" className="contenuto-almeno-una-schermata">{children}</main>
            <Footer />
            <MobileTabBar />
            {/* 30/11/2026 00:38 — Qui c'era il pulsante tondo dell'assistenza (la cuffietta in
                basso a destra, sopra la barra delle schede). Nicola lo ha fatto togliere da
                tutto il sito, account del cliente compreso. Chi deve scrivere ha la pagina
                Contatti (modulo e WhatsApp) e l'Aiuto. La prova che non torni da solo:
                tests/unit/il-pulsante-tondo-dell-assistenza-non-c-e-piu.test.ts */}
            <DailyCheckIn />
            <CartCrossDeviceSync />
            {/* 25/11/2026 — Più account sullo stesso dispositivo (lib/account/piu-account.ts). */}
            <RicordaAccount />
            <BuyerOnboardingTour />
            {APP_INSTALLABILE_ACCESA && <PWAInstallBanner />}
            </HydrationBoundary>
          </QueryProvider>
          <ToastProvider />
          <ConfirmDialogHost />
          <SbloccaScorrimentoAlCambioPagina />
          <CookieBanner apertoDalServer={bannerCookieAperto} />
        </NextIntlClientProvider>
        <Suspense fallback={null}>
          <GoogleAnalytics />
        </Suspense>
        <Suspense fallback={null}>
          <ActivityTracker />
        </Suspense>
        <Suspense fallback={null}>
          <PostHogProvider />
        </Suspense>
        {/* Registrazione e accesso via Google: gli eventi del funnel li emette
            questo, perché la rotta di ritorno gira sul server. */}
        <Suspense fallback={null}>
          <EventiAccessoOAuth />
        </Suspense>
        <SentryProvider />
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
