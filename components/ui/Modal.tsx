'use client';

import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { bloccaScorrimento } from '@/lib/blocca-scorrimento';

/**
 * Modal primitive — bottom sheet su mobile, centered su desktop.
 *
 * Esperti consultati:
 * - Accessibility Specialist: "role=dialog + aria-modal + aria-labelledby +
 *   focus trap + Esc to close + click outside opzionale + return focus."
 * - Mobile UX Specialist: "Bottom sheet mobile (items-end) > centered modal —
 *   pollice ergonomico. Desktop: centered."
 * - Senior UX Designer: "Body lock scroll quando aperto. Animation slide-up
 *   mobile, fade desktop."
 */

// R01-001 — Un campo con tabindex="-1" non si raggiunge con Tab: non deve contare ne' come primo
// ne' come ultimo della trappola del fuoco, altrimenti il fuoco esce dalla finestra.
const ATTIVABILI = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]',
]
  .map((s) => `${s}:not([tabindex="-1"])`)
  .join(', ');

type Props = {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  closeOnBackdrop?: boolean;
  closeOnEsc?: boolean;
};

const SIZES = {
  sm: 'sm:max-w-sm',
  md: 'sm:max-w-md',
  lg: 'sm:max-w-lg',
  xl: 'sm:max-w-2xl',
};

/**
 * Revisione S10 — Le finestre aperte, dalla piu' vecchia alla piu' recente.
 * Esc chiude solo quella in cima: due Modal sovrapposti ascoltano tutti e due
 * su window, e stopPropagation non ferma l'altro ascoltatore.
 */
const pilaDelleFinestre: symbol[] = [];

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  closeOnBackdrop = true,
  closeOnEsc = true,
}: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const autoId = useId();
  const previousActiveElement = useRef<HTMLElement | null>(null);
  const identita = useRef<symbol | null>(null);

  // Body scroll lock + return focus
  useEffect(() => {
    if (!open) return;
    previousActiveElement.current = document.activeElement as HTMLElement | null;
    // 2/12/2026 — Il blocco passa dal contatore comune (lib/blocca-scorrimento.ts): rimettere «il valore
    // trovato» lasciava la pagina bloccata quando due pannelli si sovrapponevano.
    const rilascia = bloccaScorrimento();
    // Focus first focusable inside
    setTimeout(() => {
      // R18-009 — Chi lo chiede con `data-autofocus` ha il fuoco iniziale sul suo campo; gli altri
      // dialoghi restano com'erano (primo elemento attivabile).
      const first = dialogRef.current?.querySelector<HTMLElement>('[data-autofocus]:not([disabled])') ?? dialogRef.current?.querySelector<HTMLElement>(
        ATTIVABILI,
      );
      first?.focus();
    }, 10);
    return () => {
      rilascia();
      previousActiveElement.current?.focus?.();
    };
  }, [open]);

  // 145 — Prima Esc e trappola del fuoco stavano nello STESSO effetto, con una
  // sola guardia: `if (!open || !closeOnEsc) return;`. Passando
  // `closeOnEsc={false}` — cosa che si fa per i dialoghi che chiedono una
  // scelta obbligata — si spegneva anche la trappola, e il fuoco usciva dietro
  // il velo. Cioè: proprio il dialogo da cui NON si deve uscire era l'unico da
  // cui si usciva. Due effetti separati, due guardie diverse.
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
          ATTIVABILI,
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open]);

  // La chiusura con Esc, invece, si può disattivare: è una scelta di prodotto.
  useEffect(() => {
    if (!open) return;
    const io = Symbol('modal');
    pilaDelleFinestre.push(io);
    identita.current = io;
    return () => {
      const i = pilaDelleFinestre.indexOf(io);
      if (i >= 0) pilaDelleFinestre.splice(i, 1);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !closeOnEsc) return;
    const handler = (e: KeyboardEvent) => {
      if (pilaDelleFinestre[pilaDelleFinestre.length - 1] !== identita.current) return;
      // S10 (5/11/2026) — Una finestra aperta sopra questa (la conferma di
      // ConfirmDialog ascolta su `document`, che arriva prima di `window`) ha
      // gia' usato l'Esc e lo segna: allora non si chiude anche quella sotto,
      // con dentro la modifica dell'amministratore.
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, closeOnEsc, onClose]);

  if (!open) return null;
  if (typeof document === 'undefined') return null;

  // 145 — L'identificativo derivava dal TESTO del titolo: due dialoghi con lo
  // stesso titolo aperti nella stessa pagina producevano due `id` uguali, e il
  // collegamento fra dialogo e titolo puntava a caso.
  const titleId = `modal-title-${autoId}`;
  const descId  = description ? `${titleId}-desc` : undefined;

  return createPortal(
    <div
      onClick={closeOnBackdrop ? onClose : undefined}
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4 animate-fade-in"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'bg-white w-full rounded-t-2xl sm:rounded-2xl shadow-warm-xl overflow-hidden max-h-[90vh] flex flex-col animate-slide-up',
          SIZES[size],
        )}
      >
        <header className="px-5 py-4 border-b border-cream-200 flex items-center justify-between flex-shrink-0">
          <div className="flex-1 min-w-0">
            {/* La dimensione va dichiarata: senza una classe `text-*` questo h2
                ereditava il default di globals.css (30px, serif Fraunces) e con
                `truncate` i titoli veri si tagliavano. Misurato nel browser: su
                un modale `sm` restano 332px utili e «Condividi la lista della
                spesa» ne occupava 363, «Scansiona il codice a barre» 341.
                Allineato a ConfirmDialog, che è la finestra gemella. */}
            <h2 id={titleId} className="text-lg sm:text-xl font-bold text-ink-900 truncate">{title}</h2>
            {description && <p id={descId} className="text-xs text-ink-500 mt-0.5">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi"
            className="text-ink-500 hover:text-ink-900 hover:bg-cream-100 rounded-full p-2 transition-colors flex-shrink-0 ml-3"
          >
            <X size={20} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-5">{children}</div>

        {footer && (
          <footer className="px-5 py-4 border-t border-cream-200 flex items-center justify-end gap-2 flex-shrink-0">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}
