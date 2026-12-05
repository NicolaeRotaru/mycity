'use client';

import { CONSEGNA_ALL_ORA_CHE_SCEGLI } from '@/lib/promessa-consegna';
import { FRASE_RESO } from '@/lib/promesse-pubbliche';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import {
  Banknote, Truck, Lock, RotateCcw, Mail, Phone, MapPin, MessageCircle,
  Shirt, Apple, Home as HomeIcon, Smartphone, BookOpen,
  Sparkles, Leaf, Gamepad2, Trophy, LayoutGrid, Tag, ChevronDown,
  type LucideIcon,
} from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { useProfile } from './hooks/useProfile';
import { useBranding } from './hooks/useBranding';
import NewsletterForm from './NewsletterForm';
import { domandaCategoriePiene, soloLePiene } from './CategoryShowcase';
import { domandaAlberoCategorie } from './CategoryBar';
import { rigaIdentita, titolare } from '@/lib/legal/titolare';
import { linkWhatsApp } from '@/lib/contatto-whatsapp';
import { indirizzoContatto, mailtoContatto } from '@/lib/contatti-pubblici';
import { NEWSLETTER_ACCESA } from '@/lib/funzioni-al-lancio';
import { FIRMA_MYCITY } from '@/lib/armonia/firma';
import TramaNascosta from '@/components/armonia/TramaNascosta';
import LunaDiOggi from '@/components/armonia/LunaDiOggi';
import InterruttoreNotturno from '@/components/account/InterruttoreNotturno';
import SigilloNascosto from '@/components/armonia/SigilloNascosto';

const SOCIALS = [
  {
    name: 'Facebook',
    href: 'https://www.facebook.com/mycitypiacenza',
    color: 'hover:bg-[#1877F2]',
    svg: (
      <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4">
        <path d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.1 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047V9.413c0-3.017 1.792-4.683 4.533-4.683 1.312 0 2.686.235 2.686.235v2.97h-1.514c-1.491 0-1.956.93-1.956 1.886v2.262h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.1 24 12.073z" />
      </svg>
    ),
  },
  {
    name: 'Instagram',
    href: 'https://www.instagram.com/mycitypiacenza',
    color: 'hover:bg-primary-700',
    svg: (
      <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4">
        <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z" />
      </svg>
    ),
  },
  {
    name: 'TikTok',
    href: 'https://www.tiktok.com/@mycitypiacenza',
    color: 'hover:bg-black',
    svg: (
      <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4">
        <path d="M19.59 6.69a4.83 4.83 0 01-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 01-5.2 1.74 2.89 2.89 0 012.31-4.64 2.93 2.93 0 01.88.13V9.4a6.84 6.84 0 00-1-.05A6.33 6.33 0 005.8 20.1a6.34 6.34 0 0010.86-4.43V8.79a8.16 8.16 0 004.77 1.52V6.85a4.85 4.85 0 01-1.84-.16z" />
      </svg>
    ),
  },
  {
    name: 'X',
    href: 'https://x.com/mycitypiacenza',
    color: 'hover:bg-black',
    svg: (
      <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4">
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
      </svg>
    ),
  },
  {
    name: 'LinkedIn',
    href: 'https://www.linkedin.com/company/mycitypiacenza',
    color: 'hover:bg-[#0A66C2]',
    svg: (
      <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4">
        <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.852 3.37-1.852 3.601 0 4.267 2.37 4.267 5.455v6.288zM5.337 7.433a2.062 2.062 0 01-2.063-2.065 2.063 2.063 0 112.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
      </svg>
    ),
  },
  {
    name: 'YouTube',
    href: 'https://www.youtube.com/@mycitypiacenza',
    color: 'hover:bg-[#FF0000]',
    svg: (
      <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4">
        <path d="M23.498 6.186a3.016 3.016 0 00-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 00.502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 002.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 002.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
      </svg>
    ),
  },
  {
    name: 'WhatsApp',
    // Il numero arriva dalla variabile d'ambiente. Se non c'è, questa voce viene filtrata via
    // e l'icona non si disegna: prima era scritto a mano 393000000000, un numero inesistente.
    href: linkWhatsApp(process.env.NEXT_PUBLIC_WHATSAPP_NUMBER),
    color: 'hover:bg-[#25D366]',
    svg: (
      <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4">
        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
      </svg>
    ),
  },
];

type Categoria = { id?: string; slug: string; name: string; parent_id?: string | null };

/** Stessa mappa slug→icona di CategoryBar e CategoryShowcase; sconosciuto = etichetta. */
const ICONE: Record<string, LucideIcon> = {
  abbigliamento: Shirt, alimentari: Apple, bellezza: Sparkles,
  'casa-cucina': HomeIcon, casa: HomeIcon, cucina: HomeIcon,
  elettronica: Smartphone, giardino: Leaf, giocattoli: Gamepad2,
  libri: BookOpen, sport: Trophy,
};
const iconaDi = (slug: string): LucideIcon => ICONE[slug] ?? Tag;

/**
 * 6/9/2026 — IL PIEDE MOSTRAVA CINQUE CATEGORIE SU NOVE.
 *
 * Erano cinque link scritti a mano: Bellezza, Giardino, Giocattoli e Sport non
 * comparivano da nessuna parte, e non c'era modo di arrivare all'indice
 * completo. Chi scendeva in fondo alla pagina vedeva un catalogo più piccolo di
 * quello che il menu in alto gli aveva appena mostrato.
 *
 * Adesso l'elenco arriva dal database, con la stessa chiave di cache del
 * mega-menu in alto: su una pagina normale il dato è già in casa, quindi qui
 * non parte nessuna lettura in più, e una categoria aggiunta domani compare da
 * sola. QUESTE RESTANO COME RISERVA — sono le madri create dalle
 * migrazioni 002 e 013, in ordine alfabetico come le ordina il database. Servono
 * per il primo disegno della pagina e per il giorno in cui la lettura fallisce:
 * un piede con la colonna vuota è peggio di un piede un po' vecchio.
 */
// 30/10/2026 — Otto, senza «Abbigliamento»: al lancio non c'è (catalogo.categorie, Nicola 29/10
// 00:05). Se il database lo restituisce, è il dato del database a dirlo, non questa riserva.
const CATEGORIE_DI_RISERVA: Categoria[] = [
  { slug: 'alimentari',    name: 'Alimentari' },
  { slug: 'bellezza',      name: 'Bellezza' },
  { slug: 'casa',          name: 'Casa & Cucina' },
  { slug: 'elettronica',   name: 'Elettronica' },
  { slug: 'giardino',      name: 'Giardino' },
  { slug: 'giocattoli',    name: 'Giocattoli' },
  { slug: 'libri',         name: 'Libri' },
  { slug: 'sport',         name: 'Sport' },
];

/** Sotto md: colonne larghe almeno 8rem e al massimo mezza riga (gap-8 = 2rem). Vedi R15-008.
 *  R02-005 (onda 9) — E mai più larghe della riga (min(100%,…)): a 280 px col testo al 200% gli 8rem
 *  (256 px) più i margini (2 × 32) facevano 320, e ogni pagina pubblica scorreva di lato di 8 px. */
const COLONNE_DEL_PIEDE = 'grid-cols-[repeat(auto-fit,minmax(min(100%,max(8rem,calc((100%_-_2rem)/2))),1fr))]';

/** R12-006 — Col testo al 200% le colonne (cinque da circa 118 px a 768 px) non si allargano: le voci
 *  lunghe, come «Dichiarazione accessibilità», vanno a capo dentro la loro colonna invece di uscire dal
 *  piede. min-w-0 sulle colonne (figli della griglia), [overflow-wrap:anywhere] su titoli, link e paragrafi:
 *  a differenza di break-words riduce anche la larghezza minima, e i link in linea (inline-flex) non
 *  sbordano più sulla colonna accanto. */
const COLONNE_A_CAPO = '[&>div]:min-w-0 [&_h3]:[overflow-wrap:anywhere] [&_a]:[overflow-wrap:anywhere] [&_p]:[overflow-wrap:anywhere] [&_h3]:hyphens-auto [&_a]:hyphens-auto [&_p]:hyphens-auto';

/**
 * 29/11/2026 — I GRUPPI DEL PIEDE SI APRONO E SI CHIUDONO, SUL TELEFONO.
 *
 * Nicola, dopo le schede di SDG e le vetrine: «falla per tutta la home». Sul telefono i quattro gruppi di link
 * (Esplora, Categorie, Aiuto, Azienda) erano aperti uno sotto l'altro: quasi uno schermo intero di voci, su
 * ogni pagina del sito. Ora sotto md ogni gruppo è il suo titolo con una freccia: un tocco apre le voci, un
 * altro le richiude. Dal computer in su (md) si vede tutto, come prima, e il pulsante non c'è.
 *
 * Il titolo resta un h3 col suo testo (lo leggono i lettori di schermo e le prove dei titoli in ordine): il
 * pulsante gli sta accanto, prende il nome dal titolo (aria-labelledby) e col suo «after» copre la riga, così
 * si tocca tutta. Le voci restano nella pagina anche chiuse (nascoste alla vista con max-md:hidden): i link del
 * piede li trova anche Google.
 */
function GruppoDelPiede({ titolo, children }: { titolo: string; children: ReactNode }) {
  const [aperto, setAperto] = useState(false);
  const id = useId();
  return (
    <div>
      <div className="relative flex items-center justify-between gap-f1 max-md:min-h-[44px] md:mb-3">
        <h3 id={`${id}-titolo`} className="font-bold text-ink-900 text-sm uppercase tracking-label">{titolo}</h3>
        <button
          type="button"
          aria-expanded={aperto}
          aria-controls={`${id}-voci`}
          aria-labelledby={`${id}-titolo`}
          onClick={() => setAperto((v) => !v)}
          className="shrink-0 rounded text-ink-600 after:absolute after:inset-0 after:content-[''] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700 md:hidden"
        >
          <ChevronDown size={18} strokeWidth={2.2} aria-hidden className={`transition-transform duration-300 ease-armonia motion-reduce:transition-none ${aperto ? 'rotate-180' : ''}`} />
        </button>
      </div>
      <ul id={`${id}-voci`} className={`space-y-2 text-sm ${aperto ? 'max-md:pb-f2' : 'max-md:hidden'}`}>
        {children}
      </ul>
    </div>
  );
}

const Footer = () => {
  const chiSiamo = titolare();
  const identita = rigaIdentita(chiSiamo);
  const whatsapp = linkWhatsApp(process.env.NEXT_PUBLIC_WHATSAPP_NUMBER, 'Ciao MyCity, ho una domanda');
  // 5/11/2026 — Il simbolo del telefono con «Lun-Ven 9-18» c'era sempre, senza un numero: come
  // la pagina Contattaci, si mostra solo se il numero c'è (Nicola, 26/10: niente telefono
  // pubblico finché qualcuno non risponde davvero).
  const telefono = process.env.NEXT_PUBLIC_SUPPORT_PHONE?.trim() || null;

  const pathname = usePathname();
  const { isSeller, isRider, isAuthenticated } = useProfile();
  const isSellerArea = isSeller || isRider;
  const branding = useBranding();

  // Cockpit admin, shell seller e shell rider: footer globale nascosto (shell
  // standalone con chrome dedicata su /admin, /seller e /rider).
  // 25/11/2026 — Anche il pannello demo del link col codice (/preventivo/<codice>).
  const areaPro = !!pathname && (pathname.startsWith('/admin') || pathname.startsWith('/seller') || pathname.startsWith('/rider') || pathname.startsWith('/preventivo/'));

  // Stessa chiave e stessa domanda di CategoryBar: dove il piede si disegna, il
  // menu in alto ha già chiesto le categorie e la risposta è condivisa. Dove il
  // piede non si disegna — le pagine di lavoro — non si chiede niente.
  // R16-009 — La domanda è proprio quella del menu (`domandaAlberoCategorie`), non una sua copia.
  const { data: categorie } = useQuery({ ...domandaAlberoCategorie(supabase), enabled: !areaPro && !isSellerArea });

  // 1/11/2026 — Il piede elencava nove categorie, otto senza un prodotto. Adesso restano solo
  // quelle con qualcosa dentro (stessa lettura e stessa chiave della vetrina in home). Finché la
  // risposta non c'è si elencano tutte, come prima: il server non precarica le piene, e un piede
  // senza categorie nell'HTML del server toglieva a Google anche quelle vere. Se la lettura
  // fallisce si torna all'elenco intero.
  // 13/11/2026 (R15-002) — Quando si sa quali sono piene, si tengono solo da un elenco VERO. Se
  // l'elenco era caduto o arrivato vuoto, si ripiegava sulla riserva scritta qui sopra: non ha id,
  // non si può controllare, e passava intera — otto categorie, sette vuote, proprio quando il piede
  // sapeva quali erano piene. Adesso in quel caso resta solo «Tutte le categorie».
  const piene = useQuery({ ...domandaCategoriePiene(supabase), enabled: !areaPro && !isSellerArea });
  const madriLette = (categorie ?? []).filter((c) => c.parent_id === null);
  // 17/11/2026 — «Note» vuol dire lette almeno una volta: se una rilettura cade react-query tiene
  // l'elenco in `data` (con `isError` acceso), e il piede non deve tornare alle categorie vuote.
  const pieneNote = piene.data;
  const madri = pieneNote
    ? soloLePiene(madriLette, pieneNote)
    : madriLette.length > 0 ? madriLette : CATEGORIE_DI_RISERVA;

  if (areaPro) return null;

  return (
    <footer className="bg-cream-200 border-t border-cream-300 text-ink-700 mt-12">
      {/* 13/11/2026 (R15-008) — Sul telefono le colonne erano due FISSE: col testo ingrandito al
          massimo (1rem = 32px) «Abbigliamento», «Dichiarazione accessibilità» non ci stavano e
          la pagina scorreva di lato, su ogni pagina pubblica. Adesso una colonna è larga almeno
          8rem (cresce col testo) e al massimo metà riga: due colonne col testo normale, una sola
          col testo grande. Dal computer in su, come prima. */}
      <div className={`container mx-auto px-4 sm:px-6 py-12 grid ${COLONNE_DEL_PIEDE} ${isSellerArea ? 'md:grid-cols-4' : 'md:grid-cols-5'} ${COLONNE_A_CAPO} gap-8`}>
        {/* Brand + descrizione */}
        <div className="col-span-full md:col-span-1">
          {/* R12-010 — I titoli delle colonne sono h3: su una pagina il cui contenuto non ha un h2 i
              lettori di schermo passavano dal titolo principale al terzo livello. Un h2 nascosto li
              precede, e l'aspetto non cambia (un h2 prenderebbe le regole di elemento di globals.css). */}
          <h2 className="sr-only">Informazioni sul sito</h2>
          {/*
            6/9/2026 — IL MARCHIO ERA DISEGNATO IN QUATTRO MODI DIVERSI.
            Il marchio vero (docs/mockup/assets) è in Fraunces peso 800 con la
            prima parte in giallo mostarda. Qui e nella barra in alto il peso era
            700, nella sidebar dell'amministratore era 800 ma le due parole erano
            scritte a mano, e l'anteprima del pannello lo mostrava terracotta, un
            colore che il marchio non ha da nessuna parte. Ora il peso è 800
            ovunque e il nome lo decide sempre il pannello.
            Restano due sole rese, e sono una scelta, non una svista:
              · su fondo scuro (barra in alto, sidebar) la parte evidenziata è
                accent-300, che sul terracotta si legge;
              · qui e nell'anteprima, che stanno su crema, è accent-700: il
                giallo chiaro su crema staccherebbe troppo poco per leggersi.
            Chi tocca questi colori tocchi tutti e quattro i punti insieme.
          */}
          <h3 className="font-serif font-extrabold mb-3 text-2xl">
            <span className="text-accent-700">{branding.wordmark.accent}</span><span className="text-ink-900">{branding.wordmark.rest}</span>
          </h3>
          <p className="text-sm text-ink-500 mb-4 leading-relaxed">
            {branding.footerTagline}
          </p>
          {/* Social icons */}
          <div className="flex flex-wrap gap-2">
            {SOCIALS.filter((s) => s.href).map((s) => (
              <a
                key={s.name}
                href={s.href as string}
                target="_blank"
                rel="noopener noreferrer"
                title={s.name}
                aria-label={s.name}
                className={`w-9 h-9 bg-white ring-1 ring-cream-300 text-ink-500 ${s.color} hover:text-white rounded-full flex items-center justify-center transition-all duration-200`}
              >
                {s.svg}
              </a>
            ))}
          </div>
        </div>

        {/* Esplora */}
        <GruppoDelPiede titolo="Esplora">
            <li><Link href="/" className="text-ink-600 hover:text-primary-700 transition-colors">Home</Link></li>
            <li><Link href="/stores" className="text-ink-600 hover:text-primary-700 transition-colors">Negozi locali</Link></li>
            <li><Link href="/near" className="text-ink-600 hover:text-primary-700 transition-colors">Vicino a te</Link></li>
            {/* 5/11/2026 — Tolti «Negozio del mese», «Eventi MyCity» e «Liste curate»: con un
                negozio solo erano stanze vuote («nessun negozio in classifica», «nessun evento»,
                liste vuote). Si rimettono quando ci sono negozi e contenuti veri. */}
            <li><Link href="/search" className="text-ink-600 hover:text-primary-700 transition-colors">Tutti i prodotti</Link></li>
        </GruppoDelPiede>

        {/* Categorie — solo per buyer/guest. Per seller/rider la navigazione
            del loro mestiere è nella sidebar dedicata, niente duplicati qui. */}
        {!isSellerArea && (
          <GruppoDelPiede titolo="Categorie">
              {madri.map((c) => {
                const Icona = iconaDi(c.slug);
                return (
                  <li key={c.slug}>
                    <Link href={`/category/${c.slug}`} className="inline-flex items-center gap-2 text-ink-600 hover:text-primary-700 transition-colors">
                      <Icona size={14} strokeWidth={2.2} className="text-primary-600" />{c.name}
                    </Link>
                  </li>
                );
              })}
              <li className="pt-1">
                <Link href="/categorie" className="inline-flex items-center gap-2 font-semibold text-primary-700 hover:text-primary-800 transition-colors">
                  <LayoutGrid size={14} strokeWidth={2.2} />Tutte le categorie
                </Link>
              </li>
          </GruppoDelPiede>
        )}

        {/* Aiuto */}
        <GruppoDelPiede titolo="Aiuto">
            <li><Link href="/help" className="text-ink-600 hover:text-primary-700 transition-colors">Centro assistenza</Link></li>
            <li><Link href="/faq" className="text-ink-600 hover:text-primary-700 transition-colors">Domande frequenti</Link></li>
            <li><Link href="/contact" className="text-ink-600 hover:text-primary-700 transition-colors">Contattaci</Link></li>
            {/*
              Come per i dati legali qui sotto: un contatto che non esiste non si mostra.
              Il ripiego era il segnaposto 393000000000, quindi senza la variabile configurata
              questa voce portava su un numero inesistente — e chi la tocca cerca aiuto.
            */}
            {whatsapp && (
              <li>
                <a
                  href={whatsapp}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-ink-600 hover:text-primary-700 transition-colors inline-flex items-center gap-1.5"
                >
                  <MessageCircle size={14} strokeWidth={2} aria-hidden /> WhatsApp Business
                </a>
              </li>
            )}
            <li><Link href="/shipping" className="text-ink-600 hover:text-primary-700 transition-colors">Spedizioni</Link></li>
            <li><Link href="/returns" className="text-ink-600 hover:text-primary-700 transition-colors">Resi e rimborsi</Link></li>
            <li><Link href="/status" className="text-ink-600 hover:text-primary-700 transition-colors">Stato servizi</Link></li>
            {isAuthenticated && (
              <li><Link href="/profile/settings" className="text-ink-600 hover:text-primary-700 transition-colors">Impostazioni account</Link></li>
            )}
        </GruppoDelPiede>

        {/* Azienda + Legale */}
        <GruppoDelPiede titolo="Azienda">
            <li><Link href="/about" className="text-ink-600 hover:text-primary-700 transition-colors">Chi siamo</Link></li>
            <li><Link href="/come-funziona" className="text-ink-600 hover:text-primary-700 transition-colors">Come funziona</Link></li>
            {!isSellerArea && (
              <li><Link href="/sell" className="text-ink-600 hover:text-primary-700 transition-colors">Vendi su MyCity</Link></li>
            )}
            <li><Link href="/lavora-con-noi" className="text-ink-600 hover:text-primary-700 transition-colors">Lavora con noi</Link></li>
            <li><Link href="/terms" className="text-ink-600 hover:text-primary-700 transition-colors">Termini di servizio</Link></li>
            <li><Link href="/privacy" className="text-ink-600 hover:text-primary-700 transition-colors">Privacy policy</Link></li>
            <li><Link href="/cookies" className="text-ink-600 hover:text-primary-700 transition-colors">Cookie policy</Link></li>
            <li><Link href="/accessibility" className="text-ink-600 hover:text-primary-700 transition-colors">Dichiarazione accessibilità</Link></li>
        </GruppoDelPiede>
      </div>

      {/* Newsletter — 5/11/2026: con la newsletter spenta il modulo non si disegna, ma la sua
          fascia color crema restava vuota su ogni pagina. */}
      {!isSellerArea && NEWSLETTER_ACCESA && (
        <div className="border-t border-cream-300 bg-cream-100">
          <div className="container mx-auto px-4 sm:px-6 py-6 max-w-2xl">
            <NewsletterForm variant="light" />
          </div>
        </div>
      )}

      {/* Trust strip + contatti compatti */}
      <div className="border-t border-cream-300">
        <div className="container mx-auto px-4 sm:px-6 py-5 flex flex-col md:flex-row items-center justify-between gap-4 text-xs text-ink-600">
          <div className="flex items-center gap-5 flex-wrap justify-center">
            <span className="flex items-center gap-1.5">
              <Banknote size={14} strokeWidth={2} className="text-olive-600" /> Pagamento alla consegna
            </span>
            <span className="flex items-center gap-1.5">
              <Truck size={14} strokeWidth={2} className="text-olive-600" /> {CONSEGNA_ALL_ORA_CHE_SCEGLI}
            </span>
            <span className="flex items-center gap-1.5">
              <Lock size={14} strokeWidth={2} className="text-olive-600" /> Acquisto sicuro
            </span>
            <span className="flex items-center gap-1.5">
              <RotateCcw size={14} strokeWidth={2} className="text-olive-600" /> {FRASE_RESO}
            </span>
          </div>
          <div className="flex items-center gap-x-4 gap-y-1 flex-wrap text-ink-500 justify-center">
            <a href={mailtoContatto('info')} className="inline-flex items-center gap-1.5 hover:text-primary-700 transition-colors">
              <Mail size={13} strokeWidth={2} /> {indirizzoContatto('info')}
            </a>
            {telefono && (
              <a href={`tel:${telefono.replace(/[^\d+]/g, '')}`} className="inline-flex items-center gap-1.5 hover:text-primary-700 transition-colors">
                <Phone size={13} strokeWidth={2} aria-hidden /> {telefono} · Lun-Ven 9-18
              </a>
            )}
            <span className="inline-flex items-center gap-1.5">
              <MapPin size={13} strokeWidth={2} /> Piacenza, IT
            </span>
          </div>
        </div>
      </div>

      {/* Dati legali azienda */}
      {/* ARMONIA NASCOSTA (Nicola, 28/11/2026): nella fascia dei dati legali la trama della firma di MyCity
          con la rosa dei sedici settori etruschi di Piacenza, solo nei margini (la maschera spegne il centro,
          dove sta il testo), e accanto al nome la luna di oggi e il sigillo. La trama sta dietro (isolate +
          -z-10) e fuori dal contenitore space-y, che altrimenti le darebbe un margine. */}
      <div className="relative isolate overflow-hidden border-t border-cream-300">
        <TramaNascosta firma={FIRMA_MYCITY} centro="rosa" larghezza={377} altezza={89} opacita={0.05} className="-z-10 text-ink-500" />
      <div className="py-5 text-center text-xs text-ink-500 space-y-1 px-4">
        <div>
          © {new Date().getFullYear()} <span className="font-semibold text-ink-700">{chiSiamo.denominazione}</span> · Il mercato locale della tua città
          <span className="ml-1.5 inline-flex items-center gap-1 align-[-1px] text-ink-400">
            <LunaDiOggi dimensione={10} />
            <SigilloNascosto firma={FIRMA_MYCITY} dimensione={10} />
          </span>
        </div>
        {/*
          I dati legali si stampano solo se esistono davvero (lib/legal/titolare).
          Qui c'erano una sede, una P.IVA di soli zeri, un REA e una PEC inventati,
          su OGNI pagina del sito. Questa riga dice chi risponde («Titolare: …») e
          ogni altro dato appena c'è davvero: la sede e la PEC non aspettano la
          partita IVA (4/12/2026: nessuna soglia dei 5000€ per l'identità).
        */}
        {identita && <div>{identita}</div>}
        <div>
          <Link href="/terms" className="underline hover:text-primary-700">Termini</Link> ·{' '}
          <Link href="/privacy" className="underline hover:text-primary-700">Privacy</Link> ·{' '}
          <Link href="/cookies" className="underline hover:text-primary-700">Cookie</Link>
        </div>
        {/* 29/11/2026 — Il buio anche per chi non ha un account (chi ce l'ha lo trova nel suo menu). */}
        <div>
          <InterruttoreNotturno tono="piede" />
        </div>
        {/*
          LocaleSwitcher NON esposto finché la migrazione i18n non è completa.
          Solo ~10% dei componenti usa useTranslations; mostrarlo darebbe una UI
          mista IT/EN. L'infrastruttura (i18n.ts, messages/, /api/locale,
          NextIntlClientProvider) resta pronta: per riattivarlo, completare la
          migrazione delle stringhe e ripristinare <LocaleSwitcher /> qui.
        */}
      </div>
      </div>
    </footer>
  );
};

export default Footer;
