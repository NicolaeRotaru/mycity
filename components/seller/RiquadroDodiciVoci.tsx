'use client';

import Link from 'next/link';
import NumeriDelNegozio from '@/components/seller/NumeriDelNegozio';
import { SEGNO_DELLA_VOCE } from '@/components/seller/segno-della-voce';
import { useDodiciVoci } from '@/components/seller/usa-dodici-voci';
import { PERCORSO_ABBONAMENTO } from '@/lib/agenzia/indirizzi-servizi';
import { SOGLIA_LIVELLO_BASE } from '@/lib/digitalizzazione/dodici-voci';
import { PERCORSO_DODICI_VOCI } from '@/lib/digitalizzazione/dove-si-lavora';

/**
 * IL RIQUADRO «LA TUA ATTIVITÀ SU 12 VOCI» IN DASHBOARD — 4/12/2026.
 *
 * Nicola: «Noi possiamo inserire dentro mycity tutte e 12». Il riquadro mostra al negoziante quante
 * delle dodici voci europee ha già, quali gli porta un abbonamento e quali dipendono da lui. Il conto
 * lo fa lib/digitalizzazione/dodici-voci.ts; qui si legge e si disegna.
 *
 * Le letture sono quelle che il pannello fa già, con le stesse chiavi: React Query le fa una volta
 * sola. Se il negozio ha già venduto lo dice la dashboard (`haVenduto`), che ha appena contato gli
 * ordini con la definizione unica del fatturato.
 *
 * Se una lettura non riesce, il riquadro non inventa: se la lettura dell'abbonamento fallisce non
 * disegna niente (un punto in meno detto per sbaglio è un invito a pagare un servizio che il negozio
 * ha già); senza i canali conta come se non li avesse scritti, e lo dice in fondo. Limite noto: se è
 * il server a non riuscire a leggere la tabella degli abbonamenti, risponde «nessun abbonamento»
 * senza errore (lib/agenzia/leggi-preventivo.ts), e qui non si può distinguere.
 *
 * 4/12/2026, sera — LE FONDAMENTA. Due letture in più: /api/seller/dodici-voci (i numeri che il negozio
 * scrive e quello che fa su MyCity: vendite dell'anno, scheda dalla foto usata, collaboratori, cassa) e
 * il lavoro consegnato (il sito fatto da noi, già online, vale come sito). Se una delle due non riesce,
 * le voci restano come senza: nessun punto in più per un dato che non c'è. Il modulo dei tre numeri
 * compare dentro «Vedi le 12 voci» solo quando la sua tabella c'è (migrations/999zq).
 *
 * 4/12/2026, notte — Nicola: «crea anche tutte le pagine dentro la pagina del venditore». Le letture
 * sono passate in components/seller/usa-dodici-voci.ts, condivise con la pagina «Le 12 voci»
 * (app/seller/dodici-voci), e il riquadro porta lì con un link.
 *
 * Armonia (skill `armonia`, il passo in avanti): spazi di Fibonacci (`p-f3`, `gap-f2`, `mt-f2`) e il
 * numero sulla scala aurea (`text-aurea-2`). Niente trama: è un riquadro di testo, e la trama non va
 * mai dietro al testo.
 */

export default function RiquadroDodiciVoci({ haVenduto }: { haVenduto: boolean | null }) {
  const stato = useDodiciVoci({ haVenduto, moduloSotto: true });
  if (!stato.pronto) return null;
  const { voci, lettura } = stato;

  return (
    <section aria-labelledby="dodici-voci-titolo" data-testid="riquadro-dodici-voci" className="rounded-2xl border-2 border-secondary-200 bg-cream-50 p-f3">
      <h2 id="dodici-voci-titolo" className="font-serif text-lg font-bold text-ink-900">La tua attività su 12 voci</h2>
      <p className="mt-f1 text-sm text-ink-600">
        È la misura dell’Unione europea per dire quanto è digitale un’attività: ogni voce vale un punto, e da {SOGLIA_LIVELLO_BASE} punti si è al livello base.
      </p>

      <p className="mt-f2 flex flex-wrap items-baseline gap-f1">
        <span className="font-serif text-aurea-2 font-bold leading-none text-ink-900" data-testid="dodici-voci-punti">{voci.punti}</span>
        <span className="text-base font-semibold text-ink-700">su 12</span>
        <span className={`ml-f1 rounded-full px-2 py-0.5 text-xs font-bold ${voci.livelloBase ? 'bg-olive-700 text-white' : 'bg-secondary-100 text-ink-700'}`}>
          {voci.livelloBase ? 'Livello base raggiunto' : `Il livello base è a ${SOGLIA_LIVELLO_BASE}`}
        </span>
      </p>

      {voci.puntiConAbbonamento > 0 && (
        <p className="mt-f2 text-sm text-ink-700">
          Con un abbonamento puoi guadagnarne {voci.puntiConAbbonamento} e arrivare a {voci.punti + voci.puntiConAbbonamento} su 12.{' '}
          <Link href={PERCORSO_ABBONAMENTO} className="font-bold text-primary-700 underline underline-offset-2 hover:text-primary-800">Guarda gli abbonamenti</Link>
        </p>
      )}

      <details className="mt-f2 group">
        {/* min-h-11: sul telefono il dito deve prenderlo (44 pixel), senza cambiare il triangolino. */}
        <summary className="cursor-pointer min-h-11 py-3 md:min-h-0 md:py-0 text-sm font-bold text-primary-700 hover:text-primary-800">Vedi le 12 voci</summary>
        <ul className="mt-f2 grid gap-f2">
          {voci.righe.map((r) => {
            const { icona: Icona, colore, etichetta } = SEGNO_DELLA_VOCE[r.stato];
            return (
              <li key={r.voce} className="flex items-start gap-f1" data-stato={r.stato}>
                <Icona aria-hidden className={`mt-0.5 h-4 w-4 shrink-0 ${colore}`} />
                <div>
                  <p className="text-sm font-semibold text-ink-900">
                    {r.titolo} <span className={`text-xs font-bold ${colore}`}>· {etichetta}</span>
                  </p>
                  <p className="text-sm text-ink-600">{r.spiegazione}</p>
                </div>
              </li>
            );
          })}
        </ul>
        {lettura?.numeriDisponibili === true && <NumeriDelNegozio dichiarati={lettura.dichiarati} />}
      </details>

      <p className="mt-f2 text-sm">
        <Link href={PERCORSO_DODICI_VOCI} className="font-bold text-primary-700 underline underline-offset-2 hover:text-primary-800">
          Apri la pagina delle 12 voci
        </Link>
        <span className="text-ink-600">: per ogni voce, dove si lavora nel pannello.</span>
      </p>

      <p className="mt-f2 text-xs text-ink-500">
        È una stima fatta coi dati che hai su MyCity, non un certificato. Sito e social li leggo da{' '}
        <Link href="/seller/profile#i-tuoi-canali" className="font-semibold underline underline-offset-2">I tuoi canali</Link>.
        {stato.canaliNonLetti && ' Non sono riuscito a leggere i tuoi canali: sito e social potrebbero mancare per questo.'}
        {/* Se una lettura cade il numero scende: lo si dice, invece di farlo cambiare da un giorno all'altro senza una parola. */}
        {stato.datiNonLetti && ' Non sono riuscito a leggere tutti i tuoi dati: il conto può essere più basso del vero, riprova più tardi.'}
      </p>
    </section>
  );
}
