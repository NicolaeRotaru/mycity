'use client';

import { riepilogoRecensioni } from './riepilogo-recensioni';
import { useId, useRef, useState } from 'react';
import type { SiteSection } from '@/lib/store-site';
import type { SectionContext } from './SectionContext';
import HeroSection from './HeroSection';
import ContactSection from './ContactSection';
import HoursSection from './HoursSection';
import ReviewsSection from './ReviewsSection';
import FeaturedSection from './FeaturedSection';
import PromotionsSection from './PromotionsSection';
import ProductGridSection from './ProductGridSection';
/**
 * 22/8/2026 — LA LIBRERIA DI PULIZIA NON VIAGGIA SU OGNI VETRINA.
 *
 * `RichTextSection` importa `isomorphic-dompurify`, che è pesante. Importata in modo diretto
 * finiva nel pacchetto di OGNI vetrina, anche di quelle senza un solo blocco di testo ricco.
 * Caricata con `dynamic` ha un pezzo di pacchetto suo, scaricato solo da chi ha il blocco.
 *
 * La pulizia dell'HTML non si toglie dal disegno: il contenuto scritto PRIMA che la pulizia in
 * scrittura esistesse resterebbe senza rete.
 *
 * R05-008 — NIENTE `ssr: false`: il blocco si disegna anche sul server, e lì la pulizia gira
 * (isomorphic-dompurify) PRIMA che l'HTML parta. Così il testo scritto dal negozio sta nell'HTML
 * che leggono Google e chi non ha JavaScript, la pagina non scatta quando il blocco compare, e
 * sul client la pulizia resta come difesa in profondità. Il pacchetto resta leggero.
 */
import dynamic from 'next/dynamic';

const RichTextSection = dynamic(() => import('./RichTextSection'));
import BannerSection from './BannerSection';
import CollectionSection from './CollectionSection';
import GallerySection from './GallerySection';
import VideoSection from './VideoSection';
import FaqSection from './FaqSection';

/** Mappa una singola sezione (unione discriminata) al suo componente. */
function RenderSection({
  section,
  ctx,
  onProductCount,
}: {
  section: SiteSection;
  ctx: SectionContext;
  /** Notifica al contenitore tab il numero di prodotti visibili (per il badge "Prodotti · N"). */
  /** R11-012 — `null` = «non so» (vedi ProductGrid). */
  onProductCount?: (count: number | null) => void;
}) {
  switch (section.type) {
    case 'hero':
      return <HeroSection config={section.config} ctx={ctx} />;
    case 'contact':
      return <ContactSection ctx={ctx} />;
    case 'hours':
      return <HoursSection ctx={ctx} />;
    case 'reviews':
      return <ReviewsSection ctx={ctx} />;
    case 'featured':
      return <FeaturedSection ctx={ctx} />;
    case 'promotions':
      return <PromotionsSection ctx={ctx} />;
    case 'productGrid':
      return <ProductGridSection ctx={ctx} onProductCount={onProductCount} />;
    case 'richText':
      return <RichTextSection config={section.config} />;
    case 'banner':
      return <BannerSection config={section.config} ctx={ctx} />;
    case 'collection':
      return <CollectionSection config={section.config} ctx={ctx} />;
    case 'gallery':
      return <GallerySection config={section.config} ctx={ctx} />;
    case 'video':
      return <VideoSection config={section.config} ctx={ctx} />;
    case 'faq':
      return <FaqSection config={section.config} ctx={ctx} />;
    default:
      // Tipo sconosciuto (forward-compat): salta silenziosamente.
      return null;
  }
}

/* ============================================================================
 * Raggruppamento in TAB — Prodotti / Info & orari / Recensioni
 *
 * Le tab sono una pura riorganizzazione di PRESENTAZIONE: la lista di sezioni
 * resta quella risolta e ORDINATA dal motore di configurazione (enabledSections).
 * Ogni sezione non-hero finisce in ESATTAMENTE una tab, così nessuna sezione
 * configurata viene persa. Le tab vuote si nascondono (es. pagine senza
 * recensioni). L'hero resta sempre sopra le tab.
 * ========================================================================== */

type TabKey = 'prodotti' | 'info' | 'recensioni';

/** A quale tab appartiene una sezione. Default: "prodotti" (contenuti/catalogo). */
function tabForSection(type: SiteSection['type']): TabKey {
  if (type === 'hours' || type === 'contact') return 'info';
  if (type === 'reviews') return 'recensioni';
  return 'prodotti';
}

const TAB_LABEL: Record<TabKey, string> = {
  prodotti: 'Prodotti',
  info: 'Info & orari',
  recensioni: 'Recensioni',
};

const TAB_ORDER: TabKey[] = ['prodotti', 'info', 'recensioni'];

/**
 * Etichetta della tab con conteggio per-sezione, allineata al mockup
 * ("Prodotti · N", "Recensioni · N"). Il conteggio prodotti arriva dalla griglia
 * (post-filtro server) via callback; finché non è noto la tab resta senza numero.
 * "Info & orari" non ha un conteggio sensato → resta senza badge.
 */
function tabLabel(t: TabKey, ctx: SectionContext, productCount: number | null): string {
  if (t === 'recensioni') return `${TAB_LABEL.recensioni} · ${riepilogoRecensioni(ctx)?.totale ?? 0}`;
  if (t === 'prodotti' && productCount !== null) return `${TAB_LABEL.prodotti} · ${productCount}`;
  return TAB_LABEL[t];
}

function SectionTabs({ sections, ctx }: { sections: SiteSection[]; ctx: SectionContext }) {
  const baseId = useId();
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  // Conteggio prodotti visibili (per "Prodotti · N"), riportato dalla griglia.
  const [productCount, setProductCount] = useState<number | null>(null);

  // Partiziona mantenendo l'ordine originale dentro ogni gruppo.
  const groups: Record<TabKey, SiteSection[]> = { prodotti: [], info: [], recensioni: [] };
  for (const s of sections) groups[tabForSection(s.type)].push(s);

  const visibleTabs = TAB_ORDER.filter((t) => groups[t].length > 0);

  const [active, setActive] = useState<TabKey>(visibleTabs[0] ?? 'prodotti');
  const current = visibleTabs.includes(active) ? active : (visibleTabs[0] ?? 'prodotti');

  // Una sola tab attiva: niente barra, rende direttamente le sezioni.
  if (visibleTabs.length <= 1) {
    return (
      <>
        {sections.map((s) => (
          <RenderSection key={s.id} section={s} ctx={ctx} onProductCount={setProductCount} />
        ))}
      </>
    );
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const idx = visibleTabs.indexOf(current);
    let next = idx;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % visibleTabs.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + visibleTabs.length) % visibleTabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = visibleTabs.length - 1;
    else return;
    e.preventDefault();
    const key = visibleTabs[next];
    setActive(key);
    tabRefs.current[key]?.focus();
  };

  return (
    <div className="space-y-4">
      {/*
        6/9/2026 — Le tre schede portano i conteggi («Prodotti · 24»,
        «Recensioni · 12») e a 360 pixel di schermo non ci stavano: l'etichetta
        andava a capo dentro il bottone e la barra si spezzava su due righe.
        Ora scorre di lato come il menu del negozio (StoreNav) invece di
        comprimersi.
      */}
      <div
        role="tablist"
        aria-label="Sezioni del negozio"
        className="flex gap-1 overflow-x-auto scrollbar-hide border-b border-cream-300"
      >
        {visibleTabs.map((t) => {
          const selected = t === current;
          return (
            <button
              key={t}
              ref={(el) => {
                tabRefs.current[t] = el;
              }}
              type="button"
              role="tab"
              id={`${baseId}-tab-${t}`}
              aria-selected={selected}
              aria-controls={`${baseId}-panel-${t}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(t)}
              onKeyDown={onKeyDown}
              className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-sans transition-colors ${
                selected
                  ? 'font-bold text-ink-900'
                  : 'border-transparent font-medium text-ink-500 hover:text-ink-800'
              }`}
              // L'accent del negozio colora SOLO la sottolineatura: il testo resta
              // ink-900 (classe), così il contrasto è garantito anche con accent pallidi.
              style={selected ? { borderColor: ctx.accent } : undefined}
            >
              {tabLabel(t, ctx, productCount)}
            </button>
          );
        })}
      </div>

      {visibleTabs.map((t) => (
        <div
          key={t}
          role="tabpanel"
          id={`${baseId}-panel-${t}`}
          aria-labelledby={`${baseId}-tab-${t}`}
          hidden={t !== current}
          // La tab "Info & orari" affianca Orari + Dove siamo in due colonne; le
          // altre impilano le sezioni rispettando lo spacing del contenitore.
          // 12/11/2026 (R02-023) — La classe `grid` vinceva sull'attributo hidden: il pannello «Info &
          // orari» restava visibile sotto qualunque scheda. Il pannello nascosto non ha classi di
          // impaginazione, solo `hidden`.
          className={t !== current ? 'hidden' : t === 'info' ? 'grid gap-4 sm:grid-cols-2 sm:items-start' : 'space-y-4'}
        >
          {groups[t].map((s) => (
            <RenderSection key={s.id} section={s} ctx={ctx} onProductCount={setProductCount} />
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * Renderizza in ordine le sezioni (già filtrate sulle attive) di una pagina vetrina.
 *
 * Con `tabs` (pagina home) le sezioni non-hero vengono raggruppate nelle tab
 * Prodotti / Info & orari / Recensioni — pura riorganizzazione di presentazione che
 * preserva ordine e visibilità decisi dal negozio. L'hero resta sempre in testa.
 * Senza `tabs` (pagine custom) il comportamento è quello classico: sezioni in
 * sequenza come figli diretti del contenitore (space-y) via Fragment.
 */
export default function SectionRenderer({
  sections,
  ctx,
  tabs = false,
}: {
  sections: SiteSection[];
  ctx: SectionContext;
  tabs?: boolean;
}) {
  if (!tabs) {
    return (
      <>
        {sections.map((s) => (
          <RenderSection key={s.id} section={s} ctx={ctx} />
        ))}
      </>
    );
  }

  const hero = sections.filter((s) => s.type === 'hero');
  const rest = sections.filter((s) => s.type !== 'hero');

  return (
    <>
      {hero.map((s) => (
        <RenderSection key={s.id} section={s} ctx={ctx} />
      ))}
      <SectionTabs sections={rest} ctx={ctx} />
    </>
  );
}
