'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Bell, ChevronsUpDown, ExternalLink, LogOut, UserRound } from 'lucide-react';
import CambiaAccount from '@/components/account/CambiaAccount';
import InterruttoreNotturno from '@/components/account/InterruttoreNotturno';
import { useBottomSheetA11y } from '@/components/hooks/useBottomSheetA11y';
import { useNotificationsCount } from '@/components/hooks/useNotificationsCount';

/**
 * L'ACCOUNT DELL'ADMIN, IN FONDO ALLA BARRA, COME IL NEGOZIO — 29/11/2026.
 *
 * Nicola, guardando la barra laterale dell'admin: «guarda in basso a sinistra dove c'è Assistenza MyCity e
 * tutte le voci sotto, fallo diventare un menu come quello del venditore». Prima c'erano sette righe sempre
 * aperte (nome, Notifiche, Torna al sito, ogni «Passa a…», Aggiungi un altro account, Esci) che si mangiavano
 * metà della barra: le voci di lavoro sopra stavano in poco spazio e andavano scorse.
 *
 * Ora è come in components/seller/MenuAccount.tsx: in fondo resta una riga sola, le iniziali col nome e
 * «Admin», e un clic apre il menu verso l'alto con notifiche, profilo, il cambio di account, la modalità
 * notturna, il marketplace e l'uscita. Le notifiche da leggere si vedono anche a menu chiuso: il pallino
 * sulle iniziali e il numero accanto a «Admin».
 *
 * Esc chiude, il fuoco entra nel menu e alla chiusura torna sul pulsante (components/hooks/useBottomSheetA11y.ts);
 * un clic fuori o il cambio di pagina chiudono.
 */
export default function MenuAccountAdmin({
  nome,
  iniziali,
  email,
  onEsci,
  idMenu,
}: {
  nome: string;
  iniziali: string;
  email: string | null;
  onEsci: () => void;
  /** La barra del computer e il cassetto del telefono hanno ognuno il suo menu: l'id deve essere diverso. */
  idMenu: string;
}) {
  const pathname = usePathname() ?? '';
  const nonLette = useNotificationsCount();
  const [aperto, setAperto] = useState(false);
  const contenitoreRef = useRef<HTMLDivElement>(null);
  const pannelloRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useBottomSheetA11y(aperto, pannelloRef, triggerRef, () => setAperto(false), { bloccaScorrimento: false });

  useEffect(() => {
    if (!aperto) return;
    const fuori = (e: PointerEvent) => {
      if (!contenitoreRef.current?.contains(e.target as Node)) setAperto(false);
    };
    document.addEventListener('pointerdown', fuori);
    return () => document.removeEventListener('pointerdown', fuori);
  }, [aperto]);
  useEffect(() => { setAperto(false); }, [pathname]);

  const contoBreve = nonLette > 99 ? '99+' : String(nonLette);
  const notifiche = nonLette > 0 ? `${nonLette} notifiche da leggere` : 'nessuna notifica da leggere';
  const voce =
    'flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm font-medium text-ink-800 hover:bg-cream-50';

  return (
    <div ref={contenitoreRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setAperto((a) => !a)}
        aria-haspopup="dialog"
        aria-expanded={aperto}
        aria-controls={idMenu}
        aria-label={`Il tuo account: ${nome}, Admin, ${notifiche}`}
        title={`${nome} · Admin`}
        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors duration-300 ease-armonia hover:bg-white/5 motion-reduce:transition-none ${
          aperto ? 'bg-white/10' : ''
        }`}
      >
        <span className="relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary-600 text-sm font-bold text-white">
          {iniziali}
          {nonLette > 0 && (
            <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-ink-900 bg-accent-400" aria-hidden />
          )}
        </span>
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-sm font-bold text-white">{nome}</span>
          <span className="flex items-center gap-1.5 text-xs text-white/60">
            Admin
            {nonLette > 0 && (
              <span aria-hidden className="inline-flex items-center gap-0.5 font-semibold text-accent-300">
                · <Bell size={11} strokeWidth={2.4} /> {contoBreve}
              </span>
            )}
          </span>
        </span>
        <ChevronsUpDown size={16} className="shrink-0 text-white/50" aria-hidden />
      </button>

      {aperto && (
        <div
          ref={pannelloRef}
          id={idMenu}
          role="dialog"
          aria-label="Il tuo account"
          className="absolute bottom-full left-0 right-0 z-modal mb-f1 min-w-[220px] max-h-[calc(100dvh-6rem)] overflow-y-auto overscroll-contain rounded-xl border border-cream-200 bg-surface-0 text-ink-900 shadow-warm-xl"
        >
          <div className="border-b border-cream-200 px-4 py-3">
            <p className="truncate text-sm font-bold">{nome}</p>
            {email && <p className="truncate text-xs text-ink-500">{email}</p>}
          </div>
          <Link href="/notifications" prefetch={false} className={voce} aria-label={`Notifiche: ${notifiche}`}>
            <Bell size={16} className="shrink-0 text-ink-500" aria-hidden />
            <span className="min-w-0 flex-1">Notifiche</span>
            {nonLette > 0 && (
              <span aria-hidden className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-secondary-600 px-1 text-xs font-bold text-white">
                {contoBreve}
              </span>
            )}
          </Link>
          <Link href="/profile" prefetch={false} className={voce}>
            <UserRound size={16} className="shrink-0 text-ink-500" aria-hidden />
            Il tuo profilo
          </Link>
          {/* 25/11/2026 — Più account, senza uscire (Nicola). 29/11 — e il buio. */}
          <div className="border-t border-cream-200">
            {/* 30/11/2026 — Il menu cresce verso l'alto: la finestra degli account si apre sopra la riga. */}
            <CambiaAccount apertura="sopra" />
            <InterruttoreNotturno />
          </div>
          <div className="border-t border-cream-200">
            <Link href="/" prefetch={false} className={voce}>
              <ExternalLink size={16} className="shrink-0 text-ink-500" aria-hidden />
              Torna al sito
            </Link>
            <button type="button" onClick={onEsci} className={voce}>
              <LogOut size={16} className="shrink-0 text-ink-500" aria-hidden />
              Esci
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
