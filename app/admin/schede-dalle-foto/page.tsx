'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LoadingState } from '@/components/ui/LoadingState';
import { ErrorState } from '@/components/ui/ErrorState';
import { formatPrice } from '@/lib/format';
import { prezzoPer, type SchedaProposta } from '@/lib/products/schede-dalle-foto';

/**
 * SCHEDE DALLE FOTO — 9/12/2026 (lib/products/schede-dalle-foto.ts).
 *
 * Nicola: «con la mia approvazione su ogni scheda, e l'approvazione è una pagina di una voce del menu dentro admin».
 * Qui arrivano le schede che l'AD ha scritto guardando le foto dei negozi. Per ognuna: le foto, il nome e il prezzo
 * scritti dal negozio, la proposta dell'AD e il suo eventuale dubbio. «Approva» mette la proposta nella bozza del
 * negozio (che resta bozza e riceve un avviso; descrizione e categoria già scritte dal negozio restano sue);
 * «Scarta» la lascia com'è, e il negozio riceve un avviso.
 */

type Scheda = {
  id: string;
  productId: string;
  negozio: string;
  nomeScritto: string;
  prezzo: number | null;
  unita: string | null;
  statoProdotto: string | null;
  foto: string[];
  descrizioneAttuale: string | null;
  giaScrittoDalNegozio: string[];
  proposta: SchedaProposta | null;
  categoria: string | null;
  nota: string | null;
  creataIl: string;
  propostaIl: string | null;
};

type Risposta = { attiva: boolean; daScrivere: number; daApprovare: number; schede: Scheda[] };

const CHIAVE = ['admin', 'schede-dalle-foto'] as const;

async function leggi(): Promise<Risposta> {
  const r = await fetch('/api/admin/schede-dalle-foto', { cache: 'no-store' });
  const corpo = (await r.json().catch(() => null)) as { ok?: boolean; data?: Risposta; error?: { message?: string } } | null;
  if (!r.ok || !corpo?.ok || !corpo.data) throw new Error(corpo?.error?.message ?? 'Lettura non riuscita');
  return corpo.data;
}


function SchedaDaDecidere({ s }: { s: Scheda }) {
  const client = useQueryClient();
  const [inCorso, setInCorso] = useState<'approva' | 'scarta' | null>(null);

  async function decidi(azione: 'approva' | 'scarta') {
    setInCorso(azione);
    try {
      const r = await fetch('/api/admin/schede-dalle-foto', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: s.id, azione }),
      });
      const corpo = (await r.json().catch(() => null)) as {
        ok?: boolean;
        data?: { negozioAvvisato?: boolean; rifiutati?: { motivo: string }[]; tenuti?: string[] };
        error?: { message?: string };
      } | null;
      if (!r.ok || !corpo?.ok) throw new Error(corpo?.error?.message ?? 'Non sono riuscito a salvare la decisione');
      const avviso = corpo.data?.negozioAvvisato === false ? ' L\'avviso al negozio non è partito: diglielo tu.' : ' Il negozio ha ricevuto l\'avviso.';
      if (azione === 'scarta') {
        toast.success(`Scheda scartata: la bozza del negozio resta com'è.${avviso}`);
      } else {
        const tenuti = corpo.data?.tenuti ?? [];
        const rifiutati = corpo.data?.rifiutati ?? [];
        const dettagli = [
          ...(tenuti.length > 0 ? [`Tenuto quello che il negozio aveva già scritto: ${tenuti.join(', ')}.`] : []),
          ...rifiutati.map((x) => `Non è entrato: ${x.motivo}`),
        ];
        if (dettagli.length > 0) toast.warning(`Scheda approvata.${avviso} ${dettagli.join(' ')}`, { duration: 12_000 });
        else toast.success(`Scheda approvata.${avviso}`);
      }
      await client.invalidateQueries({ queryKey: CHIAVE });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Non sono riuscito a salvare la decisione');
    } finally {
      setInCorso(null);
    }
  }

  const p = s.proposta;
  return (
    <li className="rounded-xl border border-cream-200 bg-surface-0 p-4" data-testid="scheda-da-decidere">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-ink-900">{s.negozio}</p>
          <p className="text-xs text-ink-600">
            Scritto dal negozio: «{s.nomeScritto || 'senza nome'}» · {s.prezzo === null ? 'prezzo non letto' : formatPrice(s.prezzo)}
            {s.unita ? ` ${prezzoPer(s.unita)}` : ''}
          </p>
        </div>
        {s.statoProdotto && s.statoProdotto !== 'draft' && (
          <p className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900">Non è più in bozza: il negozio l&apos;ha pubblicato o nascosto. Scartala</p>
        )}
      </div>

      {s.foto.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {s.foto.map((url, i) => (
            <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="block" aria-label={`Apri la foto ${i + 1} di ${s.foto.length}`}>
              <img src={url} alt="" className="h-24 w-24 rounded-lg object-cover" />
            </a>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-sm text-ink-600">Il prodotto non ha più foto.</p>
      )}

      {s.giaScrittoDalNegozio.length > 0 && (
        <p className="mt-3 rounded-lg bg-cream-100 p-3 text-sm text-ink-800" data-testid="gia-scritto-dal-negozio">
          Il negozio ha già scritto lui: {s.giaScrittoDalNegozio.join(', ')}. «Approva» lascia questi campi come li ha
          scritti, e mette il resto della scheda.
        </p>
      )}

      {p ? (
        <dl className="mt-3 space-y-2 text-sm text-ink-800">
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-ink-500">Nome</dt>
            <dd>{p.name ?? `${s.nomeScritto} (resta quello del negozio)`}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-ink-500">Descrizione</dt>
            <dd className="whitespace-pre-line">{p.description}</dd>
            {s.descrizioneAttuale && (
              <dd className="mt-1 whitespace-pre-line text-xs text-ink-600">Quella che c&apos;è adesso nella bozza: {s.descrizioneAttuale}</dd>
            )}
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wide text-ink-500">Categoria</dt>
            <dd>{s.categoria ?? `«${p.category_slug}» non trovata`}</dd>
          </div>
          {p.attributes && Object.keys(p.attributes).length > 0 && (
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-ink-500">Caratteristiche</dt>
              <dd>{Object.entries(p.attributes).map(([k, v]) => `${k}: ${v}`).join(' · ')}</dd>
            </div>
          )}
          {p.tags && p.tags.length > 0 && (
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-ink-500">Parole chiave</dt>
              <dd>{p.tags.join(', ')}</dd>
            </div>
          )}
        </dl>
      ) : (
        <p className="mt-3 text-sm text-rose-800">La proposta salvata non si legge: scartala, l&apos;AD la riscrive.</p>
      )}

      {s.nota && (
        <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <span className="font-semibold">Il dubbio dell&apos;AD: </span>
          {s.nota}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={inCorso !== null || !p}
          onClick={() => decidi('approva')}
          className="rounded-lg bg-primary-700 px-4 py-2 text-sm font-bold text-white hover:bg-primary-800 disabled:opacity-60"
        >
          {inCorso === 'approva' ? 'Approvo…' : 'Approva'}
        </button>
        <button
          type="button"
          disabled={inCorso !== null}
          onClick={() => decidi('scarta')}
          className="rounded-lg border border-cream-300 px-4 py-2 text-sm font-bold text-ink-700 hover:bg-cream-100 disabled:opacity-60"
        >
          {inCorso === 'scarta' ? 'Scarto…' : 'Scarta'}
        </button>
      </div>
    </li>
  );
}

export default function SchedeDalleFoto() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: CHIAVE, queryFn: leggi });

  if (isLoading) return <LoadingState />;
  return (
    <div className="max-w-4xl p-4">
      <h1 className="font-serif text-2xl font-extrabold text-ink-900">Schede dalle foto</h1>
      <p className="mt-1 text-sm text-ink-600">
        I negozi mandano le foto di un prodotto con nome e prezzo; l&apos;AD scrive la scheda. Qui la leggi: «Approva» la mette nella bozza
        del negozio, che la controlla, aggiunge allergeni e ingredienti e la pubblica. Descrizione e categoria già scritte dal negozio
        restano sue. «Scarta» lascia la bozza com&apos;è. In tutti e due i casi il negozio riceve un avviso.
      </p>
      {error && (
        <div className="mt-4">
          <ErrorState variant="compact" title="Non riesco a leggere le schede" description={error instanceof Error ? error.message : 'Lettura non riuscita'} retry={() => refetch()} supportHref={null} />
        </div>
      )}
      {data && !data.attiva && (
        <p className="mt-4 rounded-lg bg-cream-100 p-3 text-sm text-ink-800">
          La tabella delle schede non c&apos;è ancora: si accende quando applichi la migrazione 999zr.
        </p>
      )}
      {data?.attiva && (
        <p className="mt-4 text-sm text-ink-700">
          {data.daApprovare === 0
            ? 'Nessuna scheda da approvare.'
            : data.daApprovare > data.schede.length
              ? `Da approvare: ${data.daApprovare} (qui le prime ${data.schede.length}).`
              : `Da approvare: ${data.daApprovare}.`}
          {data.daScrivere > 0 ? ` Ancora da scrivere per l'AD: ${data.daScrivere}.` : ''}
        </p>
      )}
      <ul className="mt-4 space-y-3">
        {data?.schede.map((s) => <SchedaDaDecidere key={s.id} s={s} />)}
      </ul>
    </div>
  );
}
