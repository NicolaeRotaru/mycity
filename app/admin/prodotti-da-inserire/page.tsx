'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LoadingState } from '@/components/ui/LoadingState';
import { ErrorState } from '@/components/ui/ErrorState';
import { scriviVisita } from '@/lib/agenzia/visita-sdg';
import {
  GIORNI_SETTIMANA,
  MOMENTI,
  NOMI_GIORNI,
  NOMI_MOMENTI,
  NOMI_QUANTI,
  QUANTI_PRODOTTI,
  type Disponibilita,
  type GiornoSettimana,
  type Momento,
  type QuantiProdotti,
} from '@/lib/agenzia/prodotti-da-inserire';

/**
 * I PRODOTTI DA INSERIRE — 3/12/2026 (lib/agenzia/prodotti-da-inserire.ts).
 *
 * Nicola: i negozi entrati «Solo MyCity» hanno preso l'appuntamento; qui vede quanti prodotti hanno, quando si può
 * passare e quanti sono già in vetrina, e da qui li inserisce (il modulo del prodotto si apre col negozio già scelto).
 */
type Riga = {
  sellerId: string;
  negozio: string;
  indirizzo: string | null;
  approvato: boolean;
  accettatoIl: string | null;
  visitaIl: string | null;
  disponibilita: Disponibilita | null;
  prodottiInseriti: number | null;
};

const CHIAVE = ['admin', 'prodotti-da-inserire'] as const;

async function leggi(): Promise<Riga[]> {
  let r: Response;
  try {
    r = await fetch('/api/admin/prodotti-da-inserire', { cache: 'no-store' });
  } catch {
    // Senza rete il browser dice «Failed to fetch» (inglese, e non dice cosa fare).
    throw new Error('Controlla la connessione e riprova.');
  }
  const corpo = (await r.json().catch(() => null)) as { ok?: boolean; data?: Riga[]; error?: { message?: string } } | null;
  if (!r.ok || !corpo?.ok) throw new Error(corpo?.error?.message ?? 'Lettura non riuscita');
  return corpo.data ?? [];
}

const chip = (attivo: boolean) =>
  `block rounded-lg border-2 px-3 py-1.5 text-xs font-semibold peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 ${attivo ? 'border-primary-700 bg-primary-50 text-ink-900' : 'border-ink-400 text-ink-700 hover:border-primary-600'}`;

/** Le tre risposte, da scrivere o correggere (per esempio dette al telefono). */
function ModificaRisposte({ riga, chiudi }: { riga: Riga; chiudi: () => void }) {
  const client = useQueryClient();
  const [prodotti, setProdotti] = useState<QuantiProdotti | null>(riga.disponibilita?.prodotti ?? null);
  const [giorni, setGiorni] = useState<GiornoSettimana[]>(riga.disponibilita?.giorni ?? []);
  const [momenti, setMomenti] = useState<Momento[]>(riga.disponibilita?.momenti ?? []);
  const [salvo, setSalvo] = useState(false);

  async function salva() {
    if (!prodotti || giorni.length === 0 || momenti.length === 0) {
      toast.error('Scegli quanti prodotti, almeno un giorno e almeno un momento.');
      return;
    }
    setSalvo(true);
    try {
      const r = await fetch('/api/admin/prodotti-da-inserire', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sellerId: riga.sellerId, disponibilita: { prodotti, giorni, momenti } }),
      });
      const corpo = (await r.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } } | null;
      if (!r.ok || !corpo?.ok) throw new Error(corpo?.error?.message ?? 'Non sono riuscito a salvare');
      toast.success('Salvato');
      await client.invalidateQueries({ queryKey: CHIAVE });
      chiudi();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Non sono riuscito a salvare');
    } finally {
      setSalvo(false);
    }
  }

  const alterna = <T,>(v: T[], x: T) => (v.includes(x) ? v.filter((y) => y !== x) : [...v, x]);
  return (
    <div id={`risposte-${riga.sellerId}`} className="mt-3 space-y-3 rounded-lg bg-cream-100 p-3" data-testid="modifica-risposte">
      <fieldset>
        <legend className="text-xs font-semibold text-ink-800">Quanti prodotti</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {QUANTI_PRODOTTI.map((q) => (
            <label key={q} className="cursor-pointer">
              <input type="radio" name={`quanti-${riga.sellerId}`} checked={prodotti === q} onChange={() => setProdotti(q)} className="peer sr-only" />
              <span className={chip(prodotti === q)}>{NOMI_QUANTI[q]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-xs font-semibold text-ink-800">Giorni in cui si può passare</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {GIORNI_SETTIMANA.map((g) => (
            <label key={g} className="cursor-pointer">
              <input type="checkbox" checked={giorni.includes(g)} onChange={() => setGiorni((v) => alterna(v, g))} className="peer sr-only" />
              <span className={chip(giorni.includes(g))}>{NOMI_GIORNI[g]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-xs font-semibold text-ink-800">Momento della giornata</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {MOMENTI.map((m) => (
            <label key={m} className="cursor-pointer">
              <input type="checkbox" checked={momenti.includes(m)} onChange={() => setMomenti((v) => alterna(v, m))} className="peer sr-only" />
              <span className={chip(momenti.includes(m))}>{NOMI_MOMENTI[m]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex gap-2">
        <button type="button" disabled={salvo} onClick={salva} className="rounded-lg bg-ink-900 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-60">
          {salvo ? 'Salvo…' : 'Salva'}
        </button>
        <button type="button" onClick={chiudi} className="rounded-lg border border-cream-300 px-3 py-1.5 text-xs font-bold text-ink-700">
          Annulla
        </button>
      </div>
    </div>
  );
}

export default function ProdottiDaInserire() {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: CHIAVE,
    queryFn: leggi,
    // Senza rete la lettura non resta in pausa muta: parte, cade e la pagina lo dice (ErrorState).
    networkMode: 'always',
    // Con 'always' React Query spegne da solo la rilettura al ritorno della rete: la riaccendo,
    // così dopo l'errore senza rete la lista torna da sola.
    refetchOnReconnect: true,
  });
  const [aperto, setAperto] = useState<string | null>(null);

  if (isLoading) return <LoadingState />;
  return (
    <div className="max-w-4xl p-4">
      <h1 className="font-serif text-2xl font-extrabold text-ink-900">Prodotti da inserire</h1>
      <p className="mt-1 text-sm text-ink-600">
        I negozi entrati con «Solo MyCity». Per ognuno: l’appuntamento, quanti prodotti ha detto il titolare, quando si può passare e quanti
        sono già nella vetrina. «Inserisci i prodotti» apre il modulo col negozio già scelto.
      </p>
      {error && (
        <div className="mt-4">
          <ErrorState variant="compact" title="Non riesco a leggere i negozi" description={error instanceof Error ? error.message : 'Lettura non riuscita'} retry={() => refetch()} supportHref={null} />
        </div>
      )}
      {data && data.length === 0 && <p className="mt-4 text-sm text-ink-600">Nessun negozio da riempire: quando un titolare entra con «Solo MyCity» lo trovi qui.</p>}
      <ul className="mt-4 space-y-3">
        {data?.map((r) => (
          <li key={r.sellerId} className="rounded-xl border border-cream-200 bg-surface-0 p-4" data-testid="negozio-da-riempire">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold text-ink-900">{r.negozio}</p>
                {r.indirizzo && <p className="text-xs text-ink-600">{r.indirizzo}</p>}
              </div>
              <p className="text-xs font-semibold text-ink-700">
                {r.prodottiInseriti === null ? 'Prodotti in vendita: non contati' : `In vendita: ${r.prodottiInseriti}`}
                {r.disponibilita ? ` · detti dal titolare: ${NOMI_QUANTI[r.disponibilita.prodotti].toLowerCase()}` : ''}
              </p>
            </div>
            <p className="mt-2 text-sm text-ink-800">
              <span className="font-semibold">Appuntamento: </span>
              {r.visitaIl ? scriviVisita(r.visitaIl) : 'non fissato, chiamalo per fissarlo'}
            </p>
            <p className="text-sm text-ink-800">
              <span className="font-semibold">Quando si può passare: </span>
              {r.disponibilita
                ? `${r.disponibilita.giorni.map((g) => NOMI_GIORNI[g].toLowerCase()).join(', ')} · ${r.disponibilita.momenti.map((m) => NOMI_MOMENTI[m].toLowerCase()).join(' o ')}`
                : 'non l’ha detto, chiediglielo'}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href={`/admin/products/new?negozio=${r.sellerId}`} className="rounded-lg bg-primary-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-primary-800">
                Inserisci i prodotti
              </Link>
              {r.approvato ? (
                <Link href={`/store/${r.sellerId}`} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-cream-300 px-3 py-1.5 text-xs font-bold text-ink-700">
                  Vedi la vetrina<span className="sr-only"> (si apre in una nuova scheda)</span>
                </Link>
              ) : (
                <span className="self-center text-xs text-ink-600">La vetrina si vede dopo che approvi il negozio</span>
              )}
              <button type="button" aria-expanded={aperto === r.sellerId} aria-controls={`risposte-${r.sellerId}`} onClick={() => setAperto(aperto === r.sellerId ? null : r.sellerId)} className="rounded-lg border border-cream-300 px-3 py-1.5 text-xs font-bold text-ink-700">
                {r.disponibilita ? 'Cambia quantità e orari' : 'Scrivi quantità e orari'}
              </button>
            </div>
            {aperto === r.sellerId && <ModificaRisposte riga={r} chiudi={() => setAperto(null)} />}
          </li>
        ))}
      </ul>
    </div>
  );
}
