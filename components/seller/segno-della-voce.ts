import { ArrowRight, Check, CircleDashed, Minus, Ruler } from 'lucide-react';
import type { StatoVoce } from '@/lib/digitalizzazione/dodici-voci';

/** Icona, colore ed etichetta di ogni stato di una voce: gli stessi nel riquadro e nella pagina «Le 12 voci». */
export const SEGNO_DELLA_VOCE: Record<StatoVoce, { icona: typeof Check; colore: string; etichetta: string }> = {
  si: { icona: Check, colore: 'text-olive-700', etichetta: 'Ce l’hai' },
  con_abbonamento: { icona: ArrowRight, colore: 'text-primary-700', etichetta: 'Con un abbonamento' },
  a_meta: { icona: CircleDashed, colore: 'text-amber-700', etichetta: 'A metà' },
  non_ancora: { icona: Minus, colore: 'text-ink-600', etichetta: 'Non ancora su MyCity' },
  dipende_da_te: { icona: Ruler, colore: 'text-ink-600', etichetta: 'Dipende da te' },
};
