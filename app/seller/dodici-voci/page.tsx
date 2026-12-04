'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { SEGNO_DELLA_VOCE } from '@/components/seller/segno-della-voce';
import { useDodiciVoci } from '@/components/seller/usa-dodici-voci';
import { PERCORSO_ABBONAMENTO } from '@/lib/agenzia/indirizzi-servizi';
import { SOGLIA_LIVELLO_BASE } from '@/lib/digitalizzazione/dodici-voci';
import { doveSiLavora } from '@/lib/digitalizzazione/dove-si-lavora';

/**
 * LA PAGINA «LE 12 VOCI» — 4/12/2026, notte.
 *
 * Nicola: «crea anche tutte le pagine dentro la pagina del venditore». Il riquadro in dashboard dice
 * il numero; questa pagina dice, voce per voce, a che punto è il negozio e dove si lavora nel
 * pannello (lib/digitalizzazione/dove-si-lavora.ts). Il conto è lo stesso del riquadro, con le
 * stesse letture (components/seller/usa-dodici-voci.ts): l'unica differenza è che qui «ha già
 * venduto» lo dice la lettura delle fondamenta, perché la dashboard non c'è.
 *
 * Ogni voce ha il suo ancoraggio (`#linea`, `#clienti`…): il riquadro e le altre pagine possono
 * mandare dritti alla voce.
 *
 * Armonia (skill `armonia`): spazi di Fibonacci (`gap-f2`, `p-f3`, `mt-f2`), il numero sulla scala
 * aurea (`text-aurea-2`). Niente trama dietro al testo.
 */
export default function PaginaDodiciVoci() {
  const stato = useDodiciVoci({ moduloSotto: false });

  return (
    <div className="container mx-auto max-w-3xl px-4 py-f3">
      <h1 className="font-serif text-2xl font-bold text-ink-900">La tua attività su 12 voci</h1>
      <p className="mt-f1 text-sm text-ink-600">
        È la misura dell’Unione europea per dire quanto è digitale un’attività: ogni voce vale un punto, e da {SOGLIA_LIVELLO_BASE} punti si è al livello base.
        Qui sotto, per ogni voce, trovi a che punto sei e dove si lavora nel tuo pannello.
      </p>

      {!stato.pronto ? (
        <p className="mt-f3 text-sm text-ink-600" role="status">
          {stato.abbonamentoNonLetto
            ? 'Non sono riuscito a leggere il tuo abbonamento, e senza non faccio il conto: un punto sbagliato ti direbbe di pagare un servizio che magari hai già. Riprova fra poco.'
            : 'Sto contando le tue voci…'}
        </p>
      ) : (
        <>
          <p className="mt-f3 flex flex-wrap items-baseline gap-f1">
            <span className="font-serif text-aurea-2 font-bold leading-none text-ink-900" data-testid="dodici-voci-punti">{stato.voci.punti}</span>
            <span className="text-base font-semibold text-ink-700">su 12</span>
            <span className={`ml-f1 rounded-full px-2 py-0.5 text-xs font-bold ${stato.voci.livelloBase ? 'bg-olive-700 text-white' : 'bg-secondary-100 text-ink-700'}`}>
              {stato.voci.livelloBase ? 'Livello base raggiunto' : `Il livello base è a ${SOGLIA_LIVELLO_BASE}`}
            </span>
          </p>
          {stato.voci.puntiConAbbonamento > 0 && (
            <p className="mt-f2 text-sm text-ink-700">
              Con un abbonamento puoi guadagnarne {stato.voci.puntiConAbbonamento} e arrivare a {stato.voci.punti + stato.voci.puntiConAbbonamento} su 12.{' '}
              <Link href={PERCORSO_ABBONAMENTO} className="font-bold text-primary-700 underline underline-offset-2 hover:text-primary-800">Guarda gli abbonamenti</Link>
            </p>
          )}

          <ol className="mt-f3 grid gap-f2" data-testid="dodici-voci-elenco">
            {stato.voci.righe.map((r, i) => {
              const { icona: Icona, colore, etichetta } = SEGNO_DELLA_VOCE[r.stato];
              const dove = doveSiLavora(r.voce, r.stato);
              return (
                <li key={r.voce} id={r.voce} data-stato={r.stato} className="scroll-mt-24 rounded-xl border border-secondary-200 bg-white p-f2">
                  <p className="flex items-start gap-f1 text-sm font-semibold text-ink-900">
                    <Icona aria-hidden className={`mt-0.5 h-4 w-4 shrink-0 ${colore}`} />
                    <span>
                      <span className="text-ink-500">{i + 1}.</span> {r.titolo} <span className={`text-xs font-bold ${colore}`}>· {etichetta}</span>
                    </span>
                  </p>
                  <p className="mt-f1 text-sm text-ink-600">{r.spiegazione}</p>
                  {dove && r.stato !== 'si' && (
                    <p className="mt-f1">
                      <Link href={dove.href} className="inline-flex min-h-11 items-center gap-1 text-sm font-bold text-primary-700 underline underline-offset-2 hover:text-primary-800 md:min-h-0">
                        {dove.testo} <ArrowRight aria-hidden className="h-4 w-4" />
                      </Link>
                    </p>
                  )}
                </li>
              );
            })}
          </ol>

          <p className="mt-f3 text-xs text-ink-500">
            È una stima fatta coi dati che hai su MyCity, non un certificato. Per allegarla a una domanda di contributo, chiedi prima a chi la riceve come la vuole.
            {stato.canaliNonLetti && ' Non sono riuscito a leggere i tuoi canali: sito e social potrebbero mancare per questo.'}
            {stato.datiNonLetti && ' Non sono riuscito a leggere tutti i tuoi dati: il conto può essere più basso del vero, riprova più tardi.'}
          </p>
        </>
      )}
    </div>
  );
}
