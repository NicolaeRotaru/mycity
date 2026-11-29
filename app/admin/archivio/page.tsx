'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase/client';
import { LoadingState } from '@/components/ui/LoadingState';
import { AdminPageTitle } from '@/components/admin/AdminUI';
import { formatDate } from '@/lib/format';
import { ETICHETTE_MOTIVO, eMotivoArchivio } from '@/lib/account/archiviazione-motivi';

/**
 * L'ARCHIVIO — 29/11/2026.
 *
 * Nicola: «si archivia, non si cancella: il lavoro fatto si tiene per riusarlo e per imparare». Qui le
 * attività archiviate (migrazione 999zh), col motivo del «no» e i link al loro lavoro: è la base del riuso
 * (il passo dopo: l'AD che usa come esempi le archiviate dello stesso tipo). Si riaprono da Admin → Utenti,
 * scheda «Archiviati». Sola lettura.
 *
 * Armonia (pagina di lavoro): solo spazi della scala di Fibonacci.
 */
type Riga = {
  id: string;
  id_attivita: string;
  motivo: string;
  nota: string | null;
  archiviata_il: string;
  riaperta_il: string | null;
  persona_tolta_il: string | null;
};
type Profilo = { id: string; store_name: string | null; business_type: string | null };

async function leggiArchivio(): Promise<Array<Riga & { nome: string; tipo: string | null }>> {
  const { data, error } = await supabase
    .from('attivita_archiviate')
    .select('id, id_attivita, motivo, nota, archiviata_il, riaperta_il, persona_tolta_il')
    .order('archiviata_il', { ascending: false })
    .limit(200);
  if (error) throw error;
  const righe = (data ?? []) as Riga[];
  const ids = [...new Set(righe.map((r) => r.id_attivita))];
  const nomi = new Map<string, Profilo>();
  if (ids.length > 0) {
    const { data: profili, error: errProfili } = await supabase.from('profiles').select('id, store_name, business_type').in('id', ids);
    if (errProfili) throw errProfili;
    for (const p of (profili ?? []) as Profilo[]) nomi.set(p.id, p);
  }
  return righe.map((r) => ({
    ...r,
    nome: nomi.get(r.id_attivita)?.store_name ?? `Attività ${r.id_attivita.slice(0, 8)}`,
    tipo: nomi.get(r.id_attivita)?.business_type ?? null,
  }));
}

export default function Archivio() {
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ['admin', 'archivio'], queryFn: leggiArchivio });
  const aperte = (data ?? []).filter((r) => !r.riaperta_il);
  const riaperte = (data ?? []).filter((r) => r.riaperta_il);

  return (
    <div className="space-y-f3">
      <AdminPageTitle
        eyebrow="Operatività"
        title="Archivio"
        sub="Le attività che non sono diventate clienti: il lavoro fatto resta qui, col motivo del no."
      />

      {isLoading && <LoadingState />}
      {isError && (
        <p role="alert" className="text-sm text-ink-700">
          Non riesco a leggere l&apos;archivio (forse la migrazione dell&apos;archivio non è ancora applicata).{' '}
          <button type="button" onClick={() => refetch()} className="font-semibold text-primary-700 underline underline-offset-2">Riprova</button>
        </p>
      )}
      {data && aperte.length === 0 && <p className="text-sm text-ink-700">Nessuna attività archiviata.</p>}

      {aperte.length > 0 && (
        <ul className="space-y-f2">
          {aperte.map((r) => (
            <li key={r.id} className="bg-white border border-cream-300 rounded-xl p-f3">
              <div className="flex flex-wrap items-baseline justify-between gap-f1">
                <p className="font-semibold text-ink-900">{r.nome}</p>
                <span className="text-xs text-ink-500">archiviata il {formatDate(r.archiviata_il)}</span>
              </div>
              <p className="mt-f1 text-sm text-ink-700">
                Motivo: <strong>{eMotivoArchivio(r.motivo) ? ETICHETTE_MOTIVO[r.motivo] : r.motivo}</strong>
                {r.tipo ? ` · ${r.tipo}` : ''}
                {r.nota ? ` · «${r.nota}»` : ''}
              </p>
              {r.persona_tolta_il && (
                <p className="mt-f1 text-xs text-ink-500">
                  Dati del titolare tolti il {formatDate(r.persona_tolta_il)} (6 mesi di archivio): resta il lavoro, non si riapre più.
                </p>
              )}
              <div className="mt-f2 flex flex-wrap gap-f2 text-sm">
                <Link href={`/admin/lavoro-consegnato?negozio=${r.id_attivita}`} className="font-semibold text-primary-700 underline underline-offset-2">Il suo lavoro</Link>
                <Link href="/admin/ordini-sdg" className="text-primary-700 underline underline-offset-2">Ordini di SDG</Link>
                <Link href="/admin/bozze-sito" className="text-primary-700 underline underline-offset-2">Bozze del sito</Link>
                {!r.persona_tolta_il && (
                  <Link href="/admin/users?role=archiviati" className="text-primary-700 underline underline-offset-2">Riapri</Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {riaperte.length > 0 && (
        <details className="text-sm text-ink-700">
          <summary className="cursor-pointer font-semibold">Riaperte ({riaperte.length})</summary>
          <ul className="mt-f2 space-y-f1">
            {riaperte.map((r) => (
              <li key={r.id}>
                {r.nome}: archiviata il {formatDate(r.archiviata_il)} ({eMotivoArchivio(r.motivo) ? ETICHETTE_MOTIVO[r.motivo] : r.motivo}), riaperta il {formatDate(r.riaperta_il!)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
