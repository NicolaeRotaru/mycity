'use client';

import { createContext, useContext } from 'react';

/**
 * 5/12/2026 — QUALE MENU HA IL NEGOZIO, DETTO ALLE PAGINE.
 *
 * Il guscio del pannello (components/seller/SellerShell.tsx) sa se il negozio è approvato (`completo`),
 * in verifica (`in_verifica`) o senza richiesta (`solo_account`). Una pagina che vuole mostrare un link
 * a un'altra pagina del pannello lo chiede qui: chi è in verifica non può aprire tutto
 * (`percorsoInRevisione`, lib/auth/decisione-portiere.ts), e un link che porta a una pagina chiusa
 * lo rimanda indietro senza dirgli perché.
 *
 * `null` vuol dire «fuori dal guscio»: la pagina non sa che menu c'è, e i link a pagine che il
 * negozio forse non può aprire non si mostrano.
 */
export type MenuDelGuscio = 'completo' | 'in_verifica' | 'solo_account';

export const GuscioDelPannello = createContext<MenuDelGuscio | null>(null);

export function useMenuDelGuscio(): MenuDelGuscio | null {
  return useContext(GuscioDelPannello);
}
