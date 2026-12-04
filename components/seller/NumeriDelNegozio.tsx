'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LIMITI_NUMERI, type NumeriDichiarati } from '@/lib/digitalizzazione/fondamenta';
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

export type TipoCampo = 'euro' | 'velocita' | 'persone';

const CAMPI: Array<{ chiave: keyof NumeriDichiarati; tipo: TipoCampo; etichetta: string; aiuto: string; sbagliato: string }> = [
  {
    chiave: 'incassoAnnuoEuro', tipo: 'euro',
    etichetta: 'Quanto incassi in un anno, in euro, IVA compresa',
    aiuto: 'Anche a occhio, come il totale degli scontrini: serve solo per il conto dell’1%.',
    sbagliato: 'Scrivi un numero in euro, con il punto per le migliaia: per esempio 150.000.',
  },
  {
    chiave: 'lineaMbps', tipo: 'velocita',
    etichetta: 'Quanto va la tua linea, in megabit al secondo',
    aiuto: 'La misuri gratis su misurainternet.it. Con la virgola va bene: 7,5 conta come 7.',
    sbagliato: 'Scrivi un numero senza punti delle migliaia, per esempio 30, 7,5 oppure 1000.',
  },
  {
    chiave: 'personeCheLavorano', tipo: 'persone',
    etichetta: 'Quante persone lavorano nella tua attività, tu compreso',
    aiuto: 'Se sei solo tu, scrivi 1.',
    sbagliato: 'Scrivi un numero intero, per esempio 3.',
  },
];

const comeTesto = (v: number | null) => (v === null ? '' : String(v));

/**
 * Il numero scritto nel campo. Vuoto → null («non lo dico»); qualunque cosa illeggibile o ambigua →
 * `undefined`, che il modulo ferma prima di spedire (NaN in JSON diventerebbe null, e cancellerebbe il
 * numero di prima in silenzio).
 *
 * Gli euro: il punto seguito da tre cifre separa le migliaia («150.000» è 150000); dopo la virgola, o
 * dopo un punto con una o due cifre, ci sono i centesimi, che si tolgono (il conto va per difetto).
 * Le persone: come gli euro, ma intere. La linea: niente migliaia, e i decimali si tolgono.
 *
 * 4/12/2026, notte (secondo collaudo) — Tre cifre dopo la virgola non sono centesimi: «150,000» è la
 * virgola delle migliaia all'inglese, o quella della tastiera del telefono, e voleva dire 150.000.
 * Prima si leggeva 150 euro, e un incasso più basso del vero regalava due punti (le vendite online
 * superavano l'1%). E sulla linea un punto con tre cifre è ambiguo: «7.523» può essere 7,5 o 7523, e
 * «2.500» un'offerta da 2,5 giga. Non si indovina: si chiede di scriverlo senza ambiguità.
 */
export function numeroDalCampo(testo: string, tipo: TipoCampo = 'euro'): number | null | undefined {
  const t = testo.replace(/[\s\u00a0']/g, '');
  if (t === '') return null;
  if (tipo === 'velocita') {
    const v = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(t);
    return v ? Number(v[1]) : undefined;
  }
  const m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:[.,](\d+))?$/.exec(t);
  if (!m) return undefined;
  if (m[2] !== undefined && (tipo === 'persone' || m[2].length > 2)) return undefined;
  return Number(m[1].replace(/\./g, ''));
}

/** Come la pagina ha capito il numero: si legge sotto il campo mentre si scrive. */
export function numeroCapito(n: number, tipo: TipoCampo, limiti?: { min: number; max: number }): string {
  const cifra = n.toLocaleString('it-IT');
  // Fuori dai limiti lo si dice subito, non solo al salvataggio (terzo collaudo, 4/12 notte).
  if (limiti && (n < limiti.min || n > limiti.max)) return `Leggo: ${cifra}. Va da ${limiti.min.toLocaleString('it-IT')} a ${limiti.max.toLocaleString('it-IT')}.`;
  if (tipo === 'euro') return `Leggo: ${cifra} euro in un anno.${n < 1000 ? ' È giusto? Le migliaia si scrivono col punto: 150.000.' : ''}`;
  if (tipo === 'velocita') return `Leggo: ${cifra} megabit al secondo.`;
  return `Leggo: ${cifra} ${n === 1 ? 'persona' : 'persone'}.`;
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
      for (const { chiave, tipo, sbagliato } of CAMPI) {
        const n = numeroDalCampo(valori[chiave], tipo);
        const { min, max, nome } = LIMITI_NUMERI[chiave];
        if (n === undefined) errati[chiave] = sbagliato;
        else if (n !== null && (n < min || n > max)) errati[chiave] = `${nome} va da ${min} a ${max.toLocaleString('it-IT')}.`;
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
      aria-labelledby="numeri-del-negozio-titolo"
      className="mt-f2 grid gap-f2 rounded-xl border border-secondary-200 bg-white p-f2"
      onSubmit={(e) => {
        e.preventDefault();
        salva.mutate();
      }}
    >
      <p id="numeri-del-negozio-titolo" className="text-sm font-bold text-ink-900">I tuoi numeri</p>
      <p className="text-xs text-ink-600">Facoltativi. Li vedi solo tu, e servono a contare tre voci.</p>
      {CAMPI.map(({ chiave, tipo, etichetta, aiuto }) => (
        <div key={chiave}>
          <label htmlFor={`numeri-${chiave}`} className="block text-sm font-semibold text-ink-800">{etichetta}</label>
          <input
            id={`numeri-${chiave}`}
            inputMode={tipo === 'velocita' ? 'decimal' : 'numeric'}
            autoComplete="off"
            value={valori[chiave]}
            onChange={(e) => setValori((v) => ({ ...v, [chiave]: e.target.value }))}
            aria-invalid={errori[chiave] ? true : undefined}
            aria-describedby={`numeri-${chiave}-aiuto numeri-${chiave}-capito`}
            className="mt-1 w-full max-w-60 rounded-lg border border-cream-300 px-2 py-1 text-sm min-h-11 md:min-h-0"
          />
          <p id={`numeri-${chiave}-aiuto`} className="text-xs text-ink-500">{errori[chiave] ?? aiuto}</p>
          {(() => {
            const capito = numeroDalCampo(valori[chiave], tipo);
            return typeof capito === 'number' && !errori[chiave] ? (
              <p id={`numeri-${chiave}-capito`} data-testid={`numeri-${chiave}-capito`} className="text-xs font-semibold text-ink-700">{numeroCapito(capito, tipo, LIMITI_NUMERI[chiave])}</p>
            ) : null;
          })()}
        </div>
      ))}
      <div>
        <button type="submit" disabled={salva.isPending} className="rounded-lg bg-primary-700 px-4 py-1.5 text-sm font-bold text-white min-h-11 md:min-h-0 disabled:opacity-60">
          {salva.isPending ? 'Salvo…' : 'Salva i numeri'}
        </button>
        {/* Solo «Salvati»: il conto qui sopra si rilegge da solo, e se la rilettura non riesce lo dice il riquadro. */}
        {salva.isSuccess && <span role="status" className="ml-f1 text-xs font-semibold text-olive-700">Salvati.</span>}
        {salva.isError && <p role="alert" className="mt-f1 text-xs text-red-700">{salva.error instanceof Error ? salva.error.message : 'Non sono riuscito a salvare.'}</p>}
      </div>
    </form>
  );
}
