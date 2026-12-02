'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { AlertTriangle, Check, type LucideIcon } from 'lucide-react';
import { bloccaScorrimento } from '@/lib/blocca-scorrimento';

/**
 * Dialog di conferma globale con API imperativa, sostituto di window.confirm().
 *
 *   const ok = await confirmDialog({
 *     title: "Annullare l'ordine?",
 *     message: "L'azione è irreversibile.",
 *     confirmLabel: "Sì, annulla",
 *     danger: true,
 *   });
 *   if (ok) cancel.mutate();
 *
 * UI:
 *  - Mobile  → bottom sheet che sale dal basso (gesto familiare app-like)
 *  - Desktop → modal centrato classico
 *  - Top accent bar con il gradient brand MyCity (o il rosso del pericolo per danger)
 */

export type ConfirmOptions = {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  // Accetta un'icona Lucide (preferito). Stringhe legacy (vecchie emoji) sono
  // tollerate per retro-compatibilità ma non vengono renderizzate: il fallback
  // brand (AlertTriangle/Check) prende il loro posto.
  icon?: LucideIcon | string;
};

/**
 * 5/11/2026 — TRE ESITI, NON DUE. Il pulsante secondario («Aggiungi») e la chiusura senza scelta
 * (Esc, tocco fuori, un'altra conferma che prende il posto) davano lo stesso `false`: chi chiudeva
 * la domanda del riordino si ritrovava i prodotti aggiunti. `confirmDialog` resta com'era (sì / no);
 * `sceltaDialog` dice anche se la persona ha chiuso senza scegliere.
 */
export type EsitoDialog = 'conferma' | 'alternativa' | 'chiusa';

type State = (ConfirmOptions & { resolve: (esito: EsitoDialog) => void; opener: HTMLElement | null }) | null;

/*
 * 28/10/2026 — LA DICHIARAZIONE DI ACCESSIBILITÀ PROMETTEVA PIÙ DI QUESTO DIALOGO.
 *
 * Il dialogo si dichiara `aria-modal="true"` (allo screen reader: «il resto della pagina è
 * inerte»), ma col Tab se ne usciva, e alla chiusura il fuoco cadeva sul corpo della pagina:
 * chi naviga da tastiera dopo «Annullare l'ordine?» ripartiva dall'inizio. Ora il fuoco resta
 * dentro (Tab e Maiusc+Tab girano fra i bottoni) e torna all'elemento che ha aperto il dialogo.
 * L'elemento si annota quando il dialogo viene CHIESTO: dopo, l'`autoFocus` l'ha già spostato.
 */
const FOCUSABILI =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function fuocoSuccessivo(
  focusabili: readonly HTMLElement[],
  attivo: Element | null,
  indietro: boolean,
): HTMLElement | null {
  if (focusabili.length === 0) return null;
  const i = attivo ? focusabili.indexOf(attivo as HTMLElement) : -1;
  if (i === -1) return indietro ? focusabili[focusabili.length - 1] : focusabili[0];
  if (indietro && i === 0) return focusabili[focusabili.length - 1];
  if (!indietro && i === focusabili.length - 1) return focusabili[0];
  return null; // dentro la lista: il browser va avanti da sé
}

let current: State = null;
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
};
const notify = () => listeners.forEach((cb) => cb());

export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  return sceltaDialog(opts).then((esito) => esito === 'conferma');
}

export function sceltaDialog(opts: ConfirmOptions): Promise<EsitoDialog> {
  return new Promise((resolve) => {
    if (current) current.resolve('chiusa'); // chiudi silenziosamente la precedente
    const opener =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    current = { ...opts, resolve, opener };
    notify();
  });
}

function closeWith(esito: EsitoDialog) {
  if (!current) return;
  const s = current;
  current = null;
  notify();
  if (s.opener && s.opener.isConnected) s.opener.focus?.();
  s.resolve(esito);
}

export function ConfirmDialogHost() {
  const tActions = useTranslations('actions');
  const state = useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
  const boxRef = useRef<HTMLDivElement | null>(null);

  // ESC annulla; Invio NON conferma da solo. Blocca lo scroll mentre è aperto.
  //
  // Il difetto: l'ascoltatore stava su `document` e faceva
  // `if (e.key === 'Enter') closeWith(true)`. Qualunque Invio premuto col
  // dialogo aperto eseguiva l'azione — anche col fuoco sul bottone «Annulla»,
  // anche premuto per abitudine dopo aver letto la domanda. Su un dialogo che
  // chiede «cancello l'account?» quello è il tasto sbagliato da rendere
  // scorciatoia. Ora Invio funziona come su qualsiasi bottone: attiva quello
  // che ha il fuoco, e il browser ci pensa da sé.
  useEffect(() => {
    if (!state) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); closeWith('chiusa'); return; }
      if (e.key === 'Tab' && boxRef.current) {
        const lista = Array.from(boxRef.current.querySelectorAll<HTMLElement>(FOCUSABILI));
        const prossimo = fuocoSuccessivo(lista, document.activeElement, e.shiftKey);
        if (prossimo) { e.preventDefault(); prossimo.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    // 2/12/2026 — Il contatore comune (lib/blocca-scorrimento.ts): una conferma aperta sopra una finestra
    // rimetteva il blocco alla chiusura, e la pagina non scorreva più.
    const rilascia = bloccaScorrimento();
    return () => {
      document.removeEventListener('keydown', onKey);
      rilascia();
    };
  }, [state]);

  if (!state) return null;

  const isDanger = !!state.danger;
  // Le icone Lucide sono componenti (forwardRef → oggetto/funzione). Le stringhe
  // legacy (vecchie emoji) ricadono sul fallback brand: la UI resta senza emoji.
  const Icon = state.icon && typeof state.icon !== 'string'
    ? state.icon
    : (isDanger ? AlertTriangle : Check);

  const accentBar = isDanger
    ? 'bg-gradient-to-r from-red-500 via-red-600 to-red-700'
    : 'bg-gradient-to-r from-primary-600 via-primary-700 to-secondary-600';

  const iconBg = isDanger
    ? 'bg-gradient-to-br from-red-100 to-red-50 text-red-600 ring-red-200'
    : 'bg-gradient-to-br from-primary-100 to-secondary-100 text-primary-700 ring-primary-200';

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm animate-fadeIn"
      onClick={(e) => { if (e.target === e.currentTarget) closeWith('chiusa'); }}
      role="dialog"
      aria-modal="true"
      // #152 — Il messaggio («l'azione è irreversibile») non veniva annunciato
      // con il titolo: chi usa uno screen reader sentiva solo la domanda, senza
      // la frase che spiega cosa si sta per perdere.
      aria-describedby={state.message ? 'confirm-message' : undefined}
      aria-labelledby="confirm-title"
    >
      <div
        ref={boxRef}
        className="bg-white w-full sm:w-auto sm:min-w-[420px] sm:max-w-md rounded-t-3xl sm:rounded-2xl shadow-warm-xl overflow-hidden animate-slideUp sm:animate-popIn pb-[max(env(safe-area-inset-bottom),16px)] sm:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top accent bar brand */}
        <div className={`h-1.5 ${accentBar}`} />

        {/* Handle del bottom sheet (solo mobile) */}
        <div className="sm:hidden flex justify-center pt-2 pb-1">
          <div className="w-10 h-1 rounded-full bg-cream-200" />
        </div>

        {/* Corpo */}
        <div className="px-6 pt-4 sm:pt-7 pb-6 text-center">
          <div
            className={`w-14 h-14 mx-auto rounded-2xl ${iconBg} ring-4 flex items-center justify-center mb-4`}
          >
            <Icon size={24} strokeWidth={2.2} aria-hidden />
          </div>
          <h2
            id="confirm-title"
            className="text-lg sm:text-xl font-extrabold text-ink-900 leading-snug"
          >
            {state.title}
          </h2>
          {state.message && (
            <p id="confirm-message" className="mt-2 text-sm text-ink-500 leading-relaxed max-w-[36ch] mx-auto">
              {state.message}
            </p>
          )}
        </div>

        {/* Bottoni */}
        <div className="px-6 pb-6 sm:pb-7 grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => closeWith('alternativa')}
            autoFocus={isDanger}
            className="px-4 py-3 rounded-xl font-semibold text-ink-700 bg-white border-2 border-cream-300 hover:border-cream-300 hover:bg-cream-50 active:scale-[0.98] transition-all"
          >
            {state.cancelLabel ?? tActions('cancel')}
          </button>
          <button
            type="button"
            onClick={() => closeWith('conferma')}
            // Sul dialogo distruttivo il fuoco parte da «Annulla» (vedi sopra):
            // chi tira via le mani dalla tastiera non deve cancellare niente.
            autoFocus={!isDanger}
            className={`px-4 py-3 rounded-xl font-bold text-white shadow-warm active:scale-[0.98] transition-all ${
              isDanger
                ? 'bg-red-600 hover:bg-red-700 shadow-red-200'
                : 'bg-gradient-to-r from-primary-600 to-secondary-600 hover:from-primary-700 hover:to-secondary-700 shadow-primary-200'
            }`}
          >
            {state.confirmLabel ?? tActions('confirm')}
          </button>
        </div>
      </div>
    </div>
  );
}
