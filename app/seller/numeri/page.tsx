'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import NumeriDelNegozio from '@/components/seller/NumeriDelNegozio';
import { CHIAVE_DODICI_VOCI, leggiFondamentaDelNegozio } from '@/components/seller/dodici-voci-client';
import { PERCORSO_DODICI_VOCI } from '@/lib/digitalizzazione/dove-si-lavora';

/**
 * LA PAGINA «I TUOI NUMERI» — 4/12/2026, notte.
 *
 * Nicola: «crea anche tutte le pagine dentro la pagina del venditore». I tre numeri che il negozio
 * può scrivere (incasso dell'anno, velocità della linea, persone che lavorano) stavano solo dentro il
 * riquadro in dashboard, chiusi in «Vedi le 12 voci». Qui hanno una pagina, con lo stesso modulo
 * (components/seller/NumeriDelNegozio.tsx) e la stessa rotta (/api/seller/dodici-voci).
 *
 * Prima della migrazione 999zq la tabella non c'è: la pagina lo dice, invece di mostrare un modulo
 * che non salverebbe.
 *
 * Armonia (skill `armonia`): spazi di Fibonacci (`py-f3`, `mt-f2`, `gap-f1`). Niente trama dietro al testo.
 */
export default function PaginaNumeri() {
  const lettura = useQuery({ queryKey: CHIAVE_DODICI_VOCI, queryFn: leggiFondamentaDelNegozio, retry: false });

  return (
    <div className="container mx-auto max-w-xl px-4 py-f3">
      <h1 className="font-serif text-2xl font-bold text-ink-900">I tuoi numeri</h1>
      <p className="mt-f1 text-sm text-ink-600">
        Tre numeri che solo tu conosci, e che solo tu vedi. Sono facoltativi: servono a contare tre delle{' '}
        <Link href={PERCORSO_DODICI_VOCI} className="font-semibold underline underline-offset-2">12 voci</Link>.
      </p>
      <ul className="mt-f2 grid gap-f1 text-sm text-ink-700">
        <li><strong>L’incasso dell’anno</strong>: le vendite online contano quando superano l’1% di quello che incassi.</li>
        <li><strong>La velocità della linea</strong>: conta da 30 megabit al secondo.</li>
        <li><strong>Le persone che lavorano</strong>: conta quando più di metà usa internet per il lavoro.</li>
      </ul>

      {lettura.isLoading ? (
        <p className="mt-f3 text-sm text-ink-600" role="status">Leggo i tuoi numeri…</p>
      ) : lettura.isError || lettura.data?.numeriNonLetti === true ? (
        // Una lettura caduta non è «non ancora attiva» (secondo collaudo, 4/12 notte).
        <p className="mt-f3 text-sm text-red-700" role="alert" data-testid="numeri-non-letti">Non sono riuscito a leggere i tuoi numeri. Riprova fra poco.</p>
      ) : lettura.data?.numeriDisponibili !== true ? (
        <p className="mt-f3 text-sm text-ink-600" data-testid="numeri-non-attivi">Questa parte non è ancora attiva: la accendiamo noi, e qui comparirà il modulo.</p>
      ) : (
        <NumeriDelNegozio dichiarati={lettura.data.dichiarati} />
      )}
    </div>
  );
}
