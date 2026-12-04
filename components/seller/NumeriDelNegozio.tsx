'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { NumeriDichiarati } from '@/lib/digitalizzazione/fondamenta';
import { CHIAVE_DODICI_VOCI, ErroreNumeri, salvaNumeriDichiarati } from '@/components/seller/dodici-voci-client';

/**
 * I TRE NUMERI CHE IL NEGOZIO PUÒ SCRIVERE — 4/12/2026 (le fondamenta delle dodici voci).
 *
 * Incasso dell'anno, velocità della linea, persone che lavorano: servono a tre voci (vendite online
 * sopra l'1%, linea da 30 megabit, più di metà di chi lavora su internet). Sono facoltativi: un campo
 * vuoto vuol dire «non lo dico», e la voce resta «dipende da te». Li legge solo il negozio.
 *
 * Armonia (skill `armonia`): spazi di Fibonacci (`mt-f2`, `gap-f2`, `p-f2`). Niente trama dietro al testo.
 */

const CAMPI: Array<{ chiave: keyof NumeriDichiarati; etichetta: string; aiuto: string }> = [
  { chiave: 'incassoAnnuoEuro', etichetta: 'Quanto incassi in un anno, in euro', aiuto: 'Anche a occhio: serve solo per il conto dell’1%.' },
  { chiave: 'lineaMbps', etichetta: 'Quanto va la tua linea, in megabit al secondo', aiuto: 'La misuri gratis su misurainternet.it.' },
  { chiave: 'personeCheLavorano', etichetta: 'Quante persone lavorano nella tua attività, tu compreso', aiuto: 'Se sei solo tu, scrivi 1.' },
];

const comeTesto = (v: number | null) => (v === null ? '' : String(v));

/**
 * «150.000» o «150000» → 150000; vuoto → null; qualunque altra cosa → `undefined`, che il modulo ferma
 * prima di spedire (NaN in JSON diventerebbe null, e cancellerebbe il numero di prima in silenzio).
 */
export function numeroDalCampo(testo: string): number | null | undefined {
  const pulito = testo.replace(/[.\s]/g, '').trim();
  if (pulito === '') return null;
  return /^\d+$/.test(pulito) ? Number(pulito) : undefined;
}

export default function NumeriDelNegozio({ dichiarati }: { dichiarati: NumeriDichiarati | null }) {
  const qc = useQueryClient();
  const [valori, setValori] = useState<Record<keyof NumeriDichiarati, string>>({
    incassoAnnuoEuro: comeTesto(dichiarati?.incassoAnnuoEuro ?? null),
    lineaMbps: comeTesto(dichiarati?.lineaMbps ?? null),
    personeCheLavorano: comeTesto(dichiarati?.personeCheLavorano ?? null),
  });
  const salva = useMutation({
    mutationFn: async () => {
      const numeri = {} as NumeriDichiarati;
      const errati: Partial<Record<keyof NumeriDichiarati, string>> = {};
      for (const { chiave } of CAMPI) {
        const n = numeroDalCampo(valori[chiave]);
        if (n === undefined) errati[chiave] = 'Scrivi solo cifre, senza virgole né lettere.';
        else numeri[chiave] = n;
      }
      if (Object.keys(errati).length > 0) throw new ErroreNumeri('Controlla i numeri segnati.', errati);
      await salvaNumeriDichiarati(numeri);
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: CHIAVE_DODICI_VOCI }),
  });
  const errori = salva.error instanceof ErroreNumeri ? salva.error.errori : {};

  return (
    <form
      data-testid="numeri-del-negozio"
      className="mt-f2 grid gap-f2 rounded-xl border border-secondary-200 bg-white p-f2"
      onSubmit={(e) => {
        e.preventDefault();
        salva.mutate();
      }}
    >
      <p className="text-sm font-bold text-ink-900">I tuoi numeri</p>
      <p className="text-xs text-ink-600">Facoltativi. Li vedi solo tu, e servono a contare tre voci.</p>
      {CAMPI.map(({ chiave, etichetta, aiuto }) => (
        <div key={chiave}>
          <label htmlFor={`numeri-${chiave}`} className="block text-sm font-semibold text-ink-800">{etichetta}</label>
          <input
            id={`numeri-${chiave}`}
            inputMode="numeric"
            autoComplete="off"
            value={valori[chiave]}
            onChange={(e) => setValori((v) => ({ ...v, [chiave]: e.target.value }))}
            aria-invalid={errori[chiave] ? true : undefined}
            aria-describedby={`numeri-${chiave}-aiuto`}
            className="mt-1 w-full max-w-60 rounded-lg border border-cream-300 px-2 py-1 text-sm min-h-11 md:min-h-0"
          />
          <p id={`numeri-${chiave}-aiuto`} className="text-xs text-ink-500">{errori[chiave] ?? aiuto}</p>
        </div>
      ))}
      <div>
        <button type="submit" disabled={salva.isPending} className="rounded-lg bg-primary-700 px-4 py-1.5 text-sm font-bold text-white min-h-11 md:min-h-0 disabled:opacity-60">
          {salva.isPending ? 'Salvo…' : 'Salva i numeri'}
        </button>
        {salva.isSuccess && <span role="status" className="ml-f1 text-xs font-semibold text-olive-700">Salvati: il conto qui sopra è aggiornato.</span>}
        {salva.isError && <p role="alert" className="mt-f1 text-xs text-red-700">{salva.error instanceof Error ? salva.error.message : 'Non sono riuscito a salvare.'}</p>}
      </div>
    </form>
  );
}
