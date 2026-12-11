'use client';

import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase/client';
import { friendlyError } from '@/lib/errors';
import { queryKeys } from '@/lib/queries/keys';
import { Button } from '@/components/ui/Button';
import { Input, Select, Textarea } from '@/components/ui/Field';
import { formatPrice } from '@/lib/format';
import { AdminPageTitle, AdminSectionLabel } from '@/components/admin/AdminUI';
import { DROP_DEL_GIORNO_ACCESO } from '@/lib/funzioni-al-lancio';
import { giornoPiacenza } from '@/lib/tempo-piacenza';
import { ErrorState } from '@/components/ui/ErrorState';

/**
 * Admin: Drop del giorno. La tabella daily_drops esisteva senza interfaccia: qui
 * l'admin crea/modifica/elimina l'offerta del giorno. Lettura via SELECT pubblica;
 * scrittura via /api/admin/daily-drops (service-role).
 */

type Product = { id: string; name: string; price: number };
type Drop = {
  id: string; drop_date: string; discount_percent: number; original_price: number;
  drop_price: number; headline: string | null; product: { id: string; name: string } | null;
};

// 12/11/2026 (R07-017) — il giorno di Piacenza, non di Greenwich: fra mezzanotte e
// l'una-due di notte la data minima e l'elenco dei drop erano ancora su ieri.
const todayIso = () => giornoPiacenza();

async function authedFetch(url: string, method: string, body: unknown) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok) throw new Error(json?.error?.message ?? 'Errore');
  return json;
}

export default function AdminDailyDropsPage() {
  const qc = useQueryClient();

  const [productId, setProductId] = useState('');
  const [dropDate, setDropDate] = useState(todayIso());
  const [discountPct, setDiscountPct] = useState(20);
  const [headline, setHeadline] = useState('');

  const { data: elencoProdotti, isError: prodottiCaduti, refetch: rileggiProdotti } = useQuery({
    queryKey: ['admin', 'drop-products'],
    queryFn: async (): Promise<{ prodotti: Product[]; totale: number }> => {
      const { data, error, count } = await supabase
        .from('products')
        .select('id, name, price', { count: 'exact' })
        .eq('status', 'available')
        .order('name')
        .limit(500);
      if (error) throw error;
      const prodotti = (data ?? []) as Product[];
      return { prodotti, totale: typeof count === 'number' ? count : prodotti.length };
    },
  });
  const products = useMemo(() => elencoProdotti?.prodotti ?? [], [elencoProdotti]);
  // R01-009 — la tendina ne mostra al massimo 500: se ce ne sono di più, lo si dice.
  const prodottiNascosti = (elencoProdotti?.totale ?? 0) > products.length;

  const { data: drops = [], isError: dropsCaduti, refetch: rileggiDrops } = useQuery({
    queryKey: queryKeys.admin.dailyDrops,
    queryFn: async (): Promise<Drop[]> => {
      const { data, error } = await supabase
        .from('daily_drops')
        .select('id, drop_date, discount_percent, original_price, drop_price, headline, product:products(id, name)')
        .gte('drop_date', todayIso())
        .order('drop_date');
      if (error) throw error;
      return (data ?? []) as unknown as Drop[];
    },
  });

  const selected = useMemo(() => products.find((p) => p.id === productId), [products, productId]);
  const originalPrice = selected ? Number(selected.price) : 0;
  const dropPrice = originalPrice > 0 ? Number((originalPrice * (1 - discountPct / 100)).toFixed(2)) : 0;

  const save = useMutation({
    mutationFn: async () => {
      if (!productId) throw new Error('Seleziona un prodotto');
      if (originalPrice <= 0) throw new Error('Il prodotto non ha un prezzo valido');
      // Un drop per giorno: se ce n'è già uno, si chiede prima di sostituirlo.
      const gia = drops.find((x) => x.drop_date === dropDate);
      if (gia && !window.confirm(`Per questo giorno c'è già «${gia.product?.name ?? 'un drop'}». Sostituirlo?`)) return false;
      await authedFetch('/api/admin/daily-drops', 'POST', {
        sovrascrivi: Boolean(gia),
        product_id: productId,
        drop_date: dropDate,
        discount_percent: discountPct,
        original_price: originalPrice,
        drop_price: dropPrice,
        headline: headline.trim(),
      });
      return true;
    },
    onSuccess: (salvato) => {
      if (!salvato) return;
      toast.success('Drop salvato!');
      qc.invalidateQueries({ queryKey: queryKeys.admin.dailyDrops });
      qc.invalidateQueries({ queryKey: queryKeys.home.dailyDrop(dropDate) });
    },
    onError: (e: unknown) => toast.error(friendlyError(e)),
  });

  const remove = useMutation({
    mutationFn: async (date: string) => { await authedFetch('/api/admin/daily-drops', 'DELETE', { drop_date: date }); },
    onSuccess: (_d, date) => {
      toast.success('Drop eliminato');
      qc.invalidateQueries({ queryKey: queryKeys.admin.dailyDrops });
      qc.invalidateQueries({ queryKey: queryKeys.home.dailyDrop(date) });
    },
    onError: (e: unknown) => toast.error(friendlyError(e)),
  });

  return (
    <div className="space-y-8">
      <AdminPageTitle
        eyebrow="Marketing"
        title="Daily drops"
        sub={DROP_DEL_GIORNO_ACCESO
          ? "Offerte lampo a tempo limitato mostrate in home (un drop per data). Si auto-nasconde se per oggi non c'è nulla."
          : 'Offerte lampo a tempo limitato (un drop per data). Spente al lancio: la home non le mostra.'}
      />

      {!DROP_DEL_GIORNO_ACCESO && (
        <p id="drop-spento" role="note" className="text-sm text-ink-700 bg-cream-50 border border-cream-300 rounded-lg p-3">
          Il Drop del giorno è spento al lancio: la home non lo mostra e la cassa non applicherebbe il prezzo scontato.
        </p>
      )}

      <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="bg-white border border-cream-300 rounded-xl p-6 space-y-4">
        {/* R20-008 — Anche i prodotti: una lettura caduta non è un elenco vuoto da cui scegliere. */}
        {prodottiCaduti && (
          <ErrorState
            variant="compact"
            title="Non riesco a leggere i prodotti"
            description="L'elenco è vuoto perché la lettura non è riuscita, non perché non ce ne siano: riprova."
            retry={() => { void rileggiProdotti(); }}
          />
        )}
        <fieldset disabled={!DROP_DEL_GIORNO_ACCESO} aria-describedby={DROP_DEL_GIORNO_ACCESO ? undefined : 'drop-spento'} className="space-y-4 disabled:opacity-70">
        <Select label="Prodotto" value={productId} aria-describedby={prodottiNascosti ? 'drop-prodotti-tagliati' : undefined} onChange={(e) => setProductId(e.target.value)}>
          <option value="">— Seleziona —</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>{p.name} · {formatPrice(Number(p.price))}</option>
          ))}
        </Select>
        {prodottiNascosti && (
          <p id="drop-prodotti-tagliati" role="note" className="text-xs text-ink-700">
            La tendina mostra {products.length} prodotti su {elencoProdotti?.totale}, in ordine alfabetico: ce ne sono altri che qui non compaiono.
          </p>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Input label="Data" type="date" value={dropDate} min={todayIso()} onChange={(e) => setDropDate(e.target.value)} />
          <Input label="Sconto (%)" type="number" min={5} max={70} value={discountPct} onChange={(e) => setDiscountPct(Number(e.target.value) || 0)} />
        </div>

        {selected && (
          <div className="rounded-lg bg-cream-50 border border-cream-200 px-4 py-3 text-sm text-ink-700">
            Prezzo pieno <strong>{formatPrice(originalPrice)}</strong> → prezzo drop{' '}
            <strong className="text-primary-700">{formatPrice(dropPrice)}</strong> (-{discountPct}%)
          </div>
        )}

        <Textarea label="Headline (opzionale)" value={headline} rows={2} maxLength={200} onChange={(e) => setHeadline(e.target.value)} placeholder="Es: La salumeria che riscopre i sapori dimenticati" />

        <Button type="submit" loading={save.isPending} disabled={!DROP_DEL_GIORNO_ACCESO} aria-describedby={DROP_DEL_GIORNO_ACCESO ? undefined : 'drop-spento'}>Salva drop</Button>
        </fieldset>
      </form>

      <section>
        <AdminSectionLabel icon={Zap}>Drop programmati</AdminSectionLabel>
        {!DROP_DEL_GIORNO_ACCESO && drops.length > 0 && (
          <p className="text-xs text-ink-500 mb-2">Salvati ma non usciranno in home finché il Drop del giorno resta spento.</p>
        )}
        {/* 12/11/2026 (R07-017) — una lettura caduta non è «nessun drop». */}
        {dropsCaduti ? (
          <ErrorState
            title="Non riesco a leggere i drop programmati"
            description="Non vuol dire che non ce ne siano: riprova."
            retry={() => { void rileggiDrops(); }}
          />
        ) : drops.length === 0 ? (
          <p className="text-sm text-ink-500">Nessun drop per oggi o per i prossimi giorni.</p>
        ) : (
          <ul className="space-y-2">
            {drops.map((d) => (
              <li key={d.id} className="bg-white border border-cream-200 rounded-lg p-3 flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-ink-900 text-sm truncate">
                    {new Date(d.drop_date).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' })} · {d.product?.name ?? '—'}
                  </p>
                  <p className="text-xs text-ink-500">
                    {formatPrice(Number(d.drop_price))} (-{d.discount_percent}%){d.headline ? ` · ${d.headline}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => { if (window.confirm('Eliminare questo drop?')) remove.mutate(d.drop_date); }}
                  aria-label="Elimina drop"
                  className="p-2 text-ink-400 hover:text-secondary-600"
                >
                  <Trash2 size={16} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
