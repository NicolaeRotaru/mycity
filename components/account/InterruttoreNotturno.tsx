'use client';

import { Moon, Sun } from 'lucide-react';
import { useTemaNotturno } from '@/components/hooks/useTemaNotturno';

/**
 * «MODALITÀ NOTTURNA» — 29/11/2026. Nicola: «aggiungi a mycity la funzionalità di cambia lo schermo in
 * modalità notturna».
 *
 * Un interruttore solo, uguale ovunque, accanto a «Cambia account»: nel menu del cliente (computer e
 * telefono), del negozio, del fattorino e dell'admin; e nel piè di pagina per chi non ha un account.
 * È un `role="switch"`: chi usa un lettore di schermo sente «Modalità notturna, interruttore, attivo».
 * `tono="scuro"` per i menu su fondo scuro, `tono="piede"` per la riga piccola del piè di pagina.
 */
export default function InterruttoreNotturno({ tono = 'chiaro' }: { tono?: 'chiaro' | 'scuro' | 'piede' }) {
  const { scuro, cambia } = useTemaNotturno();
  const Icona = scuro ? Sun : Moon;

  if (tono === 'piede') {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={scuro}
        onClick={cambia}
        data-testid="interruttore-notturno"
        className="inline-flex items-center gap-1.5 rounded underline hover:text-primary-700"
      >
        <Icona size={13} strokeWidth={2} aria-hidden />
        Modalità notturna: {scuro ? 'accesa' : 'spenta'}
      </button>
    );
  }

  const suScuro = tono === 'scuro';
  const voce = suScuro
    ? 'flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium text-white/[0.78] transition-colors hover:bg-white/5 hover:text-white'
    : 'flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm font-medium text-ink-800 hover:bg-cream-50';
  // La levetta: acceso è terracotta col pallino a destra, spento è grigio col pallino a sinistra.
  // Il pallino è bianco fisso (`bg-[#FFFFFF]`, non `bg-white`): `bg-white` di notte diventa il fondo delle
  // schede, e sul binario grigio scuro il pallino sparirebbe.
  const binario = scuro ? 'bg-primary-600' : suScuro ? 'bg-white/20' : 'bg-ink-200';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={scuro}
      onClick={cambia}
      data-testid="interruttore-notturno"
      className={voce}
    >
      <Icona size={16} className={`shrink-0 ${suScuro ? '' : 'text-ink-500'}`} aria-hidden />
      <span className="min-w-0 flex-1">Modalità notturna</span>
      <span
        aria-hidden
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-300 ease-armonia motion-reduce:transition-none ${binario}`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-[#FFFFFF] shadow-sm-neutral transition-transform duration-300 ease-armonia motion-reduce:transition-none ${scuro ? 'translate-x-[18px]' : 'translate-x-0.5'}`}
        />
      </span>
    </button>
  );
}
