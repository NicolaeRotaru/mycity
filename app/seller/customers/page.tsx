'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Star, Moon, Download } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { formatPrice, formatDate, giorniFa, pluralize } from '@/lib/format';
import { LoadingState } from '@/components/ui/LoadingState';
import { ErrorState } from '@/components/ui/ErrorState';
import { vistaDaQuery } from '@/lib/vista-query';
import SellerPageTitle from '@/components/seller/SellerPageTitle';
import { TETTO_ORDINI_LETTI, avvisoDelTettoOrdini } from '@/lib/guadagni/tetto-ordini';
import { queryKeys } from '@/lib/queries/keys';
import { clientiDagliOrdini, ordineMedio, type OrdineDelCliente } from './clienti';
import { csvDeiClienti, nomeDelFile } from './esporta-clienti';
import { CHIAVE_NOTE_CLIENTI, leggiNoteClienti } from './note-clienti';
import NotaCliente from '@/components/seller/NotaCliente';

/**
 * 4/12/2026 — Le dodici voci europee, «gestione dei clienti»: la lista si scarica per Excel
 * (./esporta-clienti.ts) e ogni cliente può avere una nota del negozio (./note-clienti.ts). Il file
 * prende la lista che si vede, coi filtri e la ricerca: quello che il negoziante guarda è quello che
 * si porta via. Le note compaiono solo quando la loro tabella c'è (migrations/999zq).
 */
function scaricaFile(nome: string, contenuto: string) {
  const blob = new Blob([contenuto], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}


const filters = [
  { key: 'all',      label: 'Tutti' },
  { key: 'vip',      label: 'VIP (5+ ordini)' },
  { key: 'recent',   label: 'Ultimi 30 giorni' },
  { key: 'inactive', label: 'Inattivi 30+ giorni' },
] as const;

export default function SellerCustomersPage() {
  const [filter, setFilter] = useState<typeof filters[number]['key']>('all');
  const [search, setSearch] = useState('');

  const queryCustomers = useQuery({
    queryKey: queryKeys.seller.customers,
    queryFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Non autenticato');

      const { data: orders, error: ordersError } = await supabase
        .from('orders')
        .select(`
          id, user_id, total_price, created_at, delivery_full_name,
          delivery_status, payment_status, refunded_amount_cents, wallet_applied_cents
        `)
        .eq('seller_id', user.id)
        // #90 — Un tetto esplicito. Queste pagine leggevano la tabella intera:
        // finche' gli ordini sono cento non si nota, il giorno che sono
        // diecimila la pagina non si apre piu' — cioe' proprio quando serve.
        // Il tetto e' dichiarato qui e mostrato a chi guarda, invece di essere
        // il limite implicito di mille righe di PostgREST, che taglia in
        // silenzio e fa sembrare veri dei numeri che non lo sono.
        .order('created_at', { ascending: false })
          .limit(TETTO_ORDINI_LETTI);
      // Con l'errore ingoiato la pagina Clienti dice «nessun cliente» a chi ne ha trecento: la
      // lettura non fallisce mai, torna «riuscita» con la lista vuota, e React Query non riprova
      // perché una lettura riuscita non si riprova.
      if (ordersError) throw ordersError;

      // 31/10/2026 — Il nome di consegna sta sull'ordine, che il negozio legge già (dopo la 161
      // il negozio non legge più il profilo del cliente). Il conto sta in ./clienti.ts.
      return {
        clienti: clientiDagliOrdini((orders ?? []) as unknown as OrdineDelCliente[]),
        // 5/11/2026 — quanti ordini sono stati letti: se tocca il tetto, la pagina lo dice.
        ordiniLetti: (orders ?? []).length,
      };
    },
  });
  // Le note non fermano la pagina: se non si leggono, la lista resta e le note non compaiono.
  const queryNote = useQuery({ queryKey: CHIAVE_NOTE_CLIENTI, queryFn: leggiNoteClienti, retry: false });
  const noteDisponibili = queryNote.data?.disponibili === true;
  const note = queryNote.data?.note ?? {};
  // Se la lettura delle note cade, `note` resta vuoto: il file per Excel uscirebbe con la colonna Note
  // vuota come se nessun cliente avesse una nota. Il negoziante deve saperlo prima di scaricarlo.
  const noteNonLette = queryNote.isError;
  const customers = queryCustomers.data?.clienti ?? [];
  const avvisoTetto = avvisoDelTettoOrdini(queryCustomers.data?.ordiniLetti ?? 0);

  const filtered = customers.filter((c) => {
    if (search) {
      const s = search.toLowerCase();
      if (!c.fullName?.toLowerCase().includes(s)) return false;
    }
    const daysAgo = (date: string) => (Date.now() - new Date(date).getTime()) / 86400000;
    if (filter === 'vip') return c.ordersCount >= 5;
    if (filter === 'recent') return daysAgo(c.lastOrderAt) <= 30;
    if (filter === 'inactive') return daysAgo(c.lastOrderAt) > 30;
    return true;
  });

  const totalRevenue = customers.reduce((s, c) => s + c.totalSpent, 0);
  const avgOrderValue = ordineMedio(customers);

  const vistaqueryCustomers = vistaDaQuery(queryCustomers);
  if (vistaqueryCustomers.mostraScheletro) return <LoadingState />;
  if (vistaqueryCustomers.mostraErrore) {
    return (
      <ErrorState
        title="Non sono riuscito a leggere i tuoi clienti"
        description="La lettura non è riuscita, quindi non so quanti clienti hai. Non vuol dire che non ne hai: riprova fra un momento."
        onRetry={() => queryCustomers.refetch()}
      />
    );
  }

  return (
    <div className="space-y-6 pb-36 md:pb-0">
      <SellerPageTitle
        eyebrow="Relazioni"
        title="Clienti"
        sub={`${pluralize(customers.length, 'cliente', 'clienti')} in tutto · ${formatPrice(totalRevenue)} spesi dai clienti`}
        className="mb-0"
      />
      {avvisoTetto && <p role="note" className="text-xs text-ink-500">{avvisoTetto}</p>}

      <div className="grid grid-cols-3 gap-3">
        <div className="bg-white border border-cream-300 rounded-xl p-4 text-center">
          <p className="text-2xl font-bold font-serif text-primary-700">{customers.length}</p>
          <p className="text-xs text-ink-500 uppercase tracking-wide">Totali</p>
        </div>
        <div className="bg-white border border-cream-300 rounded-xl p-4 text-center">
          <p className="text-2xl font-bold font-serif text-accent-600">
            {customers.filter((c) => c.ordersCount >= 5).length}
          </p>
          <p className="text-xs text-ink-500 uppercase tracking-wide">VIP</p>
        </div>
        <div className="bg-white border border-cream-300 rounded-xl p-4 text-center">
          <p className="text-2xl font-bold font-serif text-olive-600">{formatPrice(avgOrderValue)}</p>
          <p className="text-xs text-ink-500 uppercase tracking-wide">Ordine medio</p>
        </div>
      </div>

      <div className="flex gap-2 flex-wrap text-sm">
        {filters.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            aria-pressed={filter === f.key}
            className={`px-3 py-1.5 min-h-11 md:min-h-0 rounded-full font-semibold transition-colors ${
              filter === f.key ? 'bg-primary-700 text-white' : 'bg-cream-100 text-ink-600 hover:bg-cream-200'
            }`}
          >
            {f.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => scaricaFile(nomeDelFile(), csvDeiClienti(filtered, note))}
          disabled={filtered.length === 0}
          data-testid="scarica-clienti"
          className="inline-flex items-center gap-1 px-3 py-1.5 min-h-11 md:min-h-0 rounded-full font-semibold bg-white border border-cream-300 text-ink-700 hover:bg-cream-100 disabled:opacity-50"
        >
          <Download size={14} aria-hidden /> Scarica per Excel ({filtered.length})
        </button>
        {noteNonLette && (
          <p role="alert" data-testid="note-non-lette" className="basis-full text-xs text-secondary-700">
            Non sono riuscito a leggere le tue note sui clienti: il file per Excel esce con la colonna Note vuota, ma non vuol dire che non ne hai.{' '}
            <button type="button" onClick={() => queryNote.refetch()} className="font-semibold underline">Riprova a leggerle</button>
          </p>
        )}
        <input
          type="search"
          placeholder="Cerca nome…"
          aria-label="Cerca un cliente per nome"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="ml-auto border border-cream-300 rounded-lg px-3 py-1.5 min-h-11 md:min-h-0 text-sm flex-1 sm:flex-none sm:w-56"
        />
      </div>

      {/* R16-006 — Sul telefono una scheda per cliente: spesa, ultimo ordine e targhetta si vedono senza trascinare. */}
      <ul data-testid="clienti-schede" className="md:hidden space-y-3">
        {filtered.length === 0 ? (
          <li className="bg-white border border-cream-300 rounded-xl p-8 text-center text-ink-400">Nessun cliente</li>
        ) : (
          filtered.map((c) => {
            const daysAgo = Math.floor((Date.now() - new Date(c.lastOrderAt).getTime()) / 86400000);
            const isVip = c.ordersCount >= 5;
            const isInactive = daysAgo > 30;
            return (
              <li key={c.userId} className="bg-white border border-cream-300 rounded-xl p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold text-ink-900">{c.fullName ?? 'Cliente'}</p>
                  <div className="flex flex-wrap justify-end gap-1">
                    {isVip && <span className="inline-flex items-center gap-1 bg-accent-100 text-accent-700 text-xs font-semibold px-2 py-0.5 rounded-full"><Star size={12} className="text-accent-500" aria-hidden /> VIP</span>}
                    {isInactive && <span className="inline-flex items-center gap-1 bg-secondary-100 text-secondary-700 text-xs font-semibold px-2 py-0.5 rounded-full"><Moon size={12} className="text-secondary-500" aria-hidden /> Inattivo</span>}
                    {!isInactive && !isVip && <span className="bg-olive-100 text-olive-700 text-xs font-semibold px-2 py-0.5 rounded-full">Attivo</span>}
                  </div>
                </div>
                <p className="text-sm text-ink-600">
                  <span className="font-bold">{c.ordersCount}</span> {c.ordersCount === 1 ? 'ordine' : 'ordini'} · speso{' '}
                  <span className="font-semibold text-olive-700">{formatPrice(c.totalSpent)}</span>
                </p>
                <p className="text-xs text-ink-500">Ultimo ordine: {formatDate(c.lastOrderAt)} ({giorniFa(daysAgo)})</p>
                {noteDisponibili && <NotaCliente clienteId={c.userId} nota={note[c.userId] ?? ''} nome={c.fullName ?? 'Cliente'} />}
              </li>
            );
          })
        )}
      </ul>

      <div className="hidden md:block bg-white border border-cream-300 rounded-xl overflow-hidden overflow-x-auto">
        <table className="hidden md:table w-full text-sm min-w-[700px]">
          <thead className="bg-cream-50 border-b border-cream-200 text-xs uppercase tracking-wide text-ink-500">
            <tr>
              <th className="p-3 text-left">Cliente</th>
              <th className="p-3 text-right">Ordini</th>
              <th className="p-3 text-right">Totale speso</th>
              <th className="p-3 text-left">Ultimo ordine</th>
              <th className="p-3 text-left">Tag</th>
              {noteDisponibili && <th className="p-3 text-left">Nota</th>}
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr><td colSpan={noteDisponibili ? 6 : 5} className="p-8 text-center text-ink-400">Nessun cliente</td></tr>
            ) : (
              filtered.map((c) => {
                const daysAgo = Math.floor((Date.now() - new Date(c.lastOrderAt).getTime()) / 86400000);
                const isVip = c.ordersCount >= 5;
                const isInactive = daysAgo > 30;
                return (
                  <tr key={c.userId} className="border-t border-cream-200 hover:bg-cream-50">
                    <td className="p-3">
                      <p className="font-semibold text-ink-900">{c.fullName ?? 'Cliente'}</p>
                    </td>
                    <td className="p-3 text-right font-bold">{c.ordersCount}</td>
                    <td className="p-3 text-right font-semibold text-olive-700">{formatPrice(c.totalSpent)}</td>
                    <td className="p-3 text-ink-600 whitespace-nowrap">
                      {formatDate(c.lastOrderAt)}
                      <p className="text-xs text-ink-400">{giorniFa(daysAgo)}</p>
                    </td>
                    <td className="p-3">
                      <div className="flex flex-wrap gap-1">
                        {isVip && <span className="inline-flex items-center gap-1 bg-accent-100 text-accent-700 text-xs font-semibold px-2 py-0.5 rounded-full"><Star size={12} className="text-accent-500" aria-hidden /> VIP</span>}
                        {isInactive && <span className="inline-flex items-center gap-1 bg-secondary-100 text-secondary-700 text-xs font-semibold px-2 py-0.5 rounded-full"><Moon size={12} className="text-secondary-500" aria-hidden /> Inattivo</span>}
                        {!isInactive && !isVip && <span className="bg-olive-100 text-olive-700 text-xs font-semibold px-2 py-0.5 rounded-full">Attivo</span>}
                      </div>
                    </td>
                    {noteDisponibili && (
                      <td className="p-3 align-top max-w-64">
                        <NotaCliente clienteId={c.userId} nota={note[c.userId] ?? ''} nome={c.fullName ?? 'Cliente'} />
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* 6/9/2026 — Il promemoria va dove nasce la tentazione. Questa e' la
          schermata in cui il negoziante vede nome e storico dei suoi clienti,
          e il riquadro qui sopra lo invita a mandare offerte: l'impegno che ha
          accettato sta al punto 9 delle condizioni, e finora non era scritto
          da nessuna parte che lui potesse leggere. Il riquadro «i VIP valgono
          4× di più, manda loro un'offerta» è stato tolto: il numero era
          inventato e l'offerta non si può mandare da qui. */}
      <p className="text-xs text-ink-500">
        Questi nomi ti arrivano per gestire gli ordini: puoi usarli per preparare,
        consegnare e assistere chi ha comprato da te. Per mandare pubblicità serve il
        consenso di quella persona, raccolto da te. Vale anche per la lista che scarichi.{' '}
        <Link href="/terms#venditori" className="underline inline-flex items-center min-h-11 md:min-h-0">Punto 9 delle condizioni</Link>.
      </p>
    </div>
  );
}
