'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { LoadingState } from '@/components/ui/LoadingState';
import { scriviVisita } from '@/lib/agenzia/visita-sdg';
import { meseDelCanone } from '@/lib/agenzia/mese-del-canone';
import { formatDate, formatPriceFromCents } from '@/lib/format';

/**
 * I PREVENTIVI COL LINK — 24/11/2026. Il link da mandare al titolare di un'attività in «modalità
 * preventivo» (per ora Ora del Gusto), lo stato e se n8n ha già mandato la scheda del locale.
 * Il link apre solo quel preventivo: va mandato solo al titolare.
 */
type Riga = {
  sellerId: string;
  negozio: string;
  stato: 'aperto' | 'accettato' | 'chiuso';
  fascia: string | null;
  creatoIl: string;
  accettatoIl: string | null;
  link: string;
  schedaRicevutaIl: string | null;
  /** 27/11/2026 — Quando SDG passa dal titolare, scelto nel link (migrazione 999b). */
  visitaIl?: string | null;
  /** 27/11/2026 — La fascia con cui la pagina è sbloccata in contanti, o `null`. */
  sbloccatoInContanti?: string | null;
};

const NOMI_FASCE: Record<string, string> = { base: 'Base', business: 'Business', premium: 'Premium' };

/** 28/11/2026 (onda3 R04-006) — Canone e giorno dello sblocco di un abbonamento in contanti in corso. */
type InContanti = { sellerId: string; fascia: string; canoneCentesimi: number | null; sbloccatoIl: string };

/** Se la lettura non riesce (per esempio senza la migrazione 999) la lista resta com'era, senza canone. */
async function leggiInContanti(): Promise<InContanti[]> {
  const r = await fetch('/api/admin/abbonamenti-in-contanti', { cache: 'no-store' });
  const corpo = (await r.json().catch(() => null)) as { ok?: boolean; data?: InContanti[] } | null;
  if (!r.ok || !corpo?.ok) return [];
  return corpo.data ?? [];
}

const STATO: Record<Riga['stato'], string> = { aperto: 'Da mandare / in attesa', accettato: 'Accettato', chiuso: 'Chiuso' };
const quando = (d: string | null) => (d ? new Date(d).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' }) : '—');

type Lettura = { righe: Riga[]; contantiLetti: boolean; schedeLette: boolean };

async function leggi(): Promise<Lettura> {
  const r = await fetch('/api/admin/preventivi-col-link', { cache: 'no-store' });
  const corpo = (await r.json().catch(() => null)) as { ok?: boolean; data?: Riga[]; contantiLetti?: boolean; schedeLette?: boolean; error?: { message?: string } } | null;
  if (!r.ok || !corpo?.ok) throw new Error(corpo?.error?.message ?? 'Lettura non riuscita');
  // R03-005 — La rotta dice se ha letto i contanti e le schede: un campo assente vale «letto».
  return { righe: corpo.data ?? [], contantiLetti: corpo.contantiLetti !== false, schedeLette: corpo.schedeLette !== false };
}

export default function PreventiviColLink() {
  const { data: lettura, isLoading, error } = useQuery({ queryKey: ['admin', 'preventivi-col-link'], queryFn: leggi });
  const data = lettura?.righe;
  // 28/11/2026 (onda3 R04-006) — Il canone salvato e da quando la pagina è sbloccata: prima non si vedevano.
  const { data: inContanti } = useQuery({ queryKey: ['admin', 'abbonamenti-in-contanti'], queryFn: leggiInContanti });
  const contantiPerNegozio = new Map((inContanti ?? []).map((c) => [c.sellerId, c]));
  const client = useQueryClient();
  const [fermando, setFermando] = useState<string | null>(null);

  // 27/11/2026 — «Se non paga, fermalo tu» (o la disdetta): niente si cancella. 2/12/2026 (collaudo) — Chi è su MyCity
  // (su_mycity, 999zm) resta in vetrina, perché MyCity è gratis: si chiudono scheda e servizi. Gli altri tornano in demo.
  async function ferma(r: Riga) {
    if (!window.confirm(`Fermare l’abbonamento in contanti di ${r.negozio}? Scheda e servizi si chiudono. Se il negozio è su MyCity resta in vetrina, perché MyCity è gratis; sennò la sua pagina torna in demo.`)) return;
    setFermando(r.sellerId);
    try {
      const risposta = await fetch('/api/admin/preventivi-col-link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sellerId: r.sellerId, azione: 'ferma-contanti' }) });
      const corpo = (await risposta.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } } | null;
      if (!risposta.ok || !corpo?.ok) throw new Error(corpo?.error?.message ?? 'Non sono riuscito a fermarlo');
      toast.success('Abbonamento fermato: scheda e servizi chiusi');
      await client.invalidateQueries({ queryKey: ['admin', 'preventivi-col-link'] });
      await client.invalidateQueries({ queryKey: ['admin', 'abbonamenti-in-contanti'] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Non sono riuscito a fermarlo');
    } finally {
      setFermando(null);
    }
  }
  if (isLoading) return <LoadingState />;
  return (
    <div className="max-w-4xl p-4">
      <h1 className="font-serif text-2xl font-extrabold text-ink-900">Preventivi col link</h1>
      <p className="mt-1 text-sm text-ink-600">
        Le attività in «modalità preventivo» non hanno ancora un accesso. Manda il link solo al titolare: quando accetta, lascia la sua email,
        riceve il link per entrare e il negozio passa in revisione.
      </p>
      {error && <p role="alert" className="mt-4 text-sm text-secondary-700">{error instanceof Error ? error.message : 'Lettura non riuscita'}</p>}
      {lettura && !lettura.contantiLetti && (
        <p role="alert" className="mt-f2 text-sm text-secondary-700">
          Non riesco a leggere i contanti: l’elenco può mancare del tasto «Ferma l’abbonamento» anche per negozi sbloccati. Riprova fra poco.
        </p>
      )}
      {lettura && !lettura.schedeLette && (
        <p role="alert" className="mt-f2 text-sm text-secondary-700">
          Non riesco a leggere le schede dei locali: «non ancora arrivata» può non essere vero. Riprova fra poco.
        </p>
      )}
      {data && data.length === 0 && <p className="mt-4 text-sm text-ink-600">Nessun preventivo col link.</p>}
      <ul className="mt-4 space-y-3">
        {data?.map((r) => (
          <li key={r.sellerId} className="rounded-xl border border-cream-200 bg-surface-0 p-4">
            <p className="font-semibold text-ink-900">{r.negozio}</p>
            <p className="text-xs text-ink-600">
              {STATO[r.stato]}{r.fascia ? ` · ${NOMI_FASCE[r.fascia] ?? r.fascia}` : ''} · creato {quando(r.creatoIl)}{r.accettatoIl ? ` · accettato ${quando(r.accettatoIl)}` : ''}
            </p>
            {r.visitaIl && (
              <p className="mt-1 text-xs font-semibold text-primary-700" data-testid="visita-sdg">{r.stato === 'accettato' && !r.fascia ? 'Appuntamento (Solo MyCity, negozio da mettere online)' : 'Visita di SDG'}: {scriviVisita(r.visitaIl)}</p>
            )}
            {r.sbloccatoInContanti && (
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <p className="text-xs font-semibold text-olive-800">Pagina sbloccata col {NOMI_FASCE[r.sbloccatoInContanti] ?? r.sbloccatoInContanti} · contanti da ritirare al primo servizio</p>
                <button type="button" disabled={fermando === r.sellerId} onClick={() => ferma(r)} className="rounded-lg border border-secondary-300 px-3 py-1 text-xs font-bold text-secondary-700 disabled:opacity-60">
                  {fermando === r.sellerId ? 'Fermo…' : 'Ferma l’abbonamento'}
                </button>
              </div>
            )}
            {r.sbloccatoInContanti && contantiPerNegozio.get(r.sellerId) && (() => {
              const c = contantiPerNegozio.get(r.sellerId)!;
              const mese = meseDelCanone(c.sbloccatoIl);
              return (
                <p className="text-xs text-ink-700" data-testid="canone-in-contanti">
                  {c.canoneCentesimi !== null ? `Canone ${formatPriceFromCents(c.canoneCentesimi)} al mese · ` : ''}
                  sbloccata dal {formatDate(c.sbloccatoIl)}{mese !== null ? ` · ${mese}° mese` : ''}
                </p>
              );
            })()}
            <p className="text-xs text-ink-600">Scheda del locale da n8n: {r.schedaRicevutaIl ? `ricevuta ${quando(r.schedaRicevutaIl)}` : 'non ancora arrivata (la bozza resta generica)'}</p>
            {r.stato === 'aperto' && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="max-w-full truncate rounded bg-cream-100 px-2 py-1 text-xs">{r.link}</code>
                <button
                  type="button"
                  className="rounded-lg bg-ink-900 px-3 py-1.5 text-xs font-bold text-white"
                  onClick={() => navigator.clipboard.writeText(r.link).then(() => toast.success('Link copiato'), () => toast.error('Non sono riuscito a copiarlo'))}
                >
                  Copia il link
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
