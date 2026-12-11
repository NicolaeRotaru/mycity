'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ErrorState } from '@/components/ui/ErrorState';
import { RichiesteDeiNegozi } from '@/components/admin/RichiesteDeiNegozi';

/**
 * Le richieste dei negozi all'AD, da sole. La stessa lista sta anche nella pagina unica «Da approvare».
 *
 * Onda 3 — Sotto, le richieste ancora «da fare»: se il giro dell'AD non ne manda una, restava ferma e occupava uno
 * dei posti del negozio. Da qui si scarta: cambia solo lo stato, la vetrina resta com'è e il negozio è avvisato.
 */

type Ferma = { id: string; negozio: string; testo: string; creataIl: string; notaNicola: string | null };
type RispostaDaFare = { attiva: boolean; daFare: number; ferme?: Ferma[] };

const CHIAVE_DA_FARE = ['admin', 'richieste-negozi', 'da-fare'] as const;

async function leggiDaFare(): Promise<RispostaDaFare> {
  const r = await fetch('/api/admin/richieste-negozi?da_fare=1', { cache: 'no-store' });
  const corpo = (await r.json().catch(() => null)) as { ok?: boolean; data?: RispostaDaFare; error?: { message?: string } } | null;
  if (!r.ok || !corpo?.ok || !corpo.data) throw new Error(corpo?.error?.message ?? 'Lettura non riuscita');
  return corpo.data;
}

const quando = (iso: string) =>
  new Date(iso).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });

function RichiestaDaFare({ r }: { r: Ferma }) {
  const client = useQueryClient();
  const [conNota, setConNota] = useState(false);
  const [nota, setNota] = useState('');
  const [inCorso, setInCorso] = useState(false);

  async function scarta() {
    setInCorso(true);
    try {
      const r2 = await fetch('/api/admin/richieste-negozi', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: r.id, azione: 'scarta', ...(nota.trim() ? { nota: nota.trim() } : {}) }),
      });
      const corpo = (await r2.json().catch(() => null)) as { ok?: boolean; data?: { negozioAvvisato?: boolean }; error?: { message?: string } } | null;
      if (!r2.ok || !corpo?.ok) throw new Error(corpo?.error?.message ?? 'Non sono riuscito a salvare la decisione');
      const avviso = corpo.data?.negozioAvvisato === false ? ' L\'avviso al negozio non è partito: diglielo tu.' : '';
      toast.success(`Scartata: l'AD non la prepara più, la vetrina resta com'è e il negozio è avvisato.${avviso}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Non sono riuscito a salvare la decisione');
    } finally {
      // Anche dopo un errore: se la richiesta l'ha già presa l'AD o decisa qualcun altro, la pagina si riallinea.
      void client.invalidateQueries({ queryKey: ['admin', 'richieste-negozi'] });
      void client.invalidateQueries({ queryKey: ['admin', 'sidebar-badges'] });
      setInCorso(false);
    }
  }

  return (
    <li className="rounded-xl border border-cream-200 bg-surface-0 p-4" data-testid="richiesta-da-fare">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold text-ink-900">{r.negozio}</p>
        <p className="text-xs text-ink-500">Scritta il {quando(r.creataIl)}</p>
      </div>
      <blockquote className="mt-2 whitespace-pre-line rounded-lg bg-cream-100 p-3 text-sm text-ink-800">{r.testo}</blockquote>
      {r.notaNicola && (
        <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <span className="font-semibold">La tua nota all&apos;AD: </span>
          {r.notaNicola}
        </p>
      )}
      {conNota && (
        <div className="mt-3">
          <label htmlFor={`nota-da-fare-${r.id}`} className="text-sm font-semibold text-ink-800">
            Due righe per il negozio (facoltative)
          </label>
          <textarea
            id={`nota-da-fare-${r.id}`}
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
          disabled={inCorso}
          onClick={() => (conNota ? scarta() : (setConNota(true), setNota('')))}
          className="rounded-lg border border-cream-300 px-4 py-2 text-sm font-bold text-ink-700 hover:bg-cream-100 disabled:opacity-60"
        >
          {inCorso ? 'Scarto…' : conNota ? 'Conferma: scarta' : 'Scarta'}
        </button>
      </div>
    </li>
  );
}

/** Le richieste che l'AD non ha ancora preparato: se una resta ferma, l'Admin la può scartare. */
function RichiesteDaFare() {
  const { data, error, refetch } = useQuery({ queryKey: CHIAVE_DA_FARE, queryFn: leggiDaFare });
  if (error) {
    return (
      <div className="max-w-4xl px-4 pb-4">
        <ErrorState variant="compact" title="Non riesco a leggere le richieste da preparare" description={error instanceof Error ? error.message : 'Lettura non riuscita'} retry={() => refetch()} supportHref={null} />
      </div>
    );
  }
  const ferme = data?.attiva ? (data.ferme ?? []) : [];
  if (!data || ferme.length === 0) return null;
  return (
    <section id="richieste-da-fare" className="max-w-4xl px-4 pb-4">
      <h2 className="font-serif text-xl font-extrabold text-ink-900">Ancora da preparare per l&apos;AD</h2>
      <p className="mt-1 text-sm text-ink-600">
        Le richieste che l&apos;AD non ha ancora preparato. Se una resta ferma, «Scarta» la chiude: la vetrina non cambia, il negozio è avvisato e
        gli si libera un posto per scriverne un&apos;altra.
        {data.daFare > ferme.length ? ` Qui le prime ${ferme.length} di ${data.daFare}.` : ''}
      </p>
      <ul className="mt-4 space-y-3">
        {ferme.map((r) => <RichiestaDaFare key={r.id} r={r} />)}
      </ul>
    </section>
  );
}

export default function PaginaRichiesteDeiNegozi() {
  return (
    <>
      <RichiesteDeiNegozi />
      <RichiesteDaFare />
    </>
  );
}
