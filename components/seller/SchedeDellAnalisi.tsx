'use client';

import Link from 'next/link';
import { BarChart3, TrendingUp, type LucideIcon } from 'lucide-react';
import { useMenuDelGuscio } from '@/components/seller/guscio-del-pannello';
import { PERCORSO_ANALISI_DI_MERCATO, PERCORSO_ANDAMENTO } from '@/components/seller/servizi-nel-menu';

/**
 * 5/12/2026 — LE DUE ANALISI, UNA VOCE SOLA.
 *
 * Nicola, dal telefono col menu aperto: «le due voci analisi fossero una sola voce». Nel menu c'erano
 * «Analisi di mercato» (il servizio di SDG, nel gruppo Servizi) e «Analisi» (l'andamento delle vendite,
 * nel gruppo Crescita). Adesso nel menu c'è «Analisi», e in cima alle due pagine queste due schede:
 *  · «Le tue vendite» — /seller/analytics, gratis, si riempie col primo ordine;
 *  · «Analisi di mercato» — /seller/servizi/analisi, il servizio compreso negli abbonamenti.
 *
 * Solo per il negozio approvato: chi è in verifica non può aprire l'andamento (il portiere lo rimanda
 * indietro, `percorsoInRevisione`), e nel suo menu resta la voce «Analisi di mercato» di sempre.
 *
 * Armonia (skill `armonia`): spazi della scala di Fibonacci (f1 = 8 px, f2 = 13 px, f4 = 34 px).
 */
type Scheda = 'vendite' | 'mercato';

const SCHEDE: Array<{ id: Scheda; href: string; label: string; icon: LucideIcon }> = [
  { id: 'vendite', href: PERCORSO_ANDAMENTO, label: 'Le tue vendite', icon: BarChart3 },
  { id: 'mercato', href: PERCORSO_ANALISI_DI_MERCATO, label: 'Analisi di mercato', icon: TrendingUp },
];

export default function SchedeDellAnalisi({ attiva }: { attiva: Scheda }) {
  const menu = useMenuDelGuscio();
  if (menu !== 'completo') return null;
  return (
    <nav aria-label="Analisi" className="mb-f4">
      <ul className="inline-flex flex-wrap gap-f1 rounded-2xl border border-cream-300 bg-cream-50 p-f1">
        {SCHEDE.map(({ id, href, label, icon: Icona }) => {
          const qui = id === attiva;
          return (
            <li key={id}>
              <Link
                href={href}
                aria-current={qui ? 'page' : undefined}
                className={`inline-flex min-h-[44px] items-center gap-f1 rounded-xl px-f2 text-sm font-semibold transition-colors ${
                  qui ? 'bg-white text-ink-900 shadow-warm' : 'text-ink-600 hover:text-ink-900'
                }`}
              >
                <Icona size={16} aria-hidden />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
