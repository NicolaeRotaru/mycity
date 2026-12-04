'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CHIAVE_VENDITE_AL_BANCO, leggiVenditeAlBanco, salvaVenditaAlBanco } from '@/components/seller/vendite-al-banco-client';
import { giornoDiPiacenza } from '@/lib/digitalizzazione/fondamenta';
import { PERCORSO_DODICI_VOCI } from '@/lib/digitalizzazione/dove-si-lavora';
import { centesimiDalCampo, euroDaCentesimi, giornoLeggibile, giornoScrivibile, scontriniDalCampo } from '@/lib/digitalizzazione/vendite-al-banco';

/**
 * LA PAGINA «VENDITE AL BANCO» — 4/12/2026, notte.
 *
 * Nicola: «crea anche tutte le pagine dentro la pagina del venditore». La voce europea del gestionale
 * vuole le vendite del negozio in un posto solo, banco e online insieme: questa pagina oggi mostra
 * solo il banco, e non promette altro (secondo collaudo, 4/12 notte). La tabella c'è dalla
 * migrazione 999zq; questa è la sua pagina. Oggi il negozio scrive a mano l'incasso del giorno, se
 * vuole: è facoltativo, e lo dice. La voce conta solo quando le vendite arrivano dalla cassa
 * telematica (origine «cassa», scritta dal server): scritte a mano non bastano, perché le scrive il
 * negozio da sé, e la pagina lo dice senza giri di parole.
 *
 * Non si cancella niente: un giorno sbagliato si riscrive, anche a zero.
 *
 * Armonia (skill `armonia`): spazi di Fibonacci (`py-f3`, `mt-f2`, `gap-f2`, `p-f2`). Niente trama dietro al testo.
 */
export default function PaginaVenditeAlBanco() {
  const qc = useQueryClient();
  const lettura = useQuery({ queryKey: CHIAVE_VENDITE_AL_BANCO, queryFn: leggiVenditeAlBanco, retry: false });
  const oggi = giornoDiPiacenza(0);
  const [giorno, setGiorno] = useState(oggi);
  const [incasso, setIncasso] = useState('');
  const [scontrini, setScontrini] = useState('');
  const [errori, setErrori] = useState<{ giorno?: string; incasso?: string; scontrini?: string }>({});
  // «Salvato.» vive in una zona sempre a pagina (un lettore di schermo la annuncia) e sparisce appena si
  // riscrive un campo: prima restava a video anche dopo (secondo collaudo, 4/12 notte).
  const [salvato, setSalvato] = useState(false);

  const salva = useMutation({
    mutationFn: async () => {
      const totaleCents = centesimiDalCampo(incasso);
      const quanti = scontriniDalCampo(scontrini);
      const nuovi: typeof errori = {};
      if (!giornoScrivibile(giorno, oggi)) nuovi.giorno = 'Scegli un giorno da oggi indietro.';
      if (totaleCents === null || totaleCents === undefined) nuovi.incasso = 'Scrivi quanto hai incassato, per esempio 450 oppure 450,50.';
      if (quanti === undefined) nuovi.scontrini = 'Scrivi un numero intero, oppure lascialo vuoto.';
      setErrori(nuovi);
      const primo = (['giorno', 'incasso', 'scontrini'] as const).find((k) => nuovi[k]);
      if (primo) {
        // Il cursore va sul primo campo sbagliato, dove c'è la frase che spiega.
        document.getElementById(`banco-${primo}`)?.focus();
        throw new Error('Controlla i campi segnati.');
      }
      await salvaVenditaAlBanco({ giorno, totaleCents: totaleCents as number, scontrini: quanti ?? null });
    },
    onMutate: () => setSalvato(false),
    onSuccess: () => {
      setSalvato(true);
      setIncasso('');
      setScontrini('');
      void qc.invalidateQueries({ queryKey: CHIAVE_VENDITE_AL_BANCO });
    },
  });

  const righe = lettura.data?.righe ?? [];
  const giaScritto = righe.some((r) => r.giorno === giorno && r.origine === 'a_mano');
  // Un giorno solo una volta: se c'è la riga della cassa vince lei, e quella scritta a mano non si somma
  // (secondo collaudo, 4/12 notte: 500 € a mano più gli stessi 500 € dalla cassa facevano 1.000 €).
  // Oggi più i 29 giorni prima: trenta giorni, non trentuno.
  const da30 = giornoDiPiacenza(29);
  const perGiorno = new Map<string, { cents: number; cassa: boolean }>();
  for (const r of righe) {
    if (r.giorno < da30) continue;
    const prima = perGiorno.get(r.giorno);
    if (!prima || (r.origine === 'cassa' && !prima.cassa)) perGiorno.set(r.giorno, { cents: r.totale_cents, cassa: r.origine === 'cassa' });
  }
  const ultimi30 = [...perGiorno.values()].reduce((t, g) => t + g.cents, 0);

  return (
    <div className="container mx-auto max-w-2xl px-4 py-f3">
      <h1 className="font-serif text-2xl font-bold text-ink-900">Vendite al banco</h1>
      <p className="mt-f1 text-sm text-ink-600">
        Se vuoi, scrivi qui quanto incassi al banco giorno per giorno, e qui sotto ritrovi il conto degli ultimi giorni. È facoltativo.
      </p>
      <p className="mt-f1 text-sm text-ink-600">
        Per la voce europea del gestionale (una delle{' '}
        <Link href={PERCORSO_DODICI_VOCI + '#gestionale'} className="font-semibold underline underline-offset-2">12 voci</Link>) contano solo le vendite che arrivano
        da sole dalla cassa telematica: quelle scritte a mano no, perché le scrivi tu. Il collegamento con la cassa arriverà più avanti.
      </p>

      {lettura.isLoading ? (
        <p className="mt-f3 text-sm text-ink-600" role="status">Leggo le tue vendite al banco…</p>
      ) : lettura.isError ? (
        <p className="mt-f3 text-sm text-red-700" role="alert">Non sono riuscito a leggere le tue vendite al banco. Riprova fra poco.</p>
      ) : lettura.data?.disponibili !== true ? (
        <p className="mt-f3 text-sm text-ink-600" data-testid="banco-non-attivo">Questa parte non è ancora attiva: la accendiamo noi, e qui comparirà il modulo.</p>
      ) : (
        <>
          <form
            data-testid="banco-modulo"
            aria-labelledby="banco-titolo-modulo"
            className="mt-f3 grid gap-f2 rounded-xl border border-secondary-200 bg-white p-f2"
            onSubmit={(e) => {
              e.preventDefault();
              salva.mutate();
            }}
          >
            <p id="banco-titolo-modulo" className="text-sm font-bold text-ink-900">Scrivi un giorno</p>
            <div>
              <label htmlFor="banco-giorno" className="block text-sm font-semibold text-ink-800">Il giorno</label>
              <input
                id="banco-giorno"
                type="date"
                min="2020-01-01"
                max={oggi}
                value={giorno}
                onChange={(e) => { setGiorno(e.target.value); setSalvato(false); }}
                aria-invalid={errori.giorno ? true : undefined}
                aria-describedby="banco-giorno-aiuto"
                className="mt-1 rounded-lg border border-cream-300 px-2 py-1 text-sm min-h-11 md:min-h-0"
              />
              <p id="banco-giorno-aiuto" className="text-xs text-ink-500">
                {errori.giorno ?? (giaScritto ? 'Questo giorno l’hai già scritto: salvando lo aggiorni.' : 'Da oggi indietro.')}
              </p>
            </div>
            <div>
              <label htmlFor="banco-incasso" className="block text-sm font-semibold text-ink-800">Quanto hai incassato al banco, in euro</label>
              <input
                id="banco-incasso"
                inputMode="decimal"
                autoComplete="off"
                value={incasso}
                onChange={(e) => { setIncasso(e.target.value); setSalvato(false); }}
                aria-invalid={errori.incasso ? true : undefined}
                aria-describedby="banco-incasso-aiuto"
                className="mt-1 w-full max-w-60 rounded-lg border border-cream-300 px-2 py-1 text-sm min-h-11 md:min-h-0"
              />
              <p id="banco-incasso-aiuto" className="text-xs text-ink-500">{errori.incasso ?? 'Il totale della giornata, come lo chiude la cassa.'}</p>
            </div>
            <div>
              <label htmlFor="banco-scontrini" className="block text-sm font-semibold text-ink-800">Quanti scontrini (facoltativo)</label>
              <input
                id="banco-scontrini"
                inputMode="numeric"
                autoComplete="off"
                value={scontrini}
                onChange={(e) => { setScontrini(e.target.value); setSalvato(false); }}
                aria-invalid={errori.scontrini ? true : undefined}
                aria-describedby="banco-scontrini-aiuto"
                className="mt-1 w-full max-w-40 rounded-lg border border-cream-300 px-2 py-1 text-sm min-h-11 md:min-h-0"
              />
              <p id="banco-scontrini-aiuto" className="text-xs text-ink-500">{errori.scontrini ?? 'Se non lo sai, lascialo vuoto.'}</p>
            </div>
            <div>
              <button type="submit" disabled={salva.isPending} className="rounded-lg bg-primary-700 px-4 py-1.5 text-sm font-bold text-white min-h-11 md:min-h-0 disabled:opacity-60">
                {salva.isPending ? 'Salvo…' : 'Salva il giorno'}
              </button>
              <span role="status" className="ml-f1 text-xs font-semibold text-olive-700">{salvato ? 'Salvato.' : ''}</span>
              {salva.isError && (
                <p role="alert" className="mt-f1 text-xs text-red-700">
                  {Object.keys(errori).length > 0 ? 'Controlla i campi segnati.' : 'Non sono riuscito a salvare. Riprova fra poco.'}
                </p>
              )}
            </div>
          </form>

          <h2 className="mt-f3 text-base font-bold text-ink-900">Gli ultimi 60 giorni</h2>
          {righe.length === 0 ? (
            <p className="mt-f1 text-sm text-ink-600" data-testid="banco-vuoto">Non hai ancora scritto nessun giorno.</p>
          ) : (
            <>
              <p className="mt-f1 text-sm text-ink-700">
                Negli ultimi 30 giorni: <strong>{euroDaCentesimi(ultimi30)}</strong> al banco.
              </p>
              <table className="mt-f2 w-full text-sm" data-testid="banco-elenco">
                <thead>
                  <tr className="border-b border-cream-300 text-left text-xs text-ink-500">
                    <th scope="col" className="py-1 font-semibold">Giorno</th>
                    <th scope="col" className="py-1 font-semibold">Incasso</th>
                    <th scope="col" className="py-1 font-semibold">Scontrini</th>
                    <th scope="col" className="py-1 font-semibold">Da dove</th>
                  </tr>
                </thead>
                <tbody>
                  {righe.map((r) => (
                    <tr key={`${r.giorno}-${r.origine}`} className="border-b border-cream-100">
                      <td className="py-1.5">{giornoLeggibile(r.giorno)}</td>
                      <td className="py-1.5 font-semibold">{euroDaCentesimi(r.totale_cents)}</td>
                      <td className="py-1.5">{r.scontrini ?? '—'}</td>
                      <td className="py-1.5 text-ink-600">{r.origine === 'cassa' ? 'Dalla cassa' : 'Scritto da te'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
    </div>
  );
}
