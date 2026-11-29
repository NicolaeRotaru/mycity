'use client';

import { useCallback, useSyncExternalStore } from 'react';
import {
  ATTRIBUTO_TEMA,
  COOKIE_TEMA,
  DURATA_COOKIE_TEMA_SECONDI,
  TEMA_SCURO,
} from '@/lib/design/tema-notturno';

/**
 * LA MODALITÀ NOTTURNA, DAL LATO DEL BROWSER — 29/11/2026 (lib/design/tema-notturno.ts).
 *
 * La verità è l'attributo `data-tema` su <html>: lo scrive il server dal cookie (la pagina arriva già
 * scura), e qui lo si cambia al volo. Il cookie ricorda la scelta per la prossima pagina e il prossimo
 * giorno. Tutti gli interruttori aperti (il menu, il piè di pagina) si aggiornano insieme: ascoltano lo
 * stesso evento.
 */

const EVENTO = 'mc:tema';

function eScuro(): boolean {
  return document.documentElement.getAttribute(ATTRIBUTO_TEMA) === TEMA_SCURO;
}

function ascolta(avvisa: () => void): () => void {
  window.addEventListener(EVENTO, avvisa);
  return () => window.removeEventListener(EVENTO, avvisa);
}

/** Accende o spegne la notte e la ricorda per un anno (cookie tecnico di prima parte, come la lingua). */
export function scegliTema(scuro: boolean): void {
  const html = document.documentElement;
  if (scuro) html.setAttribute(ATTRIBUTO_TEMA, TEMA_SCURO);
  else html.removeAttribute(ATTRIBUTO_TEMA);
  const sicuro = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${COOKIE_TEMA}=${scuro ? TEMA_SCURO : 'chiaro'}; Path=/; Max-Age=${DURATA_COOKIE_TEMA_SECONDI}; SameSite=Lax${sicuro}`;
  window.dispatchEvent(new Event(EVENTO));
}

export function useTemaNotturno(): { scuro: boolean; cambia: () => void } {
  // Sul server non c'è <html> da leggere: l'interruttore nasce spento e si allinea appena idratato.
  const scuro = useSyncExternalStore(ascolta, eScuro, () => false);
  const cambia = useCallback(() => scegliTema(!eScuro()), []);
  return { scuro, cambia };
}
