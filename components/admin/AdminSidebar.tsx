'use client';

import { useEffect, useRef, useState } from 'react';
import MenuAccountAdmin from '@/components/admin/MenuAccountAdmin';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Archive,
  Sun, LayoutDashboard, Receipt, Users, Gavel, Banknote, Siren, Wallet, MapPin,
  TrendingUp, Ticket, Megaphone, Zap, Crown, CalendarDays,
  LayoutTemplate, FileText, FolderTree, Palette, Rss, ScrollText, LifeBuoy,
  Menu, X, MessageCircle, Flag, Package,
  type LucideIcon,
  UserPlus,
  ClipboardList,
  Globe,
  PackagePlus,
  Camera, Inbox,
  Store,
} from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { esciEVaiAllAccesso } from '@/lib/auth/uscita';
import { useProfile } from '@/components/hooks/useProfile';
import { useBottomSheetA11y } from '@/components/hooks/useBottomSheetA11y';
import { useBranding } from '@/components/hooks/useBranding';
import { useNotificationsCount } from '@/components/hooks/useNotificationsCount';
import CampanellaConTendina from '@/components/account/CampanellaConTendina';

/** Chiave su cui agganciare un badge "live" (pallino) calcolato da un conteggio. */
type BadgeKey = 'disputes' | 'sos' | 'segnalazioni' | 'schede' | 'richieste' | 'daApprovare';
type NavItem = { href: string; icon: LucideIcon; label: string; badge?: BadgeKey };
type NavGroup = { group: string; items: NavItem[] };

/**
 * Admin "founder cockpit" — sidebar scura allineata al design system (kit admin v2).
 * Su desktop sostituisce la navigazione admin via menu account; su mobile resta la
 * MobileTabBar (questa sidebar è `hidden md:flex`). Le voci linkano SOLO a route
 * admin esistenti, raggruppate come nel mockup.
 */
const NAV: NavGroup[] = [
  { group: 'Operatività', items: [
    { href: '/admin/today', icon: Sun, label: 'Today' },
    // 9/12/2026 sera — Tutto quello che i negozi hanno chiesto, in una pagina sola (Nicola: «una pagina sola»).
    { href: '/admin/da-approvare', icon: Inbox, label: 'Da approvare', badge: 'daApprovare' },
    { href: '/admin', icon: LayoutDashboard, label: 'Panoramica' },
    { href: '/admin/orders', icon: Receipt, label: 'Ordini' },
    { href: '/admin/products', icon: Package, label: 'Prodotti' },
    { href: '/admin/users', icon: Users, label: 'Utenti' },
    // 24/11/2026 — Il link del preventivo per chi è in «modalità preventivo» (Ora del Gusto).
    { href: '/admin/preventivi', icon: FileText, label: 'Preventivi col link' },
    // 3/12/2026 — I negozi entrati «Solo MyCity»: quanti prodotti, quando passare, e il modulo per inserirli.
    { href: '/admin/prodotti-da-inserire', icon: PackagePlus, label: 'Prodotti da inserire' },
    // 9/12/2026 — Le schede che l'AD scrive dalle foto dei negozi: Nicola le approva o le scarta una per una.
    { href: '/admin/schede-dalle-foto', icon: Camera, label: 'Schede dalle foto', badge: 'schede' },
    // 9/12/2026 — Le richieste che i negozi scrivono all'AD: Nicola approva il lavoro e va nella vetrina (lib/ad/richieste-dei-negozi.ts).
    { href: '/admin/richieste-negozi', icon: Store, label: 'Richieste dei negozi', badge: 'richieste' },
    { href: '/admin/agenti', icon: UserPlus, label: 'Agenti' },
    // 27/11/2026 — Gli ordini di servizio che arrivano a SDG quando il titolare conferma (migrazione 999c).
    { href: '/admin/ordini-sdg', icon: ClipboardList, label: 'Ordini di SDG' },
    // 27/11/2026 — Quello che ogni cliente vede alle voci dei servizi (Nicola: «vederlo da Admin»).
    { href: '/admin/lavoro-consegnato', icon: Globe, label: 'Lavoro dei clienti' },
    // 24/11/2026 — I negozi che aspettano la bozza del sito scritta dall'AD nel suo giro.
    { href: '/admin/bozze-sito', icon: FileText, label: 'Bozze del sito' },
    // 29/11/2026 — Le attività archiviate invece che cancellate, col loro lavoro (migrazione 999zi).
    { href: '/admin/archivio', icon: Archive, label: 'Archivio' },
  ] },
  { group: 'Trust & Safety', items: [
    { href: '/admin/disputes', icon: Gavel, label: 'Reclami', badge: 'disputes' },
    // 5/11/2026 (S05) — Le segnalazioni di contenuti illeciti (DSA) avevano la
    // pagina ma non la voce: ci si arrivava solo dal link della notifica.
    { href: '/admin/segnalazioni', icon: Flag, label: 'Segnalazioni', badge: 'segnalazioni' },
    { href: '/admin/cod-remittance', icon: Banknote, label: 'Rimesse COD' },
    { href: '/admin/payouts', icon: Wallet, label: 'Payout venditori' },
    // 28/11/2026 (R05-004, onda 2) — I bonifici di rimborso ai clienti in contanti, dove si segna «Fatto»:
    // la pagina c'era, ma ci si arrivava solo scrivendo l'indirizzo.
    { href: '/admin/bonifici-rimborso', icon: Banknote, label: 'Bonifici di rimborso' },
    { href: '/admin/sos', icon: Siren, label: 'SOS rider', badge: 'sos' },
  ] },
  { group: 'Crescita', items: [
    { href: '/admin/funnel', icon: TrendingUp, label: 'Funnel & Cohort' },
    { href: '/admin/coupons', icon: Ticket, label: 'Coupon' },
    { href: '/admin/sponsored', icon: Megaphone, label: 'Sponsorizzati' },
    { href: '/admin/daily-drops', icon: Zap, label: 'Daily drops' },
    { href: '/admin/shop-of-month', icon: Crown, label: 'Negozio del mese' },
    { href: '/admin/events', icon: CalendarDays, label: 'Eventi' },
  ] },
  { group: 'Contenuti', items: [
    { href: '/admin/home', icon: LayoutTemplate, label: 'Home builder' },
    { href: '/admin/pages', icon: FileText, label: 'Pagine' },
    { href: '/admin/categories', icon: FolderTree, label: 'Categorie' },
    { href: '/admin/delivery', icon: MapPin, label: 'Zone & tariffe' },
    { href: '/admin/branding', icon: Palette, label: 'Branding' },
  ] },
  { group: 'Sistema', items: [
    { href: '/admin/activity', icon: Rss, label: 'Attività' },
    { href: '/admin/audit', icon: ScrollText, label: 'Audit log' },
    { href: '/admin/support', icon: LifeBuoy, label: 'Supporto' },
    { href: '/admin/support-chat', icon: MessageCircle, label: 'Chat supporto' }, // 🟡-21: era orfana
  ] },
];

/**
 * Il modulo «Nuovo prodotto» si apre anche da «Prodotti da inserire» (`?negozio=<id>`): lì il menu
 * accende la voce da cui si è arrivati, non «Prodotti».
 */
const DA_PRODOTTI_DA_INSERIRE = '/admin/prodotti-da-inserire';
function arrivaDaProdottiDaInserire(pathname: string, search: string): boolean {
  // La stessa regola della pagina (app/admin/products/new/page.tsx): un negozio vuoto o storto lo ignora.
  const negozio = new URLSearchParams(search).get('negozio');
  return pathname === '/admin/products/new' && Boolean(negozio && /^[0-9a-f-]{36}$/i.test(negozio));
}

export function isActive(pathname: string, href: string, search = ''): boolean {
  if (arrivaDaProdottiDaInserire(pathname, search)) {
    if (href === DA_PRODOTTI_DA_INSERIRE) return true;
    if (href === '/admin/products') return false;
  }
  if (href === '/admin') return pathname === '/admin';
  return pathname === href || pathname.startsWith(href + '/');
}

/**
 * Logo wordmark del marketplace · Admin (riusato da sidebar desktop e topbar mobile).
 *
 * 6/9/2026 — LE DUE PAROLE ERANO SCRITTE A MANO. Chi rinomina il marketplace dal
 * pannello (Aspetto → Nome del marketplace) vedeva cambiare la barra in alto e il
 * fondo pagina, ma questa sidebar continuava a dire «MyCity»: l'unico posto che
 * mentiva era proprio quello dove l'amministratore lavora. Ora legge lo stesso
 * nome degli altri due, dalla cache condivisa di useBranding: nessuna chiamata in
 * più. Il peso resta 800 come il marchio ufficiale, e su fondo scuro la parte
 * evidenziata è accent-300, come nella barra in alto.
 */
function AdminLogo() {
  const branding = useBranding();
  return (
    <div className="font-serif text-2xl font-extrabold leading-none tracking-tight">
      <span className="text-accent-300">{branding.wordmark.accent}</span>
      <span className="text-white">{branding.wordmark.rest}</span>
      <span className="ml-1.5 font-sans text-xs font-bold uppercase tracking-label text-secondary-300">
        Admin
      </span>
    </div>
  );
}

/**
 * Conteggi live per i badge sidebar. Stesse query (head+count) usate dalla
 * dashboard Today, leggere e cache-condivise via React Query. Servono solo a
 * mostrare/nascondere un pallino quando il valore > 0; refresh ogni 60s.
 */
/**
 * Le schede dalle foto che aspettano Nicola. La tabella è chiusa al client del browser (la leggono solo le rotte del
 * server), quindi il conteggio passa dalla rotta di Admin. Se la lettura non riesce il pallino resta spento: è un
 * promemoria, la pagina resta la fonte vera.
 */
async function schedeDaApprovare(): Promise<number> {
  return daApprovare('/api/admin/schede-dalle-foto?conteggio=1');
}

/** Lo stesso per le richieste dei negozi all'AD: tabella chiusa al browser, conteggio dalla rotta di Admin. */
async function richiesteDaApprovare(): Promise<number> {
  return daApprovare('/api/admin/richieste-negozi?conteggio=1');
}

async function daApprovare(indirizzo: string): Promise<number> {
  try {
    const r = await fetch(indirizzo, { cache: 'no-store' });
    if (!r.ok) return 0;
    const corpo = (await r.json().catch(() => null)) as { data?: { daApprovare?: unknown } } | null;
    const n = corpo?.data?.daApprovare;
    return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

function useAdminBadgeCounts(): Record<BadgeKey, number> {
  const { data } = useQuery({
    queryKey: ['admin', 'sidebar-badges'],
    refetchInterval: 60_000,
    queryFn: async () => {
      const [disputes, sos, segnalazioni, schede, richieste] = await Promise.all([
        supabase.from('disputes').select('id', { count: 'exact', head: true }).eq('status', 'open'),
        supabase.from('rider_sos_events').select('id', { count: 'exact', head: true }).is('resolved_at', null),
        // Le stesse «da esaminare» della pagina Segnalazioni.
        supabase.from('segnalazioni').select('id', { count: 'exact', head: true }).in('stato', ['ricevuta', 'in_esame']),
        schedeDaApprovare(),
        richiesteDaApprovare(),
      ]);
      return { disputes: disputes.count ?? 0, sos: sos.count ?? 0, segnalazioni: segnalazioni.count ?? 0, schede, richieste };
    },
  });
  return {
    disputes: data?.disputes ?? 0,
    sos: data?.sos ?? 0,
    segnalazioni: data?.segnalazioni ?? 0,
    schede: data?.schede ?? 0,
    richieste: data?.richieste ?? 0,
    daApprovare: (data?.schede ?? 0) + (data?.richieste ?? 0),
  };
}

/** Lista di navigazione condivisa (sidebar desktop + drawer mobile). */
function AdminNav({
  pathname, onNavigate, badges,
}: { pathname: string; onNavigate?: () => void; badges: Record<BadgeKey, number> }) {
  // La query non si legge col percorso: la si prende dopo il primo disegno, così server e browser concordano.
  const [search, setSearch] = useState('');
  useEffect(() => { setSearch(window.location.search); }, [pathname]);
  return (
    <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-3 py-3">
      {NAV.map((sec) => (
        <div key={sec.group} className="mb-2">
          <p className="mx-3 mb-1 mt-1.5 text-2xs font-bold uppercase tracking-label text-white/40">
            {sec.group}
          </p>
          {sec.items.map((n) => {
            const on = isActive(pathname, n.href, search);
            const Icon = n.icon;
            const count = n.badge ? badges[n.badge] : 0;
            return (
              <Link
                key={n.href}
                href={n.href}
                onClick={onNavigate}
                aria-current={on ? 'page' : undefined}
                className={`flex items-center gap-2.5 rounded-md px-3 py-2.5 text-sm transition-colors ${
                  on
                    ? 'bg-primary-700 font-bold text-white'
                    : 'font-medium text-white/[0.78] hover:bg-white/5 hover:text-white'
                }`}
              >
                <Icon size={17} strokeWidth={2.2} className="shrink-0" aria-hidden />
                <span className="flex-1">{n.label}</span>
                {count > 0 && (
                  <span
                    className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-secondary-600 px-1.5 text-2xs font-bold leading-none text-white"
                    aria-label={`${count} da gestire`}
                  >
                    {count > 99 ? '99+' : count}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

/**
 * 12/11/2026 (R03-021) — LA CAMPANELLA ANCHE DENTRO IL PANNELLO.
 *
 * Su /admin la barra del sito (con la campanella) è spenta, e `notifyAdmins` scrive solo lì: alcuni avvisi
 * sono l'unico promemoria di un lavoro a mano sui soldi («Storno al venditore non riuscito», «Togli X € dal
 * prossimo bonifico»). Le notifiche si raggiungono da due posti: la campanella con la tendina nella barra in
 * alto (components/account/CampanellaConTendina.tsx) e la voce «Notifiche» del menu dell'account qui sotto.
 *
 * 29/11/2026 — IL PIEDE È UN MENU, COME QUELLO DEL NEGOZIO. Nicola: «guarda in basso a sinistra dove c'è
 * Assistenza MyCity e tutte le voci sotto, fallo diventare un menu come quello del venditore». Le sette righe
 * sempre aperte (nome, Notifiche, Torna al sito, ogni «Passa a…», Aggiungi un altro account, Esci) sono
 * diventate una riga sola che apre il menu (components/admin/MenuAccountAdmin.tsx). Il numero delle notifiche
 * da leggere resta in vista anche a menu chiuso, con lo stesso conto della barra in alto.
 */
function AdminFooter({
  name, initials, email, onSignOut, idMenu,
}: { name: string; initials: string; email: string | null; onSignOut: () => void; idMenu: string }) {
  return (
    <div className="shrink-0 border-t border-white/10 p-3 pb-safe">
      <MenuAccountAdmin nome={name} iniziali={initials} email={email} onEsci={onSignOut} idMenu={idMenu} />
    </div>
  );
}

function useAdminIdentity() {
  const router = useRouter();
  const { profile, userEmail } = useProfile();
  const name = profile?.full_name || profile?.email || userEmail || 'Admin';
  const initials =
    name.trim().split(/\s+/).map((w) => w[0] ?? '').slice(0, 2).join('').toUpperCase() || 'A';
  const handleSignOut = async () => {
    await esciEVaiAllAccesso(router);
  };
  return { name, initials, handleSignOut, profileId: profile?.id ?? null, email: profile?.email || userEmail || null };
}

export default function AdminSidebar() {
  const pathname = usePathname() ?? '';
  const { name, initials, email, handleSignOut } = useAdminIdentity();
  const badges = useAdminBadgeCounts();

  return (
    <aside className="hidden md:flex sticky top-0 h-screen w-[248px] flex-col bg-ink-900 text-white">
      <div className="shrink-0 border-b border-white/10 px-5 pb-3.5 pt-5">
        <AdminLogo />
      </div>
      <AdminNav pathname={pathname} badges={badges} />
      <AdminFooter name={name} initials={initials} email={email} onSignOut={handleSignOut} idMenu="menu-account-admin" />
    </aside>
  );
}

/**
 * La barra in alto del pannello.
 *
 * 28/11/2026 — Nicola, dal telefono: «l'admin ha la barra in alto nera… vorrei che la rendessi uguale a
 * quella di SDG e di Pane Quotidiano… mettici anche le notifiche». Era nera, col marchio e una campanella
 * che portava via alla pagina delle notifiche. Ora è la barra bianca del pannello del negozio
 * (components/seller/SellerShell.tsx): il menu a sinistra su telefono, a destra la campanella con la
 * tendina delle ultime notifiche (components/account/CampanellaConTendina.tsx) e il cerchio con le
 * iniziali. La ricerca dei prodotti e «Pubblica prodotto» del negozio qui non servono, e non ci sono.
 * Sul computer la barra resta, con la campanella; nome e uscita stanno in fondo alla barra laterale.
 * Il cassetto che si apre dal menu è quello di prima: scuro, con le stesse voci della barra laterale.
 */
export function AdminMobileTopbar() {
  const pathname = usePathname() ?? '';
  const { name, initials, email, handleSignOut, profileId } = useAdminIdentity();
  const badges = useAdminBadgeCounts();
  // Lo stesso conto del piede della barra laterale: i due numeri non si contraddicono (collaudo del 28/11).
  const nonLette = useNotificationsCount();
  const [open, setOpen] = useState(false);
  const cassettoRef = useRef<HTMLDivElement>(null);
  const pulsanteRef = useRef<HTMLButtonElement>(null);
  useBottomSheetA11y(open, cassettoRef, pulsanteRef, () => setOpen(false));

  // Chiudi il drawer ad ogni cambio rotta. Lo scorrimento lo blocca già useBottomSheetA11y.
  // 2/12/2026 — Qui c'era un secondo blocco, che all'apertura trovava la pagina già bloccata dal primo e
  // alla chiusura la ribloccava: aperto e chiuso il menu sul telefono, la pagina non scorreva più.
  useEffect(() => { setOpen(false); }, [pathname]);

  return (
    <>
      <header className="sticky top-0 z-40 flex items-center gap-4 border-b border-cream-300 bg-surface-0 px-4 py-3 sm:px-6 md:px-7">
        {/* Menu — telefono (sul computer c'è la barra laterale) */}
        <button
          ref={pulsanteRef}
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Apri menu"
          aria-expanded={open}
          className="inline-flex shrink-0 items-center justify-center rounded-md p-1.5 text-ink-700 hover:bg-cream-100 md:hidden"
        >
          <Menu size={22} aria-hidden />
        </button>

        <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
          <CampanellaConTendina userId={profileId} idPannello="pannello-notifiche-admin" etichettaConConto conto={nonLette} />
          {/* Le iniziali, come il negozio: sul computer nome e ruolo stanno in fondo alla barra laterale. */}
          <Link href="/profile" className="flex items-center gap-2 md:hidden" title={`${name} · Admin`} aria-label={`Il tuo account: ${name}, Admin`}>
            <span className="inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-primary-700 text-sm font-bold text-white">
              {initials}
            </span>
          </Link>
        </div>
      </header>

      {open && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Menu admin">
          <div
            className="absolute inset-0 bg-ink-900/60"
            onClick={() => setOpen(false)}
            aria-hidden
          />
          {/* 22/8/2026 — si dichiarava `aria-modal` e non si comportava da
              dialogo: niente uscita con Esc, il fuoco restava libero di
              scappare dietro il velo, e chiudendo non tornava al pulsante che
              l'aveva aperto. Da tastiera si finiva dietro il pannello senza
              modo di uscire. L'aggancio esisteva già. */}
          <div
            ref={cassettoRef}
            className="absolute inset-y-0 left-0 flex w-[270px] max-w-[82%] flex-col bg-ink-900 text-white shadow-warm-lg"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-5 pb-3.5 pt-4">
              <AdminLogo />
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Chiudi menu"
                className="inline-flex h-9 w-9 items-center justify-center rounded-md text-white/80 hover:bg-white/10 hover:text-white"
              >
                <X size={20} strokeWidth={2.2} aria-hidden />
              </button>
            </div>
            <AdminNav pathname={pathname} badges={badges} onNavigate={() => setOpen(false)} />
            {/* Il menu dell'account si chiude da solo al cambio di pagina, e il cassetto con lui. */}
            <AdminFooter name={name} initials={initials} email={email} onSignOut={handleSignOut} idMenu="menu-account-admin-telefono" />
          </div>
        </div>
      )}
    </>
  );
}
