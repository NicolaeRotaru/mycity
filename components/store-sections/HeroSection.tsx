'use client';

import { riepilogoRecensioni } from './riepilogo-recensioni';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import Image from 'next/image';
import type { LucideIcon } from 'lucide-react';
import { ArrowLeft, ChevronDown, Instagram, Facebook, Globe, MessageCircle, Music2, Star, MapPin, Truck } from 'lucide-react';
import StoreStoryRing from '@/components/StoreStoryRing';
import StoreMediaCarousel, { type StoreMediaItem } from '@/components/StoreMediaCarousel';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';
import { isVerifiedStore } from '@/lib/store-trust';
import caricatoreFotoRemote from '@/lib/image-loader';
import { fotoDelNegozio } from '@/lib/media/foto-del-negozio';
import { coverClassName, socialLinks, badgeLabel } from '@/lib/store-customization';
import { apertoAdesso, chiusoIlGiorno, streetFromAddress, type StoreHours } from '@/lib/store-hours';
import { consegnaDellaVetrina, vetrinaChiedeLaVeloce } from '@/lib/promessa-consegna';
import { useOraDiPiacenza, useVeloceDelNegozio } from '@/components/ui/DeliveryCutoff';
import type { SectionConfig, SectionContext } from './SectionContext';
import { ALTEZZA_COPERTINA } from './misure-vetrina';
import { firmaDi, tokenCss } from '@/lib/armonia';
import TramaNascosta from '@/components/armonia/TramaNascosta';

/**
 * ARMONIA NASCOSTA nella pagina del negozio (Nicola, 28/11/2026, primo passo del piano): ogni negozio ha la
 * sua firma, dal nome e dal giorno d'iscrizione a Piacenza (la stessa della bozza del suo sito). Quando non
 * c'è una foto di copertina, nel fondo colorato compare la trama della firma: nella parte alta, che sfuma
 * prima del nome scritto in basso. Sopra una foto non si mette niente.
 */
const COPERTINA_SENZA_TESTO = 'linear-gradient(to bottom, #000 0%, #000 30%, transparent 62%)';

const SOCIAL_ICON: Record<string, LucideIcon> = {
  instagram: Instagram,
  facebook: Facebook,
  tiktok: Music2,
  whatsapp: MessageCircle,
  website: Globe,
};

const HOUR_KEYS: (keyof StoreHours)[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/** Iniziali del negozio per il logo-tile di fallback (max 2 lettere). */
function initials(name?: string | null): string {
  if (!name) return '·';
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

/**
 * Copertina full-bleed: cover/media con gradiente scuro in basso, nome serif in
 * bianco sovrapposto, logo-tile arrotondato, riga meta (rating · zona) e pill di
 * ritorno + badge "Aperto ora"/"Consegna oggi". Mantiene tutte le opzioni di
 * configurazione (showBadges/showSocials/showDescription) e l'accent del negozio.
 *
 * Fallback senza cover: lo stesso gradiente on-brand scelto dal venditore
 * (coverClassName) riempie l'hero, così l'overlay e il testo restano leggibili.
 */
export default function HeroSection({ config, ctx }: { config: SectionConfig<'hero'>; ctx: SectionContext }) {
  const router = useRouter();
  const { store, customization: custom, accent } = ctx;
  const firma = firmaDi({ nome: store.store_name ?? '', data: store.created_at ? new Date(store.created_at) : null });
  const media = (Array.isArray(store.store_media) ? store.store_media : []) as StoreMediaItem[];
  const street = streetFromAddress(store.store_address);
  const hours = (store.store_hours ?? {}) as StoreHours;
  const hasHours = HOUR_KEYS.some((k) => Array.isArray(hours[k]));
  // R08-002 — Nel giorno che il negozio ha scritto «chiuso» (`store_hours.chiusure`) la pillola dice
  // «Chiuso oggi», come la scheda Orari e la cassa, anche se l'orario della settimana sarebbe aperto.
  const chiusoOggi = chiusoIlGiorno(hours);
  const openNow = apertoAdesso(hours);
  // 30/10/2026 — «Consegna oggi» guardava solo se oggi il negozio aveva un orario: giovedì 29/10
  // alle 20:15 la vetrina di Pane Quotidiano diceva «Chiuso ora» e «Consegna oggi», e il forno
  // aveva chiuso alle 13. Ora lo decide la regola della cassa (`consegnaDellaVetrina`): una fascia
  // di oggi ancora aperta per gli orari del negozio, o il sì della cassa alla veloce; dopo, quello
  // che la cassa offrirà («Consegna domani») o niente. L'ora la legge il browser (`adesso` è
  // `null` nell'HTML del server), come il carrello.
  const adesso = useOraDiPiacenza();
  const veloce = useVeloceDelNegozio(store.id, vetrinaChiedeLaVeloce(store.store_hours, adesso));
  const consegna = consegnaDellaVetrina({ orari: store.store_hours, adesso, veloce });
  const socials = socialLinks(custom);
  const badges = custom.badges ?? [];

  const showBadges = config.showBadges !== false;
  const showSocials = config.showSocials !== false;
  const showDescription = config.showDescription !== false;

  // 29/11/2026 — LA VETRINA DEL NEGOZIO SI APRE E SI CHIUDE. Nicola, dal telefono sulla pagina di Pane Quotidiano:
  // «fai altrettanto con la vetrina dell'azienda». Sul telefono la descrizione e le cinque etichette prendevano
  // tutto il primo schermo, e i prodotti cominciavano sotto. Ora, da telefono, la descrizione lunga si ferma a due
  // righe e le etichette si vedono con «Mostra tutto»; da schermo grande c'è spazio e si vede tutto, con la
  // descrizione a sinistra e le etichette e i social a destra, in sezione aurea (grid-cols-aurea, skill «armonia»).
  // La descrizione intera resta nella pagina (la riga in più è nascosta solo alla vista): Google e chi usa un
  // lettore di schermo la leggono tutta. Prova: tests/unit/la-vetrina-dell-azienda-si-apre-e-si-chiude.test.tsx
  const [tuttoAperto, setTuttoAperto] = useState(false);
  const descrizione = showDescription ? store.store_description : null;
  const etichette = showBadges ? badges : [];
  const daChiudere = (descrizione?.length ?? 0) > 90 || etichette.length > 0;
  const chiuso = daChiudere && !tuttoAperto;
  const conLato = etichette.length > 0 || (showSocials && socials.length > 0);
  const idDescrizione = `descrizione-${store.id}`;
  const idEtichette = `etichette-${store.id}`;

  // 5/11/2026 — media e numero veri (store_review_stats), non le ultime 20.
  const riepilogo = riepilogoRecensioni(ctx);
  const avgRating = riepilogo ? riepilogo.media : null;
  const totaleRecensioni = riepilogo?.totale ?? 0;

  // "dal {anno}": dato reale da profiles.founded_year; renderizzato solo se valido.
  const foundedYear = typeof store.founded_year === 'number' && store.founded_year > 0
    ? store.founded_year
    : null;

  const cover = media.find((m) => m.type === 'image') ?? null;

  // "Categoria" nella riga meta: lo schema profili non ha un campo categoria del
  // negozio, ma i badge sono dati reali scelti dal venditore (tipo attività). Usiamo
  // il primo badge come etichetta-categoria SOLO se presente; altrimenti si omette.
  const category = badges.length > 0 ? badgeLabel(badges[0]) : null;

  return (
    // 29/11/2026 — il tasto «indietro» e i bollini della copertina stanno a `z-20`, lo stesso livello
    // della barra in alto (`z-sticky`): scorrendo la pagina del negozio le passavano sopra, come i loghi
    // di «Tutti i negozi». `isolate` tiene quei livelli dentro la copertina. Prova:
    // tests/unit/i-loghi-dei-negozi-non-passano-sopra-la-barra.test.tsx
    <div className="isolate overflow-hidden rounded-2xl border border-cream-300 bg-white shadow-warm" style={tokenCss(firma)} data-armonia-numero={firma.numero}>
      {/* Striscia colore brand del negozio */}
      <div className="h-1.5" style={{ backgroundColor: accent }} aria-hidden />

      {/* HERO full-bleed (~240px) */}
      <div className={`relative ${ALTEZZA_COPERTINA} overflow-hidden`}>
        {cover ? (
          <Image
            {...fotoDelNegozio(cover.url, 'copertina', { priority: true })}
            alt={`Copertina di ${store.store_name ?? 'questo negozio'}`}
            fill
            loader={caricatoreFotoRemote}
            className="object-cover"
          />
        ) : media.length > 0 ? (
          // Solo video in copertina: riusa il carousel (gestisce i propri controlli).
          <StoreMediaCarousel
            media={media}
            posto="copertina"
            heightClass={ALTEZZA_COPERTINA}
            fallbackClass={coverClassName(custom)}
          />
        ) : (
          // Nessun media: gradiente on-brand scelto dal venditore (fallback grazioso).
          <div className={`relative h-full w-full overflow-hidden ${coverClassName(custom)}`} aria-hidden>
            <TramaNascosta firma={firma} className="text-white" opacita={0.08} maschera={COPERTINA_SENZA_TESTO} />
          </div>
        )}

        {/* Gradiente scuro in basso per leggibilità del nome/meta */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{ background: 'linear-gradient(180deg, rgba(28,26,24,0.12) 0%, rgba(28,26,24,0.78) 100%)' }}
          aria-hidden
        />

        {/* Pill "Indietro" sulla cover */}
        <button
          type="button"
          onClick={() => {
            // 5/11/2026 — Chi apre il link del negozio in una scheda nuova (WhatsApp, Instagram)
            // non ha niente dietro: router.back() non faceva niente, o nei browser delle app usciva
            // dal sito. Con una sola voce di cronologia si va all'elenco dei negozi. (Il referrer
            // non serve: dentro il sito non cambia a ogni pagina.)
            if (window.history.length > 1) router.back();
            else router.push('/stores');
          }}
          className="absolute left-4 top-4 z-20 inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3.5 py-2 text-sm font-semibold text-ink-800 shadow-warm backdrop-blur-sm transition-colors hover:bg-white"
        >
          <ArrowLeft size={16} strokeWidth={2.2} aria-hidden /> Indietro
        </button>

        {/* Badge stato (Aperto/Chiuso ora) + "Consegna oggi" in alto a destra —
            solo con orari reali. «Consegna oggi»/«Consegna domani» li decide
            consegnaDellaVetrina, con le regole della cassa e l'ora del browser. */}
        {hasHours && (
          <div className="absolute right-4 top-4 z-20 flex flex-col items-end gap-1.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-bold shadow-warm ${
                // 3/9/2026 — «Aperto ora» era bianco su olive-500 (#7C8B5A): 3,69 contro
                // il 4,5 che serve a un testo (WCAG 2.1 — 1.4.3, livello AA). Con olive-600
                // (#5A7C42) sale a 4,78. È l'unica informazione della copertina che dice se
                // si può comprare adesso: deve leggersi anche al sole.
                openNow ? 'bg-olive-600 text-white' : 'bg-black/60 text-white'
              }`}
            >
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" aria-hidden />
              {openNow ? 'Aperto ora' : chiusoOggi ? 'Chiuso oggi' : 'Chiuso ora'}
            </span>
            {consegna && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-xs font-bold text-olive-700 shadow-warm backdrop-blur-sm">
                <Truck size={13} strokeWidth={2.4} aria-hidden /> {consegna === 'oggi' ? 'Consegna oggi' : 'Consegna domani'}
              </span>
            )}
          </div>
        )}

        {/* Riga overlay in basso: logo-tile + nome serif + meta */}
        {/* 12/11/2026 (R02-023) — Con `flex-wrap` e il nome largo almeno 200 px, al telefono la riga
            andava a capo: il logo saliva sotto la pillola «Indietro», o usciva dalla copertina ad
            altezza fissa. Logo e nome restano sulla stessa riga: il nome si stringe e va a capo
            dentro la sua colonna, il logo resta in basso. */}
        <div className="absolute inset-x-0 bottom-0 z-10 flex flex-nowrap items-end gap-3 px-4 pb-4 text-white sm:gap-4 sm:px-6 sm:pb-5">
          {/* Logo-tile gradiente arrotondato (con story ring se presente) */}
          <div
            className="shrink-0 rounded-2xl shadow-warm-lg"
            style={!store.store_logo ? { background: `linear-gradient(135deg, ${accent}, color-mix(in srgb, ${accent} 65%, #1C1A18))` } : undefined}
          >
            {store.store_logo ? (
              <StoreStoryRing sellerId={store.id} logoUrl={store.store_logo} storeName={store.store_name} />
            ) : (
              <span
                className="flex h-[72px] w-[72px] items-center justify-center rounded-2xl font-serif text-[28px] font-extrabold text-white"
                aria-hidden
              >
                {initials(store.store_name)}
              </span>
            )}
          </div>

          <div className="min-w-0 flex-1">
            {/* 3/9/2026 — IL NOME DEL NEGOZIO SI TAGLIAVA INVECE DI ANDARE A CAPO.
                Lo `span` col nome aveva `truncate`: una riga sola, il resto via
                con tre puntini. Su un telefono da 375 punti allo `h1` restano
                circa 247 punti — tolti la barra, il riquadro del logo e lo
                spazio in mezzo — che a 28 punti in Fraunces grassetto sono
                quindici lettere scarse: «Salumeria del Borgo» ne ha diciannove
                e finiva mozzata. Il nome del negozio è il titolo della sua
                pagina: si legge intero. `break-words` serve al nome tutto
                attaccato, che senza andrebbe oltre il bordo. */}
            <h1 className="flex flex-wrap items-center gap-2 font-serif text-2xl font-extrabold leading-tight text-white sm:text-[34px]">
              <span className="min-w-0 break-words [overflow-wrap:anywhere] drop-shadow-sm">{store.store_name}</span>
              {isVerifiedStore(store) && (
                <span className="text-white/90">
                  <VerifiedBadge size="md" />
                </span>
              )}
            </h1>
            {/* Riga meta: rating · categoria · "dal {founded_year}" · zona.
                NOTE backend-gated:
                  - "categoria" del negozio non ha colonna nello schema (profiles): renderizzata
                    solo se presente almeno un badge del negozio (dato reale, usato come tag tipo
                    attività); se assente si salta — non si inventa.
                  - "dal {founded_year}" ora è dato reale (profiles.founded_year): renderizzato
                    solo se valorizzato. */}
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-white/90">
              {avgRating !== null && (
                <span className="inline-flex items-center gap-1">
                  <Star size={15} className="fill-accent-300 text-accent-300" aria-hidden />
                  <strong className="text-white">{avgRating.toFixed(1).replace('.', ',')}</strong>
                  <span className="text-white/80">· {totaleRecensioni} {totaleRecensioni === 1 ? 'recensione' : 'recensioni'}</span>
                </span>
              )}
              {category && (
                <span className="inline-flex items-center gap-1 text-white/85">
                  {avgRating !== null && <span aria-hidden>·</span>}
                  {category}
                </span>
              )}
              {foundedYear && (
                <span className="inline-flex items-center gap-1 text-white/85">
                  {(avgRating !== null || category) && <span aria-hidden>·</span>}
                  dal {foundedYear}
                </span>
              )}
              {street && (
                <span className="inline-flex items-center gap-1">
                  {(avgRating !== null || category || foundedYear) && <span aria-hidden>·</span>}
                  <MapPin size={14} aria-hidden /> {street}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Corpo: tagline, descrizione, badge, social. Da telefono si apre e si chiude; da schermo grande due colonne. */}
      <div className={`px-f3 py-f3 ${conLato ? 'sm:grid sm:grid-cols-aurea sm:items-start sm:gap-x-f4' : ''}`}>
        <div className="min-w-0">
          {custom.tagline && <p className="italic text-ink-600">{custom.tagline}</p>}
          {descrizione && (
            <p id={idDescrizione} className={`${custom.tagline ? 'mt-3' : ''} max-w-[60ch] text-base leading-relaxed text-ink-700 ${chiuso ? 'line-clamp-2 sm:line-clamp-none' : ''}`}>{descrizione}</p>
          )}
          {daChiudere && (
            <button
              type="button"
              aria-expanded={!chiuso}
              aria-controls={[descrizione ? idDescrizione : null, etichette.length > 0 ? idEtichette : null].filter(Boolean).join(' ')}
              onClick={() => setTuttoAperto((v) => !v)}
              className="mt-f1 inline-flex items-center gap-1 rounded text-sm font-semibold text-ink-800 underline decoration-ink-300 underline-offset-4 hover:decoration-ink-800 sm:hidden"
            >
              {chiuso ? 'Mostra tutto' : 'Mostra meno'}
              <ChevronDown size={16} aria-hidden className={`transition-transform duration-300 ease-armonia motion-reduce:transition-none ${chiuso ? '' : 'rotate-180'}`} />
            </button>
          )}
        </div>

        {conLato && (
          <div className="min-w-0">
            {etichette.length > 0 && (
              <div id={idEtichette} className={`mt-f2 flex-wrap gap-2 sm:mt-0 ${chiuso ? 'hidden sm:flex' : 'flex'}`}>
                {etichette.map((b) => (
                  <span
                    key={b}
                    className="inline-flex items-center gap-1.5 rounded-full border border-cream-200 bg-cream-100 px-2.5 py-1 text-xs font-medium text-ink-700"
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: accent }} aria-hidden />
                    {badgeLabel(b)}
                  </span>
                ))}
              </div>
            )}

            {showSocials && socials.length > 0 && (
              <div className={`flex items-center gap-2 ${etichette.length > 0 ? 'mt-f2' : 'mt-f2 sm:mt-0'}`}>
                {socials.map((s) => {
                  const Icon = SOCIAL_ICON[s.key] ?? Globe;
                  return (
                    <a
                      key={s.key}
                      href={s.href}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      aria-label={s.label}
                      title={s.label}
                      className="flex h-9 w-9 items-center justify-center rounded-full bg-cream-100 transition-colors hover:bg-cream-200"
                      style={{ color: accent }}
                    >
                      <Icon size={18} aria-hidden />
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
