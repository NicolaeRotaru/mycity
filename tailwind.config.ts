import type { Config } from 'tailwindcss';
import coloriDiSerie from 'tailwindcss/colors';
import plugin from 'tailwindcss/plugin';
import { costruisciTemaNotturno, foglioDellaNotte, type Tavolozza } from './lib/design/tema-notturno';

/**
 * MyCity Design System — "Mediterranean Modern"
 *
 * Palette ispirata ai colori della cucina/mercato italiano:
 *  - terracotta (primary): tegole, cotto, terra dei portici
 *  - cream (background): muri intonacati, pane, lino
 *  - mustard (accent): saffron, zafferano, ocra
 *  - olive (success): verde dei colli piacentini
 *  - charcoal (text): inchiostro tipografico
 *
 * Tutta scelta per evocare "caldo, locale, autentico" invece del freddo
 * "SaaS B2B" della palette indigo/grey precedente.
 */
const configurazione = {
  content: [
    './app/**/*.{js,ts,jsx,tsx}',
    './components/**/*.{js,ts,jsx,tsx}',
    // S10 (5/11/2026) — lib/ scrive classi che finiscono a video (il cuore dei
    // preferiti in lib/design/cuore-preferito.ts, le copertine dei negozi in
    // lib/store-customization.ts): senza scansionarla, fill-secondary-500 e
    // from-ink-700 non venivano generate e il cuore non si riempiva.
    './lib/**/*.{js,ts,jsx,tsx}',
  ],
  // Rete di sicurezza per le classi colore che NON stanno dentro i `content`
  // qui sopra: `lib/` non viene scansionato, ma ci scrive classi che finiscono
  // a video (es. TIER_META in `lib/loyalty.ts` → `text-amber-700`).
  // Tenute solo le tre famiglie davvero usate. Le altre sei (sky, violet,
  // indigo, slate, pink, blue) sono fuori dalla palette del design system e non
  // le usava nessuno: 72 classi — 1584 selettori contando le varianti di
  // opacità, 84 KB di CSS minificato — generate a vuoto, tolte il 6/9/2026.
  // Le dashboard admin non compongono più classi dinamiche: `app/admin/activity`
  // e `app/admin/funnel` usano mappe statiche e lo dichiarano nei commenti.
  safelist: [
    {
      pattern: /(bg|text|border)-(emerald|amber|rose)-(100|200|600|700)/,
    },
  ],
  theme: {
    extend: {
      colors: {
        // Tonalità primaria: terracotta calda (era indigo)
        primary: {
          50:  '#FDF4F1',
          100: '#FAE3DC',
          200: '#F5C5B6',
          300: '#EE9F86',
          400: '#E47A5A',
          500: '#D55F3F',
          600: '#C0492C', // primary brand
          700: '#A03B25',
          800: '#7F2F1F',
          900: '#5C211A',
          950: '#321009',
        },
        // Accent mustard (CTA energetici, badge)
        accent: {
          50:  '#FEF8EC',
          100: '#FDECC8',
          200: '#FBD891',
          300: '#F4BC53',
          400: '#EFA830',
          500: '#E8A33D', // accent brand
          600: '#C4801F',
          700: '#9D621C',
          800: '#7F4F1E',
          900: '#69411C',
        },
        // Olive (status positivi, success, "fresco")
        olive: {
          50:  '#F6F8F1',
          100: '#E9EEDE',
          200: '#D3DCBE',
          300: '#B0C195',
          400: '#8FA672',
          500: '#7C8B5A',
          600: '#5A7C42', // success brand
          700: '#456236',
          800: '#384E2C',
          900: '#2E4127',
        },
        // Cream / sand (background)
        cream: {
          50:  '#FEFCF8',
          100: '#FBF7F0',  // page background
          200: '#F5EDD9',
          300: '#EEDFBA',
          400: '#E6CC95',
          500: '#D9B36F',
        },
        // Surface: base neutra/bianca per le pagine del funnel d'acquisto
        // (Home / Prodotto / Checkout). Grigi caldissimi che convivono con la
        // terracotta senza il "giallo" del cream, così le FOTO risaltano.
        // NON sostituisce cream globalmente: applicato chirurgicamente.
        surface: {
          0:   '#FFFFFF',
          50:  '#FAFAF9',
          100: '#F5F5F4',
          200: '#EAE8E4',
          300: '#D9D6D1',
        },
        // Charcoal (text)
        ink: {
          50:  '#F5F5F4',
          100: '#E7E5E4',
          200: '#D6D3D1',
          300: '#A8A29E',
          // S10 (5/11/2026) — era #78716C: 4,49:1 sul fondo panna, un pelo sotto i
          // 4,5 del testo piccolo. #74706B fa 4,60 sul panna e 4,92 sul bianco.
          400: '#74706B',
          500: '#57534E',
          600: '#44403C',
          700: '#3C3835',
          800: '#2C2A28', // body text
          900: '#1C1A18', // headlines
        },
        // Secondary: burgundy/vino — sister color del primary terracotta,
        // NON la rose Tailwind default (era anti-pattern Mediterranean).
        secondary: {
          50:  '#FDF2F2',
          100: '#FCE0E0',
          200: '#F8C0BF',
          300: '#F09593',
          400: '#E66663',
          500: '#D63E3B',
          600: '#B82A28', // secondary brand
          700: '#962220',
          800: '#7A1F1D',
          900: '#651C1A',
        },
      },
      // Z-index hierarchy esplicita per evitare collisioni.
      // Esperti: SRE: "Stack accidentale è source di bug pesanti.
      // Ogni layer ha un range, ogni range è documentato."
      zIndex: {
        'base':        '0',       // contenuto normale
        'dropdown':    '10',      // dropdown menu interno
        'sticky':      '20',      // navbar, sticky header
        'sidebar':     '25',
        'mobile-nav':  '30',      // MobileTabBar fisso bottom
        'banner':      '35',      // PWAInstallBanner, WelcomeCreditBanner
        'overlay':     '40',      // FAB: assistenza, copilot
        'emergenza':   '45',      // SOS del fattorino: sta sopra ogni altro pulsante
        'modal':       '50',      // Modal portal
        'toast':       '60',      // toast notifications
        'tour':        '70',      // BuyerOnboardingTour
        'skip-link':   '100',     // skip link focus
      },
      fontFamily: {
        // Inter caricato via next/font (--font-inter su <html>); allinea le
        // utility font-sans alla face realmente caricata.
        sans: ['var(--font-inter)', 'Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        serif: ['var(--font-serif)', 'Georgia', 'serif'],
      },
      fontSize: {
        // Step micro mancante dalla ramp Tailwind (design --text-2xs).
        '2xs': '0.625rem',
        // ARMONIA NASCOSTA (Nicola, 28/11/2026): la scala che cresce di 1,618 (16, 26, 42, 68 px).
        // È la linea per ogni lavoro nuovo sul marketplace: chi tocca un titolo usa questi passi.
        'aurea-0': '1rem',
        'aurea-1': '1.625rem',
        'aurea-2': '2.625rem',
        'aurea-3': '4.25rem',
      },
      // ARMONIA NASCOSTA: gli spazi di Fibonacci (8, 13, 21, 34, 55, 89 px) → p-f3, gap-f2, mt-f4…
      // Additivi: non cambiano nessuna classe che c'è già. Skill «armonia» di ad-mycity.
      spacing: {
        f1: '0.5rem',
        f2: '0.8125rem',
        f3: '1.3125rem',
        f4: '2.125rem',
        f5: '3.4375rem',
        f6: '5.5625rem',
      },
      maxWidth: {
        aurea: '61.6875rem', // 987 px, numero di Fibonacci
      },
      gridTemplateColumns: {
        // Testo e foto in sezione aurea: 1,618 a 1, e il contrario.
        aurea: 'minmax(0, 1.618fr) minmax(0, 1fr)',
        'aurea-inversa': 'minmax(0, 1fr) minmax(0, 1.618fr)',
      },
      aspectRatio: {
        // Il rettangolo aureo e i rapporti di Alberti e Palladio, che sono anche i formati di foto e video.
        aurea: '1.618 / 1',
        quinta: '3 / 2',
        quarta: '4 / 3',
      },
      transitionTimingFunction: {
        armonia: 'cubic-bezier(0.382, 0, 0.618, 1)',
      },
      letterSpacing: {
        // Tracking editoriale del design (additivi, nessun override).
        display: '-0.01em',
        editorial: '-0.015em',
        label: '0.04em',
        // S10 (5/11/2026) — `tracking-wide` di Tailwind vale 0.025em, mentre il
        // token del design per le maiuscole (--tracking-wide) e' 0.04em: lo
        // stesso nome diceva due misure, e 37 etichette maiuscole scritte con
        // `tracking-wide` respiravano diverso da quelle con `tracking-label`.
        // Adesso i due nomi coincidono.
        wide: '0.04em',
      },
      borderRadius: {
        // Bordi un filo più morbidi (era 0.5rem default)
        sm: '0.375rem',
        DEFAULT: '0.5rem',
        lg: '0.75rem',
        xl: '1rem',
        '2xl': '1.25rem',
      },
      boxShadow: {
        // Shadow tinte calde (rgba terracotta), non grigie neutre
        'warm-sm':  '0 1px 2px 0 rgba(192, 73, 44, 0.05)',
        'warm':     '0 4px 12px -2px rgba(192, 73, 44, 0.08), 0 2px 4px -1px rgba(192, 73, 44, 0.04)',
        'warm-lg':  '0 12px 32px -8px rgba(192, 73, 44, 0.15), 0 4px 8px -2px rgba(192, 73, 44, 0.06)',
        'warm-xl':  '0 24px 48px -12px rgba(192, 73, 44, 0.22)',
        // Ombre neutre per il canvas bianco/surface (le warm-* su bianco puro
        // risultano "fangose"): inchiostro tenue invece di terracotta.
        'sm-neutral': '0 1px 2px 0 rgba(28, 26, 24, 0.06)',
        'card':       '0 1px 3px rgba(28, 26, 24, 0.08), 0 4px 12px -4px rgba(28, 26, 24, 0.10)',
      },
      animation: {
        // Micro-interazioni
        'heart-beat':  'heartBeat 0.6s ease-in-out',
        'confetti':    'confetti 1s ease-out',
        'shimmer':     'shimmer 2s linear infinite',
        'pulse-soft':  'pulseSoft 2.5s ease-in-out infinite',
        'slide-up':    'slideUp 260ms cubic-bezier(0.16, 1, 0.3, 1)',
        'slide-down':  'slideDown 260ms cubic-bezier(0.16, 1, 0.3, 1)',
        'fade-in':     'fadeIn 200ms ease-out',
        'pop-in':      'popIn 240ms cubic-bezier(0.16, 1, 0.3, 1)',
        'progress-fill': 'progressFill 600ms cubic-bezier(0.16, 1, 0.3, 1)',
      },
      keyframes: {
        heartBeat: {
          '0%, 100%':  { transform: 'scale(1)' },
          '30%':       { transform: 'scale(1.4)' },
          '60%':       { transform: 'scale(0.95)' },
        },
        confetti: {
          '0%':   { transform: 'translateY(0) rotate(0)', opacity: '1' },
          '100%': { transform: 'translateY(-120px) rotate(720deg)', opacity: '0' },
        },
        shimmer: {
          '0%':   { backgroundPosition: '-1000px 0' },
          '100%': { backgroundPosition: '1000px 0' },
        },
        pulseSoft: {
          '0%, 100%': { opacity: '1' },
          '50%':      { opacity: '0.6' },
        },
        slideUp: {
          from: { transform: 'translateY(100%)' },
          to:   { transform: 'translateY(0)' },
        },
        slideDown: {
          from: { transform: 'translateY(-100%)' },
          to:   { transform: 'translateY(0)' },
        },
        fadeIn: {
          from: { opacity: '0' },
          to:   { opacity: '1' },
        },
        popIn: {
          from: { opacity: '0', transform: 'scale(0.92) translateY(8px)' },
          to:   { opacity: '1', transform: 'scale(1) translateY(0)' },
        },
        progressFill: {
          from: { width: '0%' },
        },
      },
    },
  },
  plugins: [require('tailwind-scrollbar-hide')],
} satisfies Config;

/**
 * LA MODALITÀ NOTTURNA (29/11/2026, Nicola) — lib/design/tema-notturno.ts.
 *
 * Le rampe qui sopra restano la fonte dei colori, scritte in esadecimale (le prove le leggono da qui), e
 * `theme.extend.colors` resta quella tavolozza. Le utilità invece leggono variabili: `bg-white` è
 * `rgb(var(--fondo-white) / 1)`, `text-ink-800` è `rgb(var(--tinta-ink-800) / 1)`, e così bordi, anelli,
 * icone e sfumature. Di giorno le variabili valgono gli stessi esadecimali, quindi il sito
 * chiaro non cambia di un pixel; con `data-tema="scuro"` su <html> valgono la notte.
 * Le famiglie di serie che il sito usa davvero (rose, amber, red, emerald, gray, green) seguono la stessa
 * strada: le altre restano quelle di Tailwind.
 */
function conTemaNotturno(c: typeof configurazione): Config {
  const prestiti: Tavolozza = {
    rose: coloriDiSerie.rose, amber: coloriDiSerie.amber, red: coloriDiSerie.red,
    emerald: coloriDiSerie.emerald, gray: coloriDiSerie.gray, green: coloriDiSerie.green,
  };
  const tema = costruisciTemaNotturno(c.theme.extend.colors as unknown as Tavolozza, prestiti);
  return {
    ...c,
    theme: {
      ...c.theme,
      extend: {
        ...c.theme.extend,
        // `colors` resta la tavolozza del giorno, in esadecimale: la leggono le prove del contrasto e chi
        // vuole sapere «che colore è primary-700». Le classi invece leggono le variabili, utilità per utilità.
        backgroundColor: tema.fondi,
        gradientColorStops: tema.fondi,
        textColor: tema.colori,
        borderColor: { ...tema.colori, DEFAULT: tema.colori.gray['200'] },
        divideColor: { ...tema.colori, DEFAULT: tema.colori.gray['200'] },
        ringColor: tema.colori,
        ringOffsetColor: tema.colori,
        outlineColor: tema.colori,
        placeholderColor: tema.colori,
        caretColor: tema.colori,
        accentColor: tema.colori,
        textDecorationColor: tema.colori,
        boxShadowColor: tema.colori,
        fill: tema.colori,
        stroke: tema.colori,
      },
    },
    plugins: [...c.plugins, plugin(({ addBase }) => addBase(foglioDellaNotte(tema)))],
  };
}

export default conTemaNotturno(configurazione);
