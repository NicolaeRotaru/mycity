'use client';

// LE DUE VOCI IN ALTO DELLE PAGINE DELL'AGENTE — 29/11/2026.
// Nicola: «le due pagine mettile in 2 voci in alto come le voci che appaiono all'esito dell'analisi del cliente,
// così è più comodo passare da una all'altra». Stesso disegno delle voci della scheda (scheda.module.css,
// .menuPagine e .voceMenu), scritto con le classi del sito perché /agente/clienti non sta dentro .radice.
// Armonia, un passo: spazi di Fibonacci (8 e 13 px: p-f1, gap-f1, px-f2) e la curva ease-armonia sul colore.
// I colori hanno il «!» perché dentro .radice la regola «.radice a» darebbe a tutte e due il rosso dei link.

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export const VOCI_AGENTE = [
  { href: '/agente', corto: 'Scheda del cliente', titolo: 'Analizza un’attività e leggi la sua scheda' },
  { href: '/agente/clienti', corto: 'Clienti da visitare', titolo: 'Le attività da visitare, sulla mappa e in lista' },
] as const;

export default function VociAgente() {
  const qui = (usePathname() ?? '').replace(/\/+$/, '') || '/';
  return (
    <nav aria-label="Pagine dell’agente" className="grid grid-cols-2 gap-f1 rounded-[13px] border border-[#E7DED2] bg-white p-f1">
      {VOCI_AGENTE.map((v) => {
        const aperta = qui === v.href;
        return (
          <Link key={v.href} href={v.href} title={v.titolo} aria-current={aperta ? 'page' : undefined}
            className={`flex min-h-[2.9rem] items-center justify-center rounded-[8px] border-[1.5px] px-f2 py-f1 text-center text-[0.95rem] font-semibold leading-tight no-underline transition-colors duration-[233ms] ease-armonia ${
              aperta ? 'border-[#C0492C] bg-[#C0492C] !text-white' : 'border-[#E7DED2] bg-[#FBF7F0] !text-[#2C2A28] hover:border-[#C0492C]'}`}>
            {v.corto}
          </Link>
        );
      })}
    </nav>
  );
}
