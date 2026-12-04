'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Check, CircleDashed, Minus, Ruler } from 'lucide-react';
import { CHIAVE_CANALI, CHIAVE_LAVORO_CONSEGNATO, CHIAVE_PREVENTIVO, leggiCanali, leggiLavoroConsegnato, leggiPreventivoAgenzia } from '@/components/seller/preventivo-agenzia';
import { CHIAVE_DODICI_VOCI, leggiFondamentaDelNegozio } from '@/components/seller/dodici-voci-client';
import NumeriDelNegozio from '@/components/seller/NumeriDelNegozio';
import { PERCORSO_ABBONAMENTO } from '@/lib/agenzia/indirizzi-servizi';
import { AI_NEGOZI_ACCESA } from '@/lib/funzioni-al-lancio';
import { dodiciVoci, SOGLIA_LIVELLO_BASE, type StatoVoce } from '@/lib/digitalizzazione/dodici-voci';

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
 * compare dentro «Vedi le 12 voci» solo quando la sua tabella c'è (migrations/999zp).
 *
 * Armonia (skill `armonia`, il passo in avanti): spazi di Fibonacci (`p-f3`, `gap-f2`, `mt-f2`) e il
 * numero sulla scala aurea (`text-aurea-2`). Niente trama: è un riquadro di testo, e la trama non va
 * mai dietro al testo.
 */

const SEGNO: Record<StatoVoce, { icona: typeof Check; colore: string; etichetta: string }> = {
  si: { icona: Check, colore: 'text-olive-700', etichetta: 'Ce l’hai' },
  con_abbonamento: { icona: ArrowRight, colore: 'text-primary-700', etichetta: 'Con un abbonamento' },
  a_meta: { icona: CircleDashed, colore: 'text-amber-700', etichetta: 'A metà' },
  non_ancora: { icona: Minus, colore: 'text-ink-600', etichetta: 'Non ancora su MyCity' },
  dipende_da_te: { icona: Ruler, colore: 'text-ink-600', etichetta: 'Dipende da te' },
};

export default function RiquadroDodiciVoci({ haVenduto }: { haVenduto: boolean | null }) {
  const preventivo = useQuery({ queryKey: CHIAVE_PREVENTIVO, queryFn: leggiPreventivoAgenzia, retry: false });
  const canali = useQuery({ queryKey: CHIAVE_CANALI, queryFn: leggiCanali, retry: false });
  const fondamenta = useQuery({ queryKey: CHIAVE_DODICI_VOCI, queryFn: leggiFondamentaDelNegozio, retry: false });
  const lavoro = useQuery({ queryKey: CHIAVE_LAVORO_CONSEGNATO, queryFn: leggiLavoroConsegnato, retry: false });

  if (preventivo.isLoading || canali.isLoading || fondamenta.isLoading || lavoro.isLoading || preventivo.isError) return null;

  const attivo = preventivo.data?.attivo ?? null;
  const c = canali.data ?? {};
  const voci = dodiciVoci({
    sitoWeb: c.website,
    social: [c.instagram, c.facebook, c.tiktok],
    // In ritardo di pagamento è ancora suo, e lo sta pagando; regalato non conta come pagato, ma non
    // si invita a sceglierne uno chi ce l'ha già.
    abbonamento: attivo === null ? 'nessuno' : attivo.incluso === true ? 'regalato' : 'pagato',
    haVenduto,
    schedaDallaFotoAccesa: AI_NEGOZI_ACCESA,
    sitoFattoDaNoi: lavoro.data?.ordine?.sito?.indirizzo ?? null,
    fondamenta: fondamenta.data?.fondamenta ?? null,
  });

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
        <summary className="cursor-pointer text-sm font-bold text-primary-700 hover:text-primary-800">Vedi le 12 voci</summary>
        <ul className="mt-f2 grid gap-f2">
          {voci.righe.map((r) => {
            const { icona: Icona, colore, etichetta } = SEGNO[r.stato];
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
        {fondamenta.data?.numeriDisponibili === true && <NumeriDelNegozio dichiarati={fondamenta.data.dichiarati} />}
      </details>

      <p className="mt-f2 text-xs text-ink-500">
        È una stima fatta coi dati che hai su MyCity, non un certificato. Sito e social li leggo da{' '}
        <Link href="/seller/profile#i-tuoi-canali" className="font-semibold underline underline-offset-2">I tuoi canali</Link>.
        {canali.isError && ' Non sono riuscito a leggere i tuoi canali: sito e social potrebbero mancare per questo.'}
      </p>
    </section>
  );
}
