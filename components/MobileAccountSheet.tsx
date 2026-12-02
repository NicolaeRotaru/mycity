'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { caricatoreLogoNegozio } from '@/components/StoreAvatar';
import { usePathname, useRouter } from 'next/navigation';
import { Store, Bike, LogOut, X, ClipboardList } from 'lucide-react';
import CambiaAccount from '@/components/account/CambiaAccount';
import InterruttoreNotturno from '@/components/account/InterruttoreNotturno';
import { getAccountMenuItems, type MenuRole } from '@/lib/account-menu';
import { useCloseOnBack } from './hooks/useCloseOnBack';
import { useBottomSheetA11y } from './hooks/useBottomSheetA11y';

type Props = {
  open: boolean;
  onClose: () => void;
  role: MenuRole;
  displayName: string;
  storeLogo?: string | null;
  /** 1/12/2026 — Agente attivo: in cima la sua pagina, come nella tendina del computer. */
  agente?: boolean;
  onSignOut: () => void;
};

/**
 * Pannello account a scomparsa dal basso (solo mobile). Espone le stesse voci
 * della tendina desktop, dato che su mobile quella tendina non esiste.
 * Si apre dalla tab "Io" della MobileTabBar, per tutti i ruoli.
 */
export default function MobileAccountSheet({ open, onClose, role, displayName, storeLogo, agente = false, onSignOut }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  // Tasto "indietro" di sistema (es. Samsung): chiude solo il drawer, niente navigazione.
  const navigatingRef = useCloseOnBack(open, onClose);

  // Navigazione esplicita: segnala a useCloseOnBack che stiamo navigando (così
  // la chiusura non fa un history.back che annullerebbe la navigazione), poi
  // chiude il drawer e naviga via router.
  const handleNavigate = (e: React.MouseEvent, href: string) => {
    // Lascia che cmd/ctrl/shift-click o tasto centrale aprano in una nuova scheda.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    // 28/11/2026 (ricollaudo) — La voce della pagina dove sei chiude e basta: senza navigazione,
    // useCloseOnBack toglie la voce di cronologia del pannello, e un Indietro torna alla pagina di prima.
    if (href === pathname) { onClose(); return; }
    navigatingRef.current = true;
    onClose();
    // 28/11/2026 (collaudo del menu dell'account) — Con `push` la voce che `useCloseOnBack` aggiunge
    // all'apertura restava sotto la pagina nuova, e il primo Indietro non faceva niente. `replace` la
    // sostituisce con la pagina scelta. Stesso difetto e stessa correzione di components/ui/MenuSezioni.tsx.
    router.replace(href);
  };

  // #152 — Esc e blocco dello scorrimento c'erano gia'; mancavano la trappola
  // del fuoco (da tastiera si finiva a navigare la pagina dietro il velo) e il
  // ritorno del fuoco alla chiusura. Stesso hook degli altri pannelli, cosi'
  // non ci sono piu' due modi di fare la stessa cosa.
  const pannelloRef = useRef<HTMLDivElement>(null);
  /**
   * 27/8/2026 (R112) — QUI IL RIFERIMENTO ERA SEMPRE VUOTO.
   *
   * `useBottomSheetA11y` alla chiusura fa `trigger?.focus()`, ma gli veniva
   * passato un `useRef` creato e mai attaccato a nessun elemento: la chiamata
   * non faceva niente e il fuoco cadeva sul corpo della pagina. Chi naviga da
   * tastiera chiudeva il pannello e si ritrovava all'inizio del sito.
   *
   * Invece di far viaggiare un riferimento da chi apre a chi si apre, il
   * pannello si ricorda da solo DOVE stava il fuoco un attimo prima di aprirsi:
   * funziona da qualunque punto lo si apra, anche da un pulsante che non è
   * quello previsto.
   */
  const avvioRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (open) avvioRef.current = document.activeElement as HTMLButtonElement | null;
  }, [open]);
  useBottomSheetA11y(open, pannelloRef, avvioRef, onClose);

  if (!open) return null;

  const items = [...(agente ? [{ href: '/agente', icon: ClipboardList, label: 'Pagina dell’agente' }] : []), ...getAccountMenuItems(role)];
  const isSeller = role === 'seller';
  const isRider = role === 'rider';
  const isAdmin = role === 'admin';

  return (
    <div className="md:hidden fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Menu account">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div ref={pannelloRef} className="absolute bottom-0 inset-x-0 bg-white rounded-t-2xl shadow-warm-lg max-h-[85vh] overflow-y-auto pb-safe">
        <div className="sticky top-0 bg-cream-100 flex items-center justify-between px-4 py-3 border-b border-ink-100">
          <div className="flex items-center gap-3 min-w-0">
            {isSeller && storeLogo ? (
              <span className="w-11 h-11 rounded-full overflow-hidden bg-white ring-1 ring-ink-100 relative shrink-0">
                <Image src={storeLogo} alt={displayName} fill sizes="44px" loader={caricatoreLogoNegozio} className="object-cover" />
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
              <p className="text-xs text-ink-500 uppercase tracking-wide">
                {isSeller ? 'Negozio' : isRider ? 'Rider' : isAdmin ? 'Admin' : 'Ciao'}
              </p>
              <p className="font-semibold text-ink-900 truncate">{displayName}</p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Chiudi" className="p-2 rounded-full hover:bg-cream-200 text-ink-500">
            <X size={20} />
          </button>
        </div>

        <ul className="py-2">
          {items.map((it) => {
            const Icon = it.icon;
            return (
              <li key={it.href}>
                <Link
                  href={it.href}
                  onClick={(e) => handleNavigate(e, it.href)}
                  className="flex items-center gap-3 px-4 py-3 text-sm text-ink-800 hover:bg-cream-100"
                >
                  <Icon size={18} strokeWidth={2.2} className="text-ink-500 shrink-0" aria-hidden />
                  <span className="font-medium">{it.label}</span>
                </Link>
              </li>
            );
          })}
          <li><div className="border-t border-ink-100 my-1" /></li>
          {/* 25/11/2026 — Più account, senza uscire (Nicola). */}
          {/* 30/11/2026 — Il foglio cresce verso l'alto: la finestra degli account si apre sopra la riga. */}
          <li><CambiaAccount apertura="sopra" /></li>
          {/* 29/11/2026 — Il buio, su richiesta (Nicola): lib/design/tema-notturno.ts. */}
          <li><InterruttoreNotturno /></li>
          <li><div className="border-t border-ink-100 my-1" /></li>
          <li>
            <button
              type="button"
              onClick={() => { onClose(); onSignOut(); }}
              className="w-full flex items-center gap-3 px-4 py-3 text-sm text-secondary-600 hover:bg-secondary-50 font-medium"
            >
              <LogOut size={18} strokeWidth={2.2} />
              Esci
            </button>
          </li>
        </ul>
      </div>
    </div>
  );
}
