'use client';

import { useState } from 'react';
import Link from 'next/link';
import PartitaIvaDelNegozio from '@/components/seller/PartitaIvaDelNegozio';

/**
 * 12/11/2026 (R08-002) — Dove un negozio già approvato inserisce la partita IVA.
 *
 * I negozi approvati prima del 1/11 potevano non averla, e non c'era nessuna
 * pagina per metterla: /sell risponde «sei già approvato». Il cliente la legge
 * nel riquadro «Venduto da» del prodotto. Si inserisce una volta; per cambiarla
 * si scrive all'assistenza (lo dice la rotta, app/api/seller/partita-iva).
 */
export default function PartitaIvaPage() {
  const [salvata, setSalvata] = useState<string | null>(null);

  return (
    <div className="container mx-auto max-w-xl px-4 py-10">
      <h1 className="font-serif text-2xl font-bold text-ink-900">Partita IVA del negozio</h1>
      <p className="mt-2 text-sm text-ink-600">
        I clienti la leggono nel riquadro «Venduto da» di ogni prodotto, insieme al nome e alla sede del negozio.
        Si inserisce una volta: per cambiarla dopo, scrivi all&apos;assistenza.
      </p>

      <div className="mt-f3">
        <PartitaIvaDelNegozio quandoSalvata={setSalvata} />
      </div>
      {salvata && (
        <p className="mt-f2 text-sm">
          <Link href="/seller/dashboard" className="underline">Torna al pannello</Link>
        </p>
      )}
    </div>
  );
}
