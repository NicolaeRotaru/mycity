'use client';

import { useState } from 'react';
import { creaGettoneInArrivo, type GettoneInArrivo } from '@/lib/auth/gettone-in-arrivo';

/**
 * 2/12/2026 — L'attesa del gettone anti-robot per una pagina (lib/auth/gettone-in-arrivo.ts): una sola per
 * tutta la vita della pagina. Si passa al riquadro con `inArrivo`, che la tiene aggiornata da solo.
 * Sta in un file suo, e non in components/Turnstile.tsx, perché le prove che fingono il riquadro
 * sostituiscono quel file intero: l'attesa deve restare vera anche con il riquadro finto.
 */
export function useGettoneInArrivo(): GettoneInArrivo {
  const [inArrivo] = useState(creaGettoneInArrivo);
  return inArrivo;
}
