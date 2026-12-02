'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { sbloccaGliAvanzi } from '@/lib/blocca-scorrimento';

/**
 * 2/12/2026 — LA RETE DI SICUREZZA DELLO SCORRIMENTO.
 *
 * Cambiando pagina il corpo della pagina resta lo stesso: un blocco dello scorrimento rimasto lì
 * (lib/blocca-scorrimento.ts spiega come succedeva) si portava dietro su tutte le pagine, finché non
 * si ricaricava. A ogni cambio di pagina, se nessun pannello aperto tiene il blocco, si toglie.
 * Non disegna niente.
 */
export default function SbloccaScorrimentoAlCambioPagina() {
  const percorso = usePathname();
  useEffect(() => {
    sbloccaGliAvanzi();
  }, [percorso]);
  return null;
}
