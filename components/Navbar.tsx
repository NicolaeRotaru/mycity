'use client';

import Link from 'next/link';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bell, MessageCircle, ShoppingCart, Heart, Bike, Shield, Store, LogOut,
  Package, ChevronDown, UserPlus, ClipboardList,
} from 'lucide-react';
import { useSonoAgente } from '@/components/agenti/useSonoAgente';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { esciEVaiAllAccesso } from '@/lib/auth/uscita';
import { useProfile } from './hooks/useProfile';
import { useCartCount } from './hooks/useCartCount';
import { useNotificationsCount } from './hooks/useNotificationsCount';
import { useMessagesUnread } from './hooks/useMessagesUnread';
import { useFavorites } from './hooks/useFavorites';
import { useBranding } from './hooks/useBranding';
import LocationPill from './LocationPill';
import PromoTicker from './PromoTicker';
import SearchBar from './SearchBar';
import CategoryBar from './CategoryBar';
import CambiaAccount from '@/components/account/CambiaAccount';
import InterruttoreNotturno from '@/components/account/InterruttoreNotturno';
import { getAccountMenuItems } from '@/lib/account-menu';
import { useShoppingMode, useCanPurchase } from './hooks/useShoppingMode';
import { trackSignedOut } from '@/lib/analytics/events';
import { gestoreDiQuestoBrowser, scollegaQuestoDispositivo } from '@/lib/push/dispositivo';
import { toast } from 'sonner';
import { hrefDiAccesso } from '@/lib/auth/href-di-accesso';
import caricatoreFotoRemote from '@/lib/image-loader';

type Role = 'buyer' | 'seller' | 'rider' | 'admin' | null;

/**
 * 13/11/2026 (R19-008) — LE NOTIFICHE SPENTE ALL'USCITA, DETTE AL RIENTRO.
 *
 * Ogni fine della sessione spegne l'iscrizione push di questo apparecchio
 * (vedi l'ascolto qui sotto): e' la difesa degli avvisi di uno sullo schermo di
 * un altro, e resta. Ma la sessione finisce anche da sola (rinnovo fallito), e
 * allora nessuno ha premuto niente: il permesso del browser resta «concesso» e
 * la persona crede di avere ancora le notifiche. Quando l'ascolto spegne
 * davvero un'iscrizione, se ne lascia un segno su questo apparecchio; al
 * rientro, se il permesso e' ancora concesso e l'iscrizione non c'e' piu', lo si
 * dice una volta, con la strada per riattivarle. Non si riaccendono da sole:
 * chi entra puo' essere un'altra persona, che non le ha chieste.
 */
const SEGNO_NOTIFICHE_SPENTE = 'mc_notifiche_spente_all_uscita';

/**
 * 13/11/2026 (R19-008, giro di correzione) — IL SEGNO È DELLA PERSONA, NON DELL'APPARECCHIO.
 *
 * Il segno era un «1» e basta: se dopo la sessione caduta di Anna entrava Bruno, l'avviso andava a
 * lui, e Anna non lo sapeva più. Adesso il segno dice di chi è (l'identificativo interno
 * dell'account, non il nome né l'email) e fino a quando vale: l'avviso si dà solo a quella persona,
 * e per gli altri il segno resta lì, finché non scade.
 */
const SEGNO_VALE_MS = 30 * 24 * 60 * 60_000;

/** I segni ancora validi: identificativo dell'account → quando scade. */
function leggiSegniNotificheSpente(): Record<string, number> {
  try {
    const letti = JSON.parse(window.localStorage.getItem(SEGNO_NOTIFICHE_SPENTE) ?? 'null') as unknown;
    if (!letti || typeof letti !== 'object' || Array.isArray(letti)) return {};
    const adesso = Date.now();
    const validi: Record<string, number> = {};
    for (const [chi, scadeIl] of Object.entries(letti as Record<string, unknown>)) {
      if (typeof scadeIl === 'number' && adesso <= scadeIl) validi[chi] = scadeIl;
    }
    return validi;
  } catch {
    return {};
  }
}

/**
 * 21/11/2026 (R01-017) — DI CHI SONO LE NOTIFICHE, ANCHE FRA UN CARICAMENTO E L'ALTRO.
 *
 * La sessione scade più spesso a telefono chiuso: riaperto il giorno dopo, Supabase prova a
 * rinnovarla, non ci riesce e manda SIGNED_OUT PRIMA di dire di chi era la sessione. La barra
 * spegneva l'iscrizione senza sapere di chi fosse, quindi senza segno, e al rientro nessuno
 * diceva niente. Adesso, finché c'è una sessione e questo apparecchio riceve le notifiche, nella
 * stessa voce si tiene anche di chi sono (lo stesso identificativo interno, con la stessa durata):
 * a SIGNED_OUT si legge da lì, e dopo si toglie.
 */
const CHI_HA_LA_SESSIONE = '@sessione';

function leggiChiHaLaSessione(): string | null {
  try {
    const letti = JSON.parse(window.localStorage.getItem(SEGNO_NOTIFICHE_SPENTE) ?? 'null') as Record<string, unknown> | null;
    const chi = letti && typeof letti === 'object' ? (letti[CHI_HA_LA_SESSIONE] as { id?: unknown; scade?: unknown } | undefined) : undefined;
    if (chi && typeof chi.id === 'string' && typeof chi.scade === 'number' && Date.now() <= chi.scade) return chi.id;
  } catch { /* memoria chiusa: non si sa */ }
  return null;
}

function scriviSegniNotificheSpente(segni: Record<string, number>, chi: string | null = leggiChiHaLaSessione()): void {
  try {
    const memoria: Record<string, unknown> = { ...segni };
    if (chi) memoria[CHI_HA_LA_SESSIONE] = { id: chi, scade: Date.now() + SEGNO_VALE_MS };
    if (Object.keys(memoria).length === 0) window.localStorage.removeItem(SEGNO_NOTIFICHE_SPENTE);
    else window.localStorage.setItem(SEGNO_NOTIFICHE_SPENTE, JSON.stringify(memoria));
  } catch { /* memoria chiusa: niente avviso */ }
}

/** Questo apparecchio riceve le notifiche di `utenteId`: lo si ricorda (null: non lo si ricorda più). */
function ricordaChiHaLaSessione(utenteId: string | null): void {
  if (leggiChiHaLaSessione() === utenteId) return;
  scriviSegniNotificheSpente(leggiSegniNotificheSpente(), utenteId);
}

async function questoApparecchioRiceveLeNotifiche(): Promise<boolean> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  try {
    const gestore = await gestoreDiQuestoBrowser();
    return !!(gestore && (await gestore.getSubscription()));
  } catch {
    return false;
  }
}

/** Chi è uscito non si sa (nessuna sessione vista): nessun segno, perché non si saprebbe a chi dirlo. */
function segnaNotificheSpente(utenteId: string | null): void {
  if (!utenteId) return;
  scriviSegniNotificheSpente({ ...leggiSegniNotificheSpente(), [utenteId]: Date.now() + SEGNO_VALE_MS });
}

/** Legge il segno di QUESTA persona e lo toglie subito: l'avviso si da' una volta sola. */
function prendiSegnoNotificheSpente(utenteId: string): boolean {
  const segni = leggiSegniNotificheSpente();
  const c = Object.prototype.hasOwnProperty.call(segni, utenteId);
  if (c) delete segni[utenteId];
  // Si riscrive comunque: così i segni scaduti (e quello vecchio, «1») se ne vanno.
  scriviSegniNotificheSpente(segni);
  return c;
}

async function diciSeLeNotificheSonoSpente(utenteId: string, dove: () => string, vai: (href: string) => void): Promise<void> {
  if (!prendiSegnoNotificheSpente(utenteId)) return;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  let iscritto = false;
  try {
    const gestore = await gestoreDiQuestoBrowser();
    iscritto = !!(gestore && (await gestore.getSubscription()));
  } catch {
    iscritto = false;
  }
  if (iscritto) return;
  toast.info('Le notifiche su questo dispositivo si sono spente alla fine della sessione: riattivale per ricevere gli avvisi.', {
    duration: 12000,
    action: { label: 'Riattiva', onClick: () => vai(dove()) },
  });
}

/**
 * Navbar redesignata "Mediterranean Modern":
 *  - top: PromoTicker (ticker rotante con highlight)
 *  - main: logo · LocationPill · SearchBar · accountCluster
 *  - sub: CategoryBar sticky (no auto-hide, l'utente la deve sempre vedere)
 *  - mobile: una riga compatta in alto + MobileTabBar in fondo (in layout)
 *
 * Si nasconde solo su sign-in / sign-up (auth flow distraction-free).
 */
export default function Navbar() {
  const router = useRouter();
  const pathname = usePathname();
  const { profile, userEmail, isAuthenticated, isLoading, isSeller, isRider, isAdmin } = useProfile();
  // 1/12/2026 — Nicola: l'agente entra nella sua pagina quando vuole, senza il link d'invito (components/agenti/useSonoAgente.ts).
  const agente = useSonoAgente(profile?.id, isAuthenticated && !isAdmin);
  const shoppingMode = useShoppingMode(isSeller);
  const canPurchase = useCanPurchase(isAdmin, isSeller, shoppingMode);
  const cartCount = useCartCount();
  const notifCount = useNotificationsCount();
  const msgUnread = useMessagesUnread();
  const { favorites } = useFavorites();
  const favCount = favorites.size;
  const branding = useBranding();

  // S10 (5/11/2026) — «Accedi» portava sempre a /sign-in senza returnTo, e dopo
  // l'accesso si finiva in home: chi stava nel carrello doveva ritrovarlo. La
  // query si legge dopo il disegno (useSearchParams qui vorrebbe un Suspense
  // attorno a tutta la barra).
  const [query, setQuery] = useState('');
  useEffect(() => {
    setQuery(typeof window === 'undefined' ? '' : window.location.search);
  }, [pathname]);
  const accediHref = hrefDiAccesso(pathname, query);

  // Header: sticky su desktop (resta in cima allo scroll, come nel mockup
  // buyer), statico su mobile dove la navigazione persistente è affidata alla
  // MobileTabBar in fondo.

  /**
   * Le notifiche push restano attaccate all'apparecchio, non all'account: se
   * chi esce non se le porta via, gli avvisi dei suoi ordini finiscono sullo
   * schermo di chi entra dopo — sul tablet di casa, sul computer del negozio,
   * su un telefono prestato. Si cancella la riga PRIMA di uscire, perché dopo
   * la sessione non c'è più e il database non lascia cancellare niente.
   */
  const handleSignOut = async () => {
    trackSignedOut();
    await scollegaQuestoDispositivo((endpoint) =>
      supabase.from('push_subscriptions').delete().eq('endpoint', endpoint),
    );
    await esciEVaiAllAccesso(router);
  };

  /**
   * L'uscita non passa solo da qui: c'è un «Esci» anche nella barra in fondo,
   * nella colonna dell'account, nelle aree del negozio e del fattorino, e una
   * sessione può anche scadere da sola. Questa barra è montata su ogni pagina
   * del sito, quindi è il posto giusto per ascoltare TUTTE le uscite: a
   * sessione finita la riga non si può più cancellare, ma l'iscrizione del
   * browser si spegne — ed è quella che consegna gli avvisi di uno all'altro.
   * La riga rimasta indietro la ripulisce il primo invio fallito.
   */
  // R19-008 — Dove si riattivano le notifiche: ogni area ha la sua pagina.
  const doveLeNotifiche = useRef('/profile/settings?tab=notifications');
  useEffect(() => {
    doveLeNotifiche.current = isSeller ? '/seller/profile' : isRider ? '/rider/profile' : '/profile/settings?tab=notifications';
  }, [isSeller, isRider]);

  useEffect(() => {
    // R19-008 — Chi c'è adesso: a sessione finita non lo dice più nessuno, e il segno è suo.
    let utenteDellaSessione: string | null = null;
    const { data } = supabase.auth.onAuthStateChange((evento, sessione) => {
      const chiEntrato = sessione?.user?.id ?? null;
      if (evento === 'SIGNED_OUT') {
        // R01-017 — Al caricamento SIGNED_OUT arriva prima della sessione: chi era, lo dice la memoria.
        const chiEUscito = utenteDellaSessione ?? leggiChiHaLaSessione();
        utenteDellaSessione = null;
        ricordaChiHaLaSessione(null);
        void scollegaQuestoDispositivo().then((esito) => {
          if (esito.disiscritto) segnaNotificheSpente(chiEUscito);
        });
        return;
      }
      if (chiEntrato) {
        utenteDellaSessione = chiEntrato;
        void questoApparecchioRiceveLeNotifiche().then((riceve) => {
          if (riceve && utenteDellaSessione === chiEntrato) ricordaChiHaLaSessione(chiEntrato);
        });
      }
      if ((evento === 'SIGNED_IN' || evento === 'INITIAL_SESSION') && chiEntrato) {
        void diciSeLeNotificheSonoSpente(chiEntrato, () => doveLeNotifiche.current, (href) => router.push(href));
      }
    });
    return () => data.subscription.unsubscribe();
    // router: lo stesso oggetto per tutta la vita della pagina.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Su /admin, /seller e /rider la navbar globale è nascosta: queste aree usano
  // il proprio shell dedicato (AdminSidebar / SellerShell / RiderShell con la
  // sua bottom tab bar).
  // 25/11/2026 — Anche il pannello demo del link col codice (/preventivo/<codice>) ha il suo guscio.
  if (pathname?.startsWith('/sign-in') || pathname?.startsWith('/sign-up') || pathname?.startsWith('/admin') || pathname?.startsWith('/seller') || pathname?.startsWith('/rider') || pathname?.startsWith('/preventivo/')) return null;

  const role: Role =
    isAdmin ? 'admin' :
    isSeller ? 'seller' :
    isRider ? 'rider' :
    isAuthenticated ? 'buyer' : null;

  const displayName =
    profile?.full_name?.split(' ')[0] ??
    profile?.store_name ??
    profile?.email?.split('@')[0] ??
    userEmail?.split('@')[0] ??
    'utente';

  // CategoryBar = aiuto alla navigazione del marketplace: mostrata in tutte le
  // aree pubbliche (anche ad admin/seller/rider che stanno sfogliando il
  // marketplace), nascosta solo nelle aree "mestiere" (/seller, /rider, /admin).
  const isProArea =
    !!pathname?.startsWith('/seller') ||
    !!pathname?.startsWith('/rider') ||
    !!pathname?.startsWith('/admin');
  const showCategoryBar = !isProArea;

  return (
    <header className="relative md:sticky md:top-0 z-sticky shadow-warm-sm">
      <PromoTicker />

      {/* MAIN — bg primary (terracotta), accenti accent (mustard) */}
      <div className="bg-primary-700 text-white">
        {/* DESKTOP */}
        <div className="hidden md:block">
          <div className="container mx-auto px-4 py-3">
            {/* 12/11/2026 (R09-003) — Il logo è alto 20-24 px: un'area di tocco invisibile (before:) lo porta a 44+. */}
            {/* 12/11/2026 (R09-016) — Fra 768 e 1023 px alla ricerca restavano 152 px («Ce»): lì la pillola
                dell'indirizzo mostra solo il CAP, «Registrati» diventa un'icona e lo spazio va al campo. */}
            <div className="flex items-center gap-3 lg:gap-4">
              <Link href="/" className="relative before:absolute before:inset-x-0 before:-inset-y-3 before:content-[''] text-white hover:text-white text-2xl font-serif font-extrabold tracking-tight whitespace-nowrap leading-none focus-visible:outline-white">
                <span className="text-accent-300">{branding.wordmark.accent}</span>{branding.wordmark.rest}
              </Link>
              <LocationPill />
              <div className="min-w-0 flex-1 max-w-2xl">
                <SearchBar />
              </div>

              <nav className="ml-auto flex items-center gap-2 text-sm">
                {!isAuthenticated && !isLoading && (
                  <>
                    {/* Carrello raggiungibile anche dagli ospiti: il badge usa
                        useCartCount() (storage locale), funziona senza login. */}
                    <CartButton count={cartCount} />
                    {/* 27/8/2026 (R110) — era `accent-300`: sul terracotta
                        della barra stacca 3,87 volte, sotto il 4,5 richiesto a
                        un testo. `accent-200` arriva a 4,87. */}
                    <Link href={accediHref} className="px-3 py-2 text-white hover:text-accent-200 font-medium focus-visible:outline-white">Accedi</Link>
                    {/*
                      6/9/2026 — DUE PILLOLE GIALLE IDENTICHE, UNA ACCANTO ALL'ALTRA.
                      Il carrello e «Registrati» avevano lo stesso riempimento giallo,
                      lo stesso testo scuro e la stessa forma: cambiava solo un po' di
                      spazio ai lati. Nell'angolo in alto a destra due azioni molto
                      diverse pesavano uguale, e chi ha già scelto cosa comprare non
                      trovava subito il carrello. Ora il pieno giallo resta a uno solo —
                      il carrello, che è la strada per pagare — e «Registrati» diventa
                      un contorno bianco sul terracotta della barra: si vede benissimo
                      (il bianco su quel fondo stacca 6,7 volte, ne bastano 4,5) ma non
                      compete più col carrello.
                    */}
                    <Link href="/sign-up" title="Registrati" className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 border border-white/70 hover:border-white hover:bg-white/10 text-white hover:text-white px-2.5 lg:px-4 py-2 rounded-full font-semibold transition-colors focus-visible:outline-white">
                      <UserPlus size={16} strokeWidth={2.2} aria-hidden className="lg:hidden" />
                      <span className="sr-only lg:not-sr-only">Registrati</span>
                    </Link>
                  </>
                )}

                {isAuthenticated && (
                  <>
                    {(role === 'buyer' || (isSeller && shoppingMode)) && (
                      <IconButton href="/favorites" label="Preferiti" badge={favCount} unita="salvati">
                        <Heart size={20} strokeWidth={2} />
                      </IconButton>
                    )}
                    <IconButton href="/messages" label="Messaggi" badge={msgUnread}>
                      <MessageCircle size={20} strokeWidth={2} />
                    </IconButton>
                    <IconButton href="/notifications" label="Notifiche" badge={notifCount}>
                      <Bell size={20} strokeWidth={2} />
                    </IconButton>
                    {canPurchase && (
                      <CartButton count={cartCount} />
                    )}
                    {/* 17/11/2026 (R01-005) — Fra 768 e 1023 px il nome è sr-only e resta l'icona sola:
                        il title lo dice anche a chi vede, come per «Registrati».
                        21/11/2026 (R01-001) — Ma il title non si vede col dito né da tastiera, e sui tablet
                        l'icona restava senza nome. Scelta del 19/11: sotto lg i tre tasti stanno nel menu
                        dell'account, col loro nome (una scritta sotto l'icona toglierebbe spazio alla ricerca). */}
                    {isSeller && (
                      <Link href="/seller/orders" title="Ordini" className="ml-1 hidden lg:inline-flex items-center gap-1.5 bg-white/10 hover:bg-white/20 text-white hover:text-white px-3 py-2 rounded-full text-sm font-semibold focus-visible:outline-white">
                        <Package size={16} strokeWidth={2.2} aria-hidden />
                        <span className="sr-only lg:not-sr-only">Ordini</span>
                      </Link>
                    )}
                    {isRider && (
                      <Link href="/rider" title="Consegne" className="ml-1 hidden lg:inline-flex items-center gap-1.5 bg-white/10 hover:bg-white/20 text-white hover:text-white px-3 py-2 rounded-full text-sm font-semibold focus-visible:outline-white">
                        <Bike size={16} strokeWidth={2.2} aria-hidden />
                        <span className="sr-only lg:not-sr-only">Consegne</span>
                      </Link>
                    )}
                    {/* 1/12/2026 — Nicola: la pagina dell'agente nel menu principale, anche sul computer. */}
                    {agente && (
                      <Link href="/agente" title="Pagina dell’agente" className="ml-1 hidden lg:inline-flex items-center gap-1.5 bg-white/10 hover:bg-white/20 text-white hover:text-white px-3 py-2 rounded-full text-sm font-semibold focus-visible:outline-white">
                        <ClipboardList size={16} strokeWidth={2.2} aria-hidden />
                        <span className="sr-only lg:not-sr-only">Agente</span>
                      </Link>
                    )}
                    {isAdmin && (
                      <Link href="/admin" title="Admin" className="ml-1 hidden lg:inline-flex items-center gap-1.5 bg-white/10 hover:bg-white/20 text-white hover:text-white px-3 py-2 rounded-full text-sm font-semibold focus-visible:outline-white">
                        <Shield size={16} strokeWidth={2.2} aria-hidden />
                        <span className="sr-only lg:not-sr-only">Admin</span>
                      </Link>
                    )}
                    <UserMenu
                      displayName={displayName}
                      storeLogo={profile?.store_logo ?? null}
                      role={role}
                      isSeller={isSeller}
                      isRider={isRider}
                      isAdmin={isAdmin}
                      agente={agente}
                      onSignOut={handleSignOut}
                    />
                  </>
                )}
              </nav>
            </div>
          </div>
        </div>

        {/* MOBILE */}
        <div className="md:hidden">
          <div className="container mx-auto px-3 py-2.5">
            {/* R12-008 — A 280 px col testo al 200% logo, pillola e «Accedi» non stanno in una riga: la
                pillola si stringeva a zero e finiva sotto il logo. Ora la riga va a capo e la pillola
                tiene la sua larghezza. */}
            <div className="flex flex-wrap items-center gap-2">
              <Link href="/" className="relative before:absolute before:inset-x-0 before:-inset-y-3 before:content-[''] shrink-0 text-white hover:text-white text-xl font-serif font-extrabold whitespace-nowrap leading-none focus-visible:outline-white">
                <span className="text-accent-300">{branding.wordmark.accent}</span>{branding.wordmark.rest}
              </Link>
              <div className="flex-1 basis-auto flex justify-center">
                <LocationPill compact />
              </div>
              {isAuthenticated && canPurchase && (
                <Link href="/cart" className="relative shrink-0 inline-flex p-2 text-white hover:text-white focus-visible:outline-white">
                  <ShoppingCart size={22} strokeWidth={2} aria-hidden />
                  <span className="sr-only">Carrello{cartCount > 0 ? `, ${cartCount} ${cartCount === 1 ? 'articolo' : 'articoli'}` : ''}</span>
                  {cartCount > 0 && (
                    <span aria-hidden className="pointer-events-none absolute -top-0.5 -right-0.5 bg-accent-500 text-ink-900 text-2xs font-bold rounded-full min-w-[18px] h-[18px] px-1 flex items-center justify-center leading-none">
                      {cartCount > 99 ? '99+' : cartCount}
                    </span>
                  )}
                </Link>
              )}
              {!isAuthenticated && !isLoading && (
                <>
                  {cartCount > 0 ? (
                    <Link href="/cart" className="relative shrink-0 inline-flex p-2 text-white hover:text-white focus-visible:outline-white">
                      <ShoppingCart size={22} strokeWidth={2} aria-hidden />
                      <span className="sr-only">Carrello, {cartCount} {cartCount === 1 ? 'articolo' : 'articoli'}</span>
                      <span aria-hidden className="pointer-events-none absolute -top-0.5 -right-0.5 bg-accent-500 text-ink-900 text-2xs font-bold rounded-full min-w-[18px] h-[18px] px-1 flex items-center justify-center leading-none">
                        {cartCount > 99 ? '99+' : cartCount}
                      </span>
                    </Link>
                  ) : (
                    <Link href={accediHref} className="min-w-0 [overflow-wrap:anywhere] text-right text-sm text-white font-medium hover:text-accent-200 focus-visible:outline-white">Accedi</Link>
                  )}
                </>
              )}
            </div>
            <div className="mt-2">
              <SearchBar placeholder="Cerca a Piacenza…" />
            </div>
          </div>
        </div>

        {/* SUB — CategoryBar sticky, no auto-hide */}
        {showCategoryBar && (
          <div className="border-t border-primary-600/40 bg-primary-700">
            <CategoryBar />
          </div>
        )}
      </div>
    </header>
  );
}

// ---------------------------------------------------------------------------

// 31/8/2026 — L'ANELLO DEL FUOCO, SUL TERRACOTTA, NON SI VEDEVA.
// Il segno che dice «sei qui» a chi naviga col tasto Tab è, di regola, un
// filetto terracotta (app/globals.css): sul fondo terracotta della barra
// stacca 1,34 volte su 1, cioè è invisibile. Il filetto si disegna FUORI dal
// comando (l'outline è staccato di due pixel), quindi il fondo che conta è
// quello della barra: bianco su quel terracotta stacca 6,67. Le scritte
// «Accedi» e «Registrati», la pillola dell'indirizzo e la riga delle categorie
// lo facevano già; il logo, il carrello, le tre icone e il menu dell'account
// no — e sono proprio i comandi che una persona usa per uscire dal sito.

// 27/8/2026 (R109) — c'era `aria-label={label}` sul link, e un `aria-label`
// non si somma al contenuto: lo sostituisce. La pallina col numero stava
// dentro il link e non veniva pronunciata mai — cinque notifiche non lette e
// il lettore diceva «Notifiche». È lo stesso difetto già corretto qui sotto
// sul carrello (nota «#137»): il nome si compone dal contenuto.
// Esportato perché una prova possa montarlo da solo.
export const IconButton = ({ href, label, badge, unita = 'non letti', children }: {
  href: string;
  label: string;
  badge?: number;
  /** Di che cosa parla il numero: «non letti», «preferiti», «articoli». */
  unita?: string;
  children: React.ReactNode;
}) => (
  <Link
    href={href}
    title={label}
    className="relative p-2 text-white hover:text-white hover:bg-white/10 rounded-full transition-colors focus-visible:outline-white"
  >
    <span aria-hidden>{children}</span>
    <span className="sr-only">{label}</span>
    {badge && badge > 0 ? (
      <>
        <span aria-hidden className="absolute -top-0.5 -right-0.5 bg-accent-500 text-ink-900 text-2xs font-bold rounded-full min-w-[18px] h-[18px] px-1 flex items-center justify-center">
          {badge > 99 ? '99+' : badge}
        </span>
        <span className="sr-only">, {badge} {unita}</span>
      </>
    ) : null}
  </Link>
);

// 137 — L'`aria-label="Carrello"` copriva tutto il contenuto del link, badge
// compreso: chi usa un lettore di schermo sentiva «Carrello» e basta, senza mai
// sapere quanti articoli ci fossero dentro. Il nome si compone dal contenuto.
const CartButton = ({ count }: { count: number }) => (
  <Link
    href="/cart"
    title="Carrello"
    className="ml-1 inline-flex items-center gap-1.5 bg-accent-500 hover:bg-accent-600 text-ink-900 px-3 py-2 rounded-full text-sm font-bold transition-colors relative focus-visible:outline-white"
  >
    <ShoppingCart size={16} strokeWidth={2.4} aria-hidden />
    <span className="hidden lg:inline">Carrello</span>
    <span className="sr-only lg:hidden">Carrello</span>
    {count > 0 && (
      <>
        <span aria-hidden className="bg-ink-900 text-accent-400 text-2xs font-bold rounded-full min-w-[18px] h-[18px] px-1 flex items-center justify-center">
          {count > 99 ? '99+' : count}
        </span>
        <span className="sr-only">, {count} {count === 1 ? 'articolo' : 'articoli'}</span>
      </>
    )}
  </Link>
);

const UserMenu = ({ displayName, storeLogo, role, isSeller, isRider, isAdmin, agente = false, onSignOut }: {
  displayName: string;
  storeLogo?: string | null;
  role: Role;
  isSeller: boolean;
  isRider: boolean;
  isAdmin: boolean;
  /** 1/12/2026 — Agente attivo: in cima al menu la sua pagina. */
  agente?: boolean;
  onSignOut: () => void;
}) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    /**
     * 6/9/2026 — SUL TELEFONO IL PANNELLO POTEVA RESTARE APERTO.
     * Si ascoltava solo `mousedown`, che è un evento del mouse: su Safari iOS
     * il tocco lo fa nascere solo sopra gli elementi che il browser considera
     * cliccabili, quindi un dito appoggiato su un pezzo qualunque di pagina
     * poteva non chiudere niente. `pointerdown` è lo stesso gesto per dito,
     * penna e mouse insieme: un solo ascoltatore, tutti e tre i modi di
     * indicare. (Il dito su un vero iPhone non l'ho potuto provare da qui.)
     */
    const onClick = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onClick);
    return () => document.removeEventListener('pointerdown', onClick);
  }, [open]);

  /**
   * #144 — Il menu si dichiarava `role="menu"`, che e' un ruolo impegnativo:
   * chi lo usa si aspetta le frecce su e giu', Home e Fine, un solo elemento
   * raggiungibile col Tab, e l'uscita con Esc. Qui non c'era niente di tutto
   * questo — solo dei link normali travestiti. La promessa sbagliata e' peggio
   * di nessuna promessa: lo screen reader annuncia «menu» e la tastiera si
   * comporta in un altro modo.
   *
   * La strada scelta e' la piu' onesta e la piu' economica: si toglie il
   * travestimento (restano `<ul>` e `<li>` con link veri, che funzionano da
   * sempre) e si aggiunge quello che davvero mancava — Esc che chiude e
   * riporta il fuoco sul pulsante, e la chiusura quando il fuoco esce.
   */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const initial = displayName?.[0]?.toUpperCase() ?? '?';

  return (
    <div ref={ref} className="relative ml-1">
      <button
        type="button"
        ref={triggerRef}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 hover:bg-white/10 px-2 py-1.5 rounded-full transition-colors focus-visible:outline-white"
        aria-label="Menu account"
        aria-expanded={open}
      >
        {isSeller && storeLogo ? (
          <span className="w-9 h-9 rounded-full ring-2 ring-white/20 overflow-hidden bg-white relative shrink-0">
            <Image src={storeLogo} alt={displayName} fill sizes="36px" loader={caricatoreFotoRemote} className="object-cover" />
          </span>
        ) : (
          <span className={`w-9 h-9 rounded-full ring-2 ring-white/20 flex items-center justify-center text-sm font-bold uppercase ${
            isSeller ? 'bg-accent-500 text-ink-900' :
            isRider  ? 'bg-olive-600 text-white' :
            isAdmin  ? 'bg-secondary-500 text-white' :
                       'bg-cream-200 text-primary-700'
          }`}>
            {isSeller ? <Store size={16} /> : isRider ? <Bike size={16} /> : initial}
          </span>
        )}
        <span className="hidden xl:flex flex-col leading-tight text-left">
          <span className="text-2xs uppercase tracking-label opacity-70">
            {isSeller ? 'Negozio' : isRider ? 'Rider' : isAdmin ? 'Admin' : 'Ciao'}
          </span>
          <span className="font-semibold text-sm truncate max-w-[120px]">{displayName}</span>
        </span>
        <ChevronDown size={14} strokeWidth={2.4} className="opacity-70 hidden xl:block" />
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 w-64 bg-white rounded-xl shadow-warm-lg ring-1 ring-ink-100 overflow-hidden z-50">
          <div className="px-4 py-3 border-b border-ink-100 bg-cream-100 flex items-center gap-3">
            {isSeller && storeLogo ? (
              <span className="w-11 h-11 rounded-full overflow-hidden bg-white ring-1 ring-ink-100 relative shrink-0">
                <Image src={storeLogo} alt={displayName} fill sizes="44px" loader={caricatoreFotoRemote} className="object-cover" />
              </span>
            ) : (
              <span className={`w-11 h-11 rounded-full flex items-center justify-center text-base font-bold uppercase shrink-0 ${
                isSeller ? 'bg-accent-500 text-ink-900' :
                isRider  ? 'bg-olive-600 text-white' :
                isAdmin  ? 'bg-secondary-500 text-white' :
                           'bg-primary-100 text-primary-700'
              }`}>
                {isSeller ? <Store size={20} /> : isRider ? <Bike size={20} /> : (displayName?.[0]?.toUpperCase() ?? '?')}
              </span>
            )}
            <div className="min-w-0">
              <p className="text-xs text-ink-500 uppercase tracking-label">
                {isSeller ? 'Negozio' : isRider ? 'Rider' : isAdmin ? 'Admin' : 'Ciao'}
              </p>
              <p className="font-semibold text-ink-900 truncate">{displayName}</p>
            </div>
          </div>
          <ul className="py-1 text-ink-700">
            {agente && <MenuLink href="/agente" icon={ClipboardList} label="Pagina dell’agente" />}
            {getAccountMenuItems(role).map((it) => (
              <MenuLink key={it.href} href={it.href} icon={it.icon} label={it.label} />
            ))}
            {/* R01-001 — Sotto lg i tasti Ordini, Consegne e Admin della testata stanno qui: il menu del
                ruolo principale li ha già; a chi ha anche un altro mestiere si aggiunge il suo. */}
            {role === 'admin' && isSeller && <MenuLink href="/seller/orders" icon={Package} label="Ordini ricevuti" />}
            {(role === 'admin' || role === 'seller') && isRider && <MenuLink href="/rider" icon={Bike} label="Consegne" />}
            <li aria-hidden><div className="border-t border-ink-100 my-1" /></li>
            {/* 25/11/2026 — Più account, senza uscire (Nicola). */}
            <li><CambiaAccount /></li>
            {/* 29/11/2026 — Il buio, su richiesta (Nicola): lib/design/tema-notturno.ts. */}
            <li><InterruttoreNotturno /></li>
            <li aria-hidden><div className="border-t border-ink-100 my-1" /></li>
            <li>
              <button
                type="button"
                onClick={onSignOut}
                className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-secondary-600 hover:bg-secondary-50 font-medium"
              >
                <LogOut size={16} strokeWidth={2.2} />
                Esci
              </button>
            </li>
          </ul>
        </div>
      )}
    </div>
  );
};

const MenuLink = ({ href, icon: Icon, label }: { href: string; icon: typeof Bell; label: string }) => (
  <li>
    <Link href={href} className="flex items-center gap-3 px-4 py-2 text-sm hover:bg-cream-100">
      <Icon size={16} strokeWidth={2.2} className="text-ink-500 shrink-0" aria-hidden />
      <span className="font-medium">{label}</span>
    </Link>
  </li>
);
