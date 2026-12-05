'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import caricatoreFotoRemote from '@/lib/image-loader';
import { useQuery } from '@tanstack/react-query';
import { Megaphone, Sparkles, TrendingUp } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase/client';
import { formatPrice } from '@/lib/format';
import { dataDellaCampagna } from './data-campagna';
import { statoEffettivoDellaCampagna } from '@/lib/admin/vista-delle-campagne';
import { sizedImage } from '@/lib/image-url';
import { friendlyError } from '@/lib/errors';
import { LoadingState } from '@/components/ui/LoadingState';
import { ErrorState } from '@/components/ui/ErrorState';
import { vistaDaQuery } from '@/lib/vista-query';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import SellerPageTitle from '@/components/seller/SellerPageTitle';
import { apiErrorMessage } from '@/lib/errors';
import { SPONSORIZZATE_ACCESE } from '@/lib/funzioni-al-lancio';
// 184 — `json.error` funziona solo se il server risponde `{error:'testo'}`.
// Le rotte rispondono `{ok:false, error:{code,message}}`: `json.error` era
// un oggetto, quindi falso-y mai e stringa mai, e finiva sempre nel
// messaggio di riserva. Su tre schermate che portano soldi la persona
// leggeva «Errore nel pagamento» invece del motivo vero — che il server
// aveva scritto e mandato. `apiErrorMessage` legge tutte e due le forme.

const PER_WEEK_EUR = 4.99;
const DURATIONS = [1, 2, 4]; // settimane

type Product = { id: string; name: string; price: number | string; images: string[] | null; status: string };
type Campaign = {
  id: string;
  product_id: string | null;
  start_date: string;
  end_date: string;
  status: 'active' | 'paused' | 'ended';
  impressions: number;
  clicks: number;
  product: { name: string | null } | null;
};

export default function SellerPromotePage() {
  const [selected, setSelected] = useState<string | null>(null);
  const [weeks, setWeeks] = useState(1);
  const [paying, setPaying] = useState(false);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('sponsor');
    if (p === 'success') {
      toast.success('Pagamento riuscito! La sponsorizzazione è attiva.');
      window.history.replaceState({}, '', '/seller/promote');
    } else if (p === 'canceled') {
      toast.info('Pagamento annullato.');
      window.history.replaceState({}, '', '/seller/promote');
    }
  }, []);

  const queryProducts = useQuery({
    queryKey: ['seller', 'promote', 'products'],
    queryFn: async (): Promise<Product[]> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Non autenticato');
      const { data, error } = await supabase
        .from('products')
        .select('id, name, price, images, status')
        .eq('seller_id', user.id)
        .eq('status', 'available')
        .order('created_at', { ascending: false });
      // L'errore non si ingoia: senza questa riga la lettura non FALLISCE mai — torna «riuscita»
      // con la lista vuota, e nessun riquadro d'errore potrà mai comparire perché non c'è niente da
      // mostrare. È la forma che «Vicino a te» aveva sul lato cliente: il freno a valle non serve a
      // niente se il guasto non arriva mai fin lì.
      if (error) throw error;
      return (data ?? []) as Product[];
    },
  });
  const products = queryProducts.data ?? [];

  const queryCampagne = useQuery({
    queryKey: ['seller', 'promote', 'campaigns'],
    queryFn: async (): Promise<Campaign[]> => {
      const { data, error } = await supabase
        .from('sponsored_listings')
        .select('id, product_id, start_date, end_date, status, impressions, clicks, product:products!sponsored_listings_product_id_fkey(name)')
        .order('created_at', { ascending: false })
        .limit(20);
      // L'errore non si ingoia: senza questa riga la lettura non FALLISCE mai — torna «riuscita»
      // con la lista vuota, e nessun riquadro d'errore potrà mai comparire perché non c'è niente da
      // mostrare. È la forma che «Vicino a te» aveva sul lato cliente: il freno a valle non serve a
      // niente se il guasto non arriva mai fin lì.
      if (error) throw error;
      return (data ?? []) as unknown as Campaign[];
    },
  });
  // Se questa lettura fallisce, `campaigns.length > 0` è falso e la sezione «Le tue campagne»
  // sparisce in silenzio: il negoziante legge «non ho campagne attive» su una cosa che nessuno è
  // riuscito a guardare. Una sezione che scompare è un'affermazione, non una pagina più pulita.
  const campaigns = queryCampagne.data ?? [];
  const campagneNonLette = queryCampagne.isError;

  const price = weeks * PER_WEEK_EUR;

  // 5/11/2026 — La chiave del tentativo che la rotta aspetta contro il doppio
  // pagamento: una per apertura del modulo, rigenerata dopo ogni esito (come i
  // buoni regalo). Senza, la rotta ripiegava su una finestra di dieci minuti.
  const chiaveTentativo = useRef<string>(crypto.randomUUID());

  const pay = async () => {
    if (!selected) { toast.error('Scegli un prodotto da sponsorizzare'); return; }
    setPaying(true);
    try {
      const res = await fetch('/api/sponsored/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': chiaveTentativo.current },
        body: JSON.stringify({ productId: selected, weeks }),
      });
      const json = await res.json();
      if (!res.ok || !json.url) throw new Error(apiErrorMessage(json, 'Errore nel pagamento'));
      window.location.href = json.url as string;
    } catch (e) {
      // Un tentativo finito è finito: il prossimo è un'altra sponsorizzazione.
      chiaveTentativo.current = crypto.randomUUID();
      toast.error(friendlyError(e));
      setPaying(false);
    }
  };

  // 31/10/2026 — Sponsorizzate sospese al lancio (SPONSORIZZATE_ACCESE, il loro
  // interruttore, separato dall'abbonamento da 50 €): la rotta rifiuta il pagamento,
  // quindi la pagina non lo propone. Dopo tutti gli hook.
  if (!SPONSORIZZATE_ACCESE) {
    return (
      <div>
        <SellerPageTitle eyebrow="Crescita" title="Sponsorizza" sub="Le campagne sponsorizzate non sono attive al lancio." />
        <Card variant="elevated" padding="lg">
          <p className="text-sm text-ink-700">
            Per ora non si paga niente per mettere in evidenza un prodotto: le sponsorizzate sono sospese. Ti avvisiamo noi quando tornano.
          </p>
        </Card>
      </div>
    );
  }

  const vistaqueryProducts = vistaDaQuery(queryProducts);
  if (vistaqueryProducts.mostraScheletro) return <LoadingState />;
  if (vistaqueryProducts.mostraErrore) {
    return (
      <ErrorState
        title="Non sono riuscito a leggere i tuoi prodotti"
        description="La lettura non è riuscita, quindi non so cosa puoi promuovere. Riprova fra un momento."
        onRetry={() => queryProducts.refetch()}
      />
    );
  }

  const selectedProduct = products.find((p) => p.id === selected) ?? null;

  return (
    <div>
      <SellerPageTitle
        eyebrow="Crescita"
        title="Sponsorizza"
        sub="Fai apparire un tuo prodotto nel carosello «In primo piano» della ricerca. 4,99 € / settimana."
      />

      {/* Wizard 2 colonne: a sinistra la scelta, a destra durata + riepilogo */}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[1.5fr_1fr]">
        {/* Selezione prodotto */}
        <Card variant="elevated" padding="lg" className="space-y-4">
          <h2 className="flex items-center gap-2 font-serif text-lg font-bold text-ink-900">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary-100 text-xs font-bold text-primary-700">1</span>
            Scegli il prodotto
          </h2>
          {products.length === 0 ? (
            <p className="text-sm text-ink-500">Non hai prodotti in vendita da sponsorizzare.</p>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {products.map((p) => {
                const img = Array.isArray(p.images) && p.images[0] ? p.images[0] : null;
                const active = selected === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelected(p.id)}
                    aria-pressed={active}
                    className={`overflow-hidden rounded-xl border-2 text-left transition-colors ${
                      active ? 'border-primary-600 ring-2 ring-primary-200' : 'border-cream-300 hover:border-primary-300'
                    }`}
                  >
                    <div className="relative aspect-square bg-cream-100">
                      {img && <Image src={sizedImage(img, 144, { quadrato: true })} alt={p.name} fill sizes="144px" loader={caricatoreFotoRemote} className="object-cover" />}
                      {active && <span className="absolute right-1 top-1 rounded-full bg-primary-600 p-1 text-white"><Sparkles size={12} aria-hidden /></span>}
                    </div>
                    <div className="p-2">
                      <p className="line-clamp-2 text-sm font-semibold text-ink-900">{p.name}</p>
                      <p className="text-sm font-bold text-primary-700">{formatPrice(p.price)}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        {/* Durata + pagamento (sticky su desktop) */}
        <Card variant="elevated" padding="lg" className="space-y-4 lg:sticky lg:top-24">
          <h2 className="flex items-center gap-2 font-serif text-lg font-bold text-ink-900">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary-100 text-xs font-bold text-primary-700">2</span>
            Durata
          </h2>
          <div className="grid grid-cols-3 gap-2">
            {DURATIONS.map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setWeeks(w)}
                aria-pressed={weeks === w}
                className={`rounded-xl border-2 py-3 font-bold transition-colors ${
                  weeks === w ? 'border-primary-600 bg-primary-600 text-white' : 'border-cream-300 bg-white text-ink-900 hover:border-primary-300'
                }`}
              >
                {w} {w === 1 ? 'sett.' : 'sett.'}
                <span className="block text-xs font-semibold opacity-80">{formatPrice(w * PER_WEEK_EUR)}</span>
              </button>
            ))}
          </div>

          <div className="rounded-lg bg-cream-50 px-3 py-2.5 text-sm">
            {selectedProduct ? (
              <p className="text-ink-600">Sponsorizzi <strong className="text-ink-900">{selectedProduct.name}</strong> per {weeks} {weeks === 1 ? 'settimana' : 'settimane'}.</p>
            ) : (
              <p className="text-ink-500">Scegli un prodotto a sinistra per continuare.</p>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-cream-200 pt-3">
            <span className="text-ink-600">Totale</span>
            <span className="font-serif text-2xl font-bold text-ink-900">{formatPrice(price)}</span>
          </div>
          <Button onClick={pay} loading={paying} disabled={!selected} fullWidth size="lg" icon={Megaphone}>
            Sponsorizza e paga {formatPrice(price)}
          </Button>
        </Card>
      </div>

      {/* Campagne */}
      {campagneNonLette && (
        <Card variant="bordered" padding="lg" className="mt-5">
          <p className="text-sm text-ink-600">
            Non sono riuscito a leggere le tue campagne. Non vuol dire che non ne hai: riprova fra un momento.
          </p>
        </Card>
      )}
      {campaigns.length > 0 && (
        <Card variant="elevated" padding="lg" className="mt-5">
          <h2 className="mb-3 flex items-center gap-2 font-serif text-lg font-bold text-ink-900">
            <TrendingUp size={18} className="text-primary-600" aria-hidden /> Le tue campagne
          </h2>
          <div className="divide-y divide-cream-200">
            {campaigns.map((c) => {
              const stato = statoEffettivoDellaCampagna(c);
              return (
              <div key={c.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-ink-900 truncate">{c.product?.name ?? '—'}</p>
                  <p className="text-xs text-ink-500">{dataDellaCampagna(c.start_date)} → {dataDellaCampagna(c.end_date)}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-xs text-ink-500">{c.impressions.toLocaleString('it-IT')} viste · {c.clicks} click</p>
                  <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-bold ${
                    stato === 'active' ? 'bg-olive-100 text-olive-800' : stato === 'paused' ? 'bg-accent-100 text-accent-800' : 'bg-cream-100 text-ink-600'
                  }`}>{stato === 'active' ? 'Attiva' : stato === 'paused' ? 'In pausa' : 'Conclusa'}</span>
                </div>
              </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
