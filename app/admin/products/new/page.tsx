'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase/client';
import { toast } from 'sonner';
import ProductForm, { type ProductInitialValues, type ProductPayload } from '@/components/seller/ProductForm';
import ImportFromUrlBox, { type ImportResult } from '@/components/products/ImportFromUrlBox';
import { Select } from '@/components/ui/Field';
import { ErrorState } from '@/components/ui/ErrorState';
import { friendlyError } from '@/lib/errors';
import { queryKeys } from '@/lib/queries/keys';
import { MYCITY_SELLER_ID } from '@/lib/products/mycitySeller';
import { type ProductVariant } from '@/lib/products/variants';
import { AI_NEGOZI_ACCESA } from '@/lib/funzioni-al-lancio';

type Category = { id: string; name: string; slug: string; parent_id: string | null; richiede_dichiarazioni_alimentari?: boolean | null };
type SellerOption = { id: string; store_name: string | null; offers_express: boolean | null };

export default function AdminNewProductPage() {
  const router = useRouter();
  const qc = useQueryClient();
  // 5/11/2026 (S05) — Si parte senza negozio e lo si sceglie: partendo dal negozio di
  // sistema «MyCity», che c'è solo se è stato lanciato il seed, la tendina mostrava
  // il primo negozio dell'elenco e il modulo ne inviava un altro.
  const [sellerId, setSellerId] = useState<string>('');
  const [imported, setImported] = useState<ImportResult | null>(null);
  const [importNonce, setImportNonce] = useState(0);
  // 3/12/2026 — Arrivando da Admin → Prodotti da inserire (`?negozio=<id>`) il negozio è già scelto e, dopo ogni
  // prodotto, il modulo si svuota per il prossimo invece di tornare all'elenco. Letto dall'indirizzo dopo il primo
  // disegno: useSearchParams chiederebbe un Suspense attorno alla pagina.
  const [daRiempire, setDaRiempire] = useState<string | null>(null);
  const [inseriti, setInseriti] = useState(0);
  useEffect(() => {
    const negozio = new URLSearchParams(window.location.search).get('negozio');
    if (negozio && /^[0-9a-f-]{36}$/i.test(negozio)) {
      setDaRiempire(negozio);
      setSellerId(negozio);
    }
  }, []);

  const { data: categoriesData, isError: categoriesReadError, refetch: refetchCategories } = useQuery({
    queryKey: queryKeys.categories.form,
    queryFn: async (): Promise<Category[]> => {
      // R03-001 — `*` e non i nomi, come nelle pagine del venditore (che riempiono la stessa chiave di memoria):
      // serve `richiede_dichiarazioni_alimentari`, se no sotto una radice con l'obbligo diversa da «Alimentari»
      // il modulo non mostra Allergeni e Ingredienti.
      const { data, error } = await supabase.from('categories').select('*').order('name');
      if (error) throw error;
      return (data ?? []) as Category[];
    },
  });

  const { data: sellersData, isError: sellersReadError, refetch: refetchSellers } = useQuery({
    queryKey: queryKeys.admin.sellersForm,
    queryFn: async (): Promise<SellerOption[]> => {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, store_name, offers_express')
        .eq('role', 'seller')
        .order('store_name');
      if (error) throw error;
      return (data ?? []) as SellerOption[];
    },
  });

  const categories = categoriesData ?? [];
  const sellers = sellersData ?? [];
  // R10-011 — Finché negozi e categorie non sono arrivati (in lettura, in pausa senza rete o
  // caduti) il modulo non si invia: prima restava attivo e «Pubblica» partiva senza negozio o
  // senza categorie. Conta l'avere i dati, non lo stato della lettura: senza rete la lettura è
  // in pausa (né «in caricamento» né «caduta»), e una rilettura in sottofondo che cade con i
  // dati già in mano non deve spegnere un modulo a metà compilazione.
  const sellersError = sellersReadError && !sellersData;
  const categoriesError = categoriesReadError && !categoriesData;
  const datiArrivati = Boolean(sellersData && categoriesData);

  const sellerOffersExpress = useMemo(
    () => Boolean(sellersData?.find((s) => s.id === sellerId)?.offers_express),
    [sellersData, sellerId],
  );

  const initialValues: ProductInitialValues | undefined = useMemo(() => {
    if (!imported) return undefined;
    return {
      name: imported.name,
      description: imported.description,
      price: imported.suggested_price ?? undefined,
      unit: 'pezzo',
      condition: null,
      stock: 1,
      category_id: imported.subcategory_id ?? imported.category_id ?? '',
      images: imported.image_urls,
      attributes: imported.attributes,
      tags: imported.tags,
      expressEnabled: null,
      status: 'available',
    };
  }, [imported]);

  const create = useMutation({
    mutationFn: async ({ payload, variants }: { payload: ProductPayload; variants: ProductVariant[]; intent?: 'publish' | 'draft' | 'save' }) => {
      if (!sellerId) throw new Error('Scegli il negozio di destinazione');
      const { data: { session } } = await supabase.auth.getSession();
      const external = imported
        ? {
            external_source_url: imported.external.source_url,
            external_marketplace: imported.external.marketplace,
            external_data: {
              price: imported.external.price,
              currency: imported.external.currency,
              delivery_min_days: imported.external.delivery_min_days,
              delivery_max_days: imported.external.delivery_max_days,
              delivery_label: imported.external.delivery_label,
              availability: imported.external.availability,
              source_title: imported.external.source_title,
              fetched_at: imported.external.fetched_at,
            },
          }
        : {};
      const res = await fetch('/api/admin/products', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(session?.access_token ? { authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ ...payload, seller_id: sellerId, variants, ...external }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error?.message ?? 'Creazione non riuscita');
      return body.data.id as string;
    },
    onSuccess: (_id, { intent }) => {
      qc.invalidateQueries({ queryKey: queryKeys.admin.products });
      qc.invalidateQueries({ queryKey: queryKeys.admin.stats });
      if (daRiempire) {
        qc.invalidateQueries({ queryKey: ['admin', 'prodotti-da-inserire'] });
        // Una bozza non è in vetrina: si dice com'è e non entra fra gli «inseriti».
        if (intent === 'draft') {
          toast.success('Bozza salvata, non ancora in vetrina: puoi inserire il prossimo');
        } else {
          toast.success('Prodotto inserito nella vetrina: puoi inserire il prossimo');
          setInseriti((n) => n + 1);
        }
        setImported(null);
        setImportNonce((n) => n + 1);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      toast.success('Prodotto creato');
      router.push('/admin/products');
    },
    onError: (err: unknown) => toast.error(friendlyError(err)),
  });

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <Link href={daRiempire ? '/admin/prodotti-da-inserire' : '/admin/products'} className="text-sm text-primary-700 hover:underline">{daRiempire ? '← Prodotti da inserire' : '← Prodotti'}</Link>
        <h1 className="text-2xl font-bold mt-1">Nuovo prodotto</h1>
        <p className="text-sm text-ink-500">
          {daRiempire
            ? `Inserisci i prodotti nella vetrina di ${sellersData?.find((s) => s.id === daRiempire)?.store_name || 'questo negozio'}: dopo ogni prodotto il modulo si svuota per il prossimo.`
            : 'Inserisci un prodotto in un negozio qualsiasi, anche importandolo da un marketplace.'}
        </p>
        {daRiempire && inseriti > 0 && (
          <p role="status" className="mt-1 text-sm font-semibold text-olive-800" data-testid="inseriti-adesso">
            Inseriti adesso: {inseriti}
          </p>
        )}
      </div>

      {/* R20-018 — Se l'elenco dei negozi (o delle categorie) non arriva, lo si dice con
          «Riprova» invece di lasciare una tendina vuota e attiva; se i negozi non ci sono, lo si scrive. */}
      {sellersError || categoriesError ? (
        <ErrorState
          variant="compact"
          title={sellersError ? 'Non riesco a leggere l\'elenco dei negozi' : 'Non riesco a leggere le categorie'}
          description="Non vuol dire che non ce ne siano: la lettura non è andata. Riprova."
          retry={() => Promise.all([sellersError ? refetchSellers() : null, categoriesError ? refetchCategories() : null])}
          supportHref={null}
        />
      ) : null}

      {!sellersError && (
        <div>
          <Select
            label="Negozio di destinazione"
            value={sellerId}
            onChange={(e) => setSellerId(e.target.value)}
            // 3/12 — Arrivando da «Prodotti da inserire» il negozio è fisso: cambiarlo per sbaglio mandava i prodotti a un altro.
            disabled={sellers.length === 0 || Boolean(daRiempire)}
            required
          >
            <option value="" disabled>— scegli il negozio —</option>
            {sellers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.store_name || (s.id === MYCITY_SELLER_ID ? 'MyCity' : s.id.slice(0, 8))}
              </option>
            ))}
          </Select>
          {sellersData && sellersData.length === 0 && (
            <p role="status" className="text-sm text-ink-600 mt-1.5">
              Non c&apos;è ancora nessun negozio: serve almeno un negozio per creare un prodotto.
            </p>
          )}
        </div>
      )}

      {/* 5/11/2026 (S05) — L'importazione da link usa l'AI per i negozi, spenta al
          lancio: la rotta risponde «non configurato». Si mostra solo se è accesa. */}
      {AI_NEGOZI_ACCESA && (
        <ImportFromUrlBox
          sellerId={sellerId}
          onImported={(data) => {
            setImported(data);
            setImportNonce((n) => n + 1);
          }}
        />
      )}

      {!datiArrivati && (
        <p id="modulo-in-attesa" role="status" className="text-sm text-ink-600">
          {sellersError || categoriesError
            ? 'Senza l\'elenco dei negozi e delle categorie il prodotto non si può salvare: premi «Riprova» qui sopra.'
            : 'Sto leggendo negozi e categorie: il prodotto si potrà salvare appena arrivano.'}
        </p>
      )}
      <fieldset disabled={!datiArrivati} aria-describedby={datiArrivati ? undefined : 'modulo-in-attesa'} className="min-w-0 disabled:opacity-70">
        <ProductForm
          key={importNonce}
          mode="create"
          categories={categories}
          initialValues={initialValues}
          submitting={create.isPending}
          sellerOffersExpress={sellerOffersExpress}
          // L'invio finisce quando finisce l'inserimento: fino ad allora il modulo non ne fa
          // partire un altro (l'errore lo dice già `onError` della mutazione). Come il negozio.
          onSubmit={(payload, ctx) => create.mutateAsync({ payload, variants: ctx.variants, intent: ctx.intent }).catch(() => undefined)}
          onDiscard={() => router.push(daRiempire ? '/admin/prodotti-da-inserire' : '/admin/products')}
        />
      </fieldset>
    </div>
  );
}
