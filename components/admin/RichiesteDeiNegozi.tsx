'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LoadingState } from '@/components/ui/LoadingState';
import { ErrorState } from '@/components/ui/ErrorState';

/**
 * RICHIESTE DEI NEGOZI — 9/12/2026 (lib/ad/richieste-dei-negozi.ts).
 *
 * Nicola: «Inseriscilo nella pagina dell'admin, ma non voglio inviarlo io tramite whatsapp: una volta che approvo il
 * lavoro, il lavoro viene applicato direttamente nella vetrina del venditore».
 * Qui arrivano le richieste che i negozi scrivono da «Scrivi all'AD», con il lavoro che l'AD ha preparato. Per ognuna:
 * cosa ha chiesto il negozio, cosa cambia nella vetrina (prima → dopo, calcolato dal server con lo stesso conto
 * dell'approvazione) e il messaggio che il negozio riceverà. «Approva» scrive le modifiche e manda il messaggio;
 * «Rimanda all'AD» gliela ridà con la tua nota; «Scarta» non cambia niente e avvisa il negozio.
 */

type Cambio = { campo: string; prima: string; dopo: string };

type Richiesta = {
  id: string;
  negozio: string;
  testo: string;
  creataIl: string;
  propostaIl: string | null;
  notaAd: string | null;
} & (
  | { leggibile: false }
  | {
      leggibile: true;
      riassunto: string;
      messaggio: string;
      prodotti: { productId: string; nome: string; cambi: Cambio[] }[];
      negozioCambia: Cambio[];
      problemi: string[];
      cambiatoNelFrattempo: string[];
      soloRisposta: boolean;
    }
);

type Risposta = { attiva: boolean; daFare: number; daApprovare: number; richieste: Richiesta[] };

const CHIAVE = ['admin', 'richieste-negozi'] as const;

async function leggi(): Promise<Risposta> {
  const r = await fetch('/api/admin/richieste-negozi', { cache: 'no-store' });
  const corpo = (await r.json().catch(() => null)) as { ok?: boolean; data?: Risposta; error?: { message?: string } } | null;
  if (!r.ok || !corpo?.ok || !corpo.data) throw new Error(corpo?.error?.message ?? 'Lettura non riuscita');
  return corpo.data;
}

const quando = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }) : '';

function Cambi({ titolo, cambi }: { titolo: string; cambi: Cambio[] }) {
  if (cambi.length === 0) return null;
  return (
    <div className="rounded-lg border border-cream-200 p-3">
      <p className="text-sm font-semibold text-ink-900">{titolo}</p>
      <dl className="mt-1 space-y-1 text-sm">
        {cambi.map((c) => (
          <div key={c.campo} data-testid="cambio">
            <dt className="text-xs font-semibold uppercase tracking-wide text-ink-500">{c.campo}</dt>
            <dd className="whitespace-pre-line text-ink-800">
              <span className="text-ink-500 line-through decoration-ink-300">{c.prima}</span>
              <span aria-hidden="true"> → </span>
              <span className="sr-only"> diventa </span>
              <span className="font-semibold">{c.dopo}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function RichiestaDaDecidere({ r }: { r: Richiesta }) {
  const client = useQueryClient();
  const [inCorso, setInCorso] = useState<'approva' | 'scarta' | 'rimanda' | null>(null);
  const [nota, setNota] = useState('');
  const [conNota, setConNota] = useState<'scarta' | 'rimanda' | null>(null);

  async function decidi(azione: 'approva' | 'scarta' | 'rimanda') {
    if (azione === 'rimanda' && nota.trim().length < 3) {
      toast.error('Scrivi all\'AD cosa deve cambiare.');
      return;
    }
    setInCorso(azione);
    try {
      const r2 = await fetch('/api/admin/richieste-negozi', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: r.id, azione, ...(azione !== 'approva' && nota.trim() ? { nota: nota.trim() } : {}) }),
      });
      const corpo = (await r2.json().catch(() => null)) as {
        ok?: boolean;
        data?: { negozioAvvisato?: boolean; nonEntrati?: string[] };
        error?: { message?: string };
      } | null;
      if (!r2.ok || !corpo?.ok) throw new Error(corpo?.error?.message ?? 'Non sono riuscito a salvare la decisione');
      const avviso = corpo.data?.negozioAvvisato === false ? ' L\'avviso al negozio non è partito: diglielo tu.' : '';
      if (azione === 'rimanda') toast.success('Rimandata all\'AD con la tua nota: la rifà al prossimo giro.');
      else if (azione === 'scarta') toast.success(`Scartata: la vetrina resta com'è e il negozio è avvisato.${avviso}`);
      else {
        const nonEntrati = corpo.data?.nonEntrati ?? [];
        if (nonEntrati.length > 0) toast.warning(`Approvata, ma una parte non è entrata: ${nonEntrati.join('; ')}.${avviso}`, { duration: 12_000 });
        else toast.success(`Approvata: è nella vetrina e il negozio ha il messaggio.${avviso}`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Non sono riuscito a salvare la decisione');
    } finally {
      // Anche dopo un errore: se la richiesta l'ha già decisa qualcun altro la pagina si riallinea.
      void client.invalidateQueries({ queryKey: CHIAVE });
      void client.invalidateQueries({ queryKey: ['admin', 'sidebar-badges'] });
      setInCorso(null);
    }
  }

  const bloccata = r.leggibile ? r.problemi.length > 0 || r.cambiatoNelFrattempo.length > 0 : true;
  return (
    <li className="rounded-xl border border-cream-200 bg-surface-0 p-4" data-testid="richiesta-da-decidere">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold text-ink-900">{r.negozio}</p>
        <p className="text-xs text-ink-500">Scritta il {quando(r.creataIl)}</p>
      </div>
      <blockquote className="mt-2 whitespace-pre-line rounded-lg bg-cream-100 p-3 text-sm text-ink-800">{r.testo}</blockquote>

      {!r.leggibile ? (
        <p className="mt-3 text-sm text-rose-800">Il lavoro salvato non si legge: rimandalo all&apos;AD.</p>
      ) : (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-ink-800">
            <span className="font-semibold">Cosa fa l&apos;AD: </span>
            {r.riassunto}
          </p>
          {r.soloRisposta ? (
            <p className="text-sm text-ink-600" data-testid="solo-risposta">La vetrina non cambia: il negozio riceve solo il messaggio.</p>
          ) : (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Cosa cambia nella vetrina con «Approva»</p>
              {r.prodotti.map((p) => <Cambi key={p.productId} titolo={p.nome} cambi={p.cambi} />)}
              <Cambi titolo="Il negozio" cambi={r.negozioCambia} />
            </div>
          )}
          <div className="rounded-lg bg-primary-50 p-3 text-sm text-ink-800">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Il messaggio che riceve il negozio</p>
            <p className="mt-1 whitespace-pre-line">{r.messaggio}</p>
          </div>
          {r.problemi.length > 0 && (
            <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-900" data-testid="problemi">
              Non si può approvare così: {r.problemi.join('; ')}. Rimandala all&apos;AD.
            </p>
          )}
          {r.cambiatoNelFrattempo.length > 0 && (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900" data-testid="cambiato-nel-frattempo">
              Dopo la proposta è cambiato qualcosa (dal negozio, da un ordine o da un&apos;altra richiesta): {r.cambiatoNelFrattempo.join(', ')}. Il lavoro non si scrive sopra: rimandalo all&apos;AD.
            </p>
          )}
        </div>
      )}

      {r.notaAd && (
        <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <span className="font-semibold">Il dubbio dell&apos;AD: </span>
          {r.notaAd}
        </p>
      )}

      {conNota && (
        <div className="mt-3">
          <label htmlFor={`nota-${r.id}`} className="text-sm font-semibold text-ink-800">
            {conNota === 'rimanda' ? 'Cosa deve cambiare l\'AD' : 'Due righe per il negozio (facoltative)'}
          </label>
          <textarea
            id={`nota-${r.id}`}
            value={nota}
            onChange={(e) => setNota(e.target.value.slice(0, 500))}
            rows={2}
            maxLength={500}
            className="mt-1 w-full rounded-lg border border-cream-300 p-2 text-sm"
          />
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={inCorso !== null || bloccata}
          onClick={() => decidi('approva')}
          className="rounded-lg bg-primary-700 px-4 py-2 text-sm font-bold text-white hover:bg-primary-800 disabled:opacity-60"
        >
          {inCorso === 'approva' ? 'Approvo…' : 'Approva'}
        </button>
        <button
          type="button"
          disabled={inCorso !== null}
          onClick={() => (conNota === 'rimanda' ? decidi('rimanda') : (setConNota('rimanda'), setNota('')))}
          className="rounded-lg border border-cream-300 px-4 py-2 text-sm font-bold text-ink-700 hover:bg-cream-100 disabled:opacity-60"
        >
          {inCorso === 'rimanda' ? 'Rimando…' : conNota === 'rimanda' ? 'Manda la nota all\'AD' : 'Rimanda all\'AD'}
        </button>
        <button
          type="button"
          disabled={inCorso !== null}
          onClick={() => (conNota === 'scarta' ? decidi('scarta') : (setConNota('scarta'), setNota('')))}
          className="rounded-lg border border-cream-300 px-4 py-2 text-sm font-bold text-ink-700 hover:bg-cream-100 disabled:opacity-60"
        >
          {inCorso === 'scarta' ? 'Scarto…' : conNota === 'scarta' ? 'Conferma: scarta' : 'Scarta'}
        </button>
      </div>
    </li>
  );
}

/**
 * La lista, da sola nella sua pagina (/admin/richieste-negozi) o come sezione della pagina unica «Da approvare»
 * (/admin/da-approvare, Nicola 9/12/2026 sera: «una pagina sola»).
 */
export function RichiesteDeiNegozi({ sezione = false }: { sezione?: boolean }) {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: CHIAVE, queryFn: leggi });

  // In sezione (pagina «Da approvare») anche mentre carica restano l'ancora del link e il titolo: senza,
  // il link della pagina non punta a niente e il titolo compare solo a lettura finita.
  if (isLoading && !sezione) return <LoadingState />;
  const Titolo = sezione ? 'h2' : 'h1';
  return (
    <section id="richieste-dei-negozi" className={sezione ? 'scroll-mt-4' : 'max-w-4xl p-4'}>
      <Titolo className={`font-serif font-extrabold text-ink-900 ${sezione ? 'text-xl' : 'text-2xl'}`}>Richieste dei negozi</Titolo>
      <p className="mt-1 text-sm text-ink-600">
        I negozi scrivono all&apos;AD da «Scrivi all&apos;AD», e l&apos;AD prepara il lavoro. Qui lo leggi: «Approva» mette le modifiche nella
        vetrina del negozio e gli manda il messaggio. «Rimanda all&apos;AD» gli ridà la richiesta con la tua nota. «Scarta» non cambia niente e
        avvisa il negozio. Allergeni, ingredienti e le altre dichiarazioni non li tocca mai.
      </p>
      {isLoading && <LoadingState />}
      {error && (
        <div className="mt-4">
          <ErrorState variant="compact" title="Non riesco a leggere le richieste" description={error instanceof Error ? error.message : 'Lettura non riuscita'} retry={() => refetch()} supportHref={null} />
        </div>
      )}
      {data && !data.attiva && (
        <p className="mt-4 rounded-lg bg-cream-100 p-3 text-sm text-ink-800">
          La tabella delle richieste non c&apos;è ancora: si accende quando applichi la migrazione 999zs.
        </p>
      )}
      {data?.attiva && (
        <p className="mt-4 text-sm text-ink-700">
          {data.daApprovare === 0
            ? 'Nessuna richiesta da approvare.'
            : data.daApprovare > data.richieste.length
              ? `Da approvare: ${data.daApprovare} (qui le prime ${data.richieste.length}).`
              : `Da approvare: ${data.daApprovare}.`}
          {data.daFare > 0 ? ` Ancora da preparare per l'AD: ${data.daFare}.` : ''}
        </p>
      )}
      <ul className="mt-4 space-y-3">
        {data?.richieste.map((r) => <RichiestaDaDecidere key={r.id} r={r} />)}
      </ul>
    </section>
  );
}
