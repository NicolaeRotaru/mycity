'use client';

import { use, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase/client';
import { toast } from 'sonner';
import { AlertTriangle, Trash2 } from 'lucide-react';
import ProductForm, { type ProductInitialValues, type ProductPayload } from '@/components/seller/ProductForm';
import ExternalDataPanel from '@/components/admin/ExternalDataPanel';
import { confirmDialog } from '@/components/ConfirmDialog';
import { LoadingState } from '@/components/ui/LoadingState';
import { friendlyError } from '@/lib/errors';
import { queryKeys } from '@/lib/queries/keys';
import { normalizeCondition, type ProductCondition, type ProductUnit } from '@/lib/products/schema';
import { type ProductVariant } from '@/lib/products/variants';
import { loadProductVariants } from '@/lib/products/persistVariants';
import type { ExternalData } from '@/lib/products/externalSyncShared';

const FORMA_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Category = { id: string; name: string; slug: string; parent_id: string | null; richiede_dichiarazioni_alimentari?: boolean | null };

export default function AdminEditProductPage(props: { params: Promise<{ id: string }> }) {
  const { id } = use(props.params);
  const router = useRouter();
  const qc = useQueryClient();
  // 5/11/2026 (S05) — Dopo «la scorta è cambiata» il modulo si rimonta coi dati
  // riletti: la scorta vista all'apertura la tiene il modulo, e senza rimontarlo
  // ogni nuovo «Salva» ridava lo stesso errore finché non si usciva.
  const [versioneModulo, setVersioneModulo] = useState(0);
  // R10-013 — Il modulo, una volta aperto per questo prodotto, resta montato: un caricamento o una
  // rilettura caduta non gli prendono più il posto (e non si portano via quello che si è scritto).
  const [apertoPer, setApertoPer] = useState<string | null>(null);
  // R10-013 — Dopo un 409 la rilettura è caduta: il modulo ha ancora i numeri di prima, e lo si dice
  // finché una rilettura non riesce (allora il modulo riparte dai numeri nuovi, come dopo ogni 409).
  const [conflittoDaRileggere, setConflittoDaRileggere] = useState(false);

  const { data: product, isLoading, error, refetch: rileggiProdotto, isFetching: prodottoInLettura, isFetchedAfterMount: prodottoRiletto, fetchStatus: prodottoFetchStatus, status: statoProdotto } = useQuery({
    queryKey: queryKeys.admin.product(id),
    queryFn: async () => {
      // R22-017 — Un id che non ha la forma di un codice non è un guasto: il prodotto non c'è.
      if (!FORMA_UUID.test(id)) return null;
      const { data, error } = await supabase
        .from('products')
        .select('id, name, description, price, compare_at_price, unit, condition, stock, category_id, images, attributes, tags, express_enabled, seller_id, status, external_source_url, external_marketplace, external_data, external_synced_at')
        .eq('id', id)
        .maybeSingle();
      // R22-017 — Con maybeSingle la riga mancante è «nessun errore, nessuna riga» (non trovato);
      // un errore vero resta un errore e la pagina dice che la lettura non è riuscita.
      if (error) throw error;
      return (data ?? null) as Record<string, unknown> | null;
    },
    // 31/10/2026 — IL MODULO SI APRE SOLO CON LA SCORTA DELLA BANCA DATI.
    // Il modulo tiene la scorta vista all'apertura e la manda accanto a quella
    // nuova: se partisse dalla copia in memoria (letta minuti prima, prima di
    // una vendita) ogni «Salva» direbbe «la scorta e' cambiata», anche dopo
    // aver riaperto il prodotto come chiede il messaggio. Si rilegge sempre,
    // e il modulo aspetta che quella lettura finisca (sotto, prima del modulo).
    refetchOnMount: 'always',
  });

  const { data: variantiLette, error: erroreVarianti, isLoading: variantsLoading, isFetching: varianteInLettura, isFetchedAfterMount: variantiRilette, refetch: rileggiVarianti, fetchStatus: variantiFetchStatus, status: statoVarianti } = useQuery({
    queryKey: [...queryKeys.admin.product(id), 'variants'],
    queryFn: () => loadProductVariants(id),
    // R22-017 — Con un id che non ha la forma di un codice il database risponderebbe con un errore di
    // sintassi e la pagina parlerebbe di taglie: non si legge, la pagina dice «Prodotto non trovato».
    enabled: FORMA_UUID.test(id),
    refetchOnMount: 'always',
  });
  const variants = variantiLette ?? [];

  // R10-012 — Il ripiego `= []` apriva il modulo senza categorie quando la lettura era ferma senza
  // rete (o caduta) e l'elenco non era in memoria: il prodotto sembrava senza categoria, e al Salva
  // gli attributi della sua categoria non si riconoscevano. Senza l'elenco il modulo non si apre.
  const { data: categories = [], isError: categorieNonLette, isLoading: categorieInLettura, isPending: categorieSenzaDati, fetchStatus: categorieFetchStatus, refetch: rileggiCategorie } = useQuery({
    queryKey: queryKeys.categories.form,
    queryFn: async (): Promise<Category[]> => {
      // R03-001 — `*` come nelle pagine del venditore (stessa chiave di memoria): serve l'obbligo alimentare della radice.
      const { data, error } = await supabase.from('categories').select('*').order('name');
      if (error) throw error;
      return (data ?? []) as Category[];
    },
  });

  const update = useMutation({
    mutationFn: async ({
      payload,
      variants: nextVariants,
      scorteViste,
    }: {
      payload: ProductPayload;
      variants: ProductVariant[];
      scorteViste: Record<string, number>;
    }) => {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/admin/products', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          ...(session?.access_token ? { authorization: `Bearer ${session.access_token}` } : {}),
        },
        // 31/10/2026 — con le scorte viste all'apertura: una variante venduta
        // mentre la scheda era aperta non torna in vetrina (la rotta le passa a
        // chi salva le varianti, che riscrive solo quelle cambiate a mano).
        body: JSON.stringify({ id, ...payload, variants: nextVariants, scorteViste }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const errore = new Error(body?.error?.message ?? 'Salvataggio non riuscito') as Error & { conflitto?: boolean };
        errore.conflitto = res.status === 409;
        throw errore;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.admin.products });
      qc.invalidateQueries({ queryKey: queryKeys.admin.product(id) });
      qc.invalidateQueries({ queryKey: queryKeys.products.detail(id) });
      toast.success('Modifiche salvate');
      router.push('/admin/products');
    },
    onError: async (err: unknown) => {
      if ((err as { conflitto?: boolean })?.conflitto) {
        // La chiave del prodotto è anche il prefisso di quella delle varianti: si rileggono tutte e due.
        await qc.invalidateQueries({ queryKey: queryKeys.admin.product(id) });
        // R10-013 — Se la rilettura è caduta il modulo NON riparte (avrebbe gli stessi numeri vecchi) e
        // non si dice «ho riletto»: resta com'è, con l'avviso e «Riprova» sopra.
        const rilettura = [qc.getQueryState(queryKeys.admin.product(id)), qc.getQueryState([...queryKeys.admin.product(id), 'variants'])];
        if (rilettura.some((q) => q?.status === 'error')) {
          setConflittoDaRileggere(true);
          toast.error('Qualcosa è cambiato mentre la scheda era aperta (scorta o varianti), ma non riesco a rileggere il prodotto. Le tue modifiche restano qui: riprova a rileggerlo prima di salvare.', { duration: 10_000 });
          return;
        }
        setConflittoDaRileggere(false);
        setVersioneModulo((v) => v + 1);
        toast.error('Qualcosa è cambiato mentre la scheda era aperta (scorta o varianti): ho riletto il prodotto. Controlla i numeri e salva di nuovo.', { duration: 10_000, id: `prodotto-riletto-${id}` });
        return;
      }
      toast.error(friendlyError(err));
    },
  });

  const removeProduct = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('products').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.admin.products });
      toast.success('Prodotto eliminato');
      router.push('/admin/products');
    },
    onError: (err: unknown) => toast.error(friendlyError(err)),
  });

  // R10-013 — Dopo un 409 con la rilettura caduta, appena una rilettura riesce (col «Riprova» o da sola)
  // il modulo riparte dai numeri nuovi, come dopo ogni 409.
  useEffect(() => {
    if (!conflittoDaRileggere || statoProdotto !== 'success' || statoVarianti !== 'success' || prodottoInLettura || varianteInLettura) return;
    setConflittoDaRileggere(false);
    setVersioneModulo((v) => v + 1);
    toast.error('Ho riletto il prodotto: controlla i numeri e salva di nuovo.', { duration: 10_000, id: `prodotto-riletto-${id}` });
  }, [conflittoDaRileggere, statoProdotto, statoVarianti, prodottoInLettura, varianteInLettura, id]);

  /**
   * R10-013 — SENZA RETE E AL RITORNO DELLA RETE.
   * Senza rete le letture vanno «in pausa»: né in caricamento né cadute. Le taglie mai lette restavano
   * `[]` e il modulo si apriva con 0 taglie (al «Salva» la PATCH le riceveva vuote); un prodotto mai
   * letto diceva «Prodotto non trovato». Adesso la pagina dice che serve la rete e offre «Riprova».
   * E aperta la pagina senza rete (prodotto e taglie in memoria), al ritorno della rete le letture
   * ripartivano e il caricamento prendeva il posto del modulo: il modulo si smontava e le modifiche
   * sparivano. Il caricamento e la pagina d'errore valgono solo finché il modulo non si è aperto; dopo
   * il modulo resta, e una rilettura caduta si dice sopra il modulo, con «Riprova».
   */
  const prodottoInPausa = product === undefined && prodottoFetchStatus === 'paused';
  const taglieInPausa = variantiLette === undefined && variantiFetchStatus === 'paused';
  const giaAperto = apertoPer === id && !!product;
  if (!giaAperto && (isLoading || variantsLoading || (prodottoInLettura && !prodottoRiletto) || (varianteInLettura && !variantiRilette) || categorieInLettura)) return <LoadingState />;
  if (!giaAperto && (categorieNonLette || (categorieSenzaDati && categorieFetchStatus === 'paused')) && categories.length === 0) {
    return (
      <div role="alert" className="bg-rose-50 border border-rose-200 rounded-xl p-6 text-rose-900 max-w-2xl">
        <p className="font-bold mb-1 flex items-center gap-1.5"><AlertTriangle size={16} aria-hidden /> Non riesco a leggere le categorie</p>
        <p className="text-sm mb-3">
          Senza l’elenco delle categorie il prodotto sembrerebbe senza categoria. Non l’ha persa: controlla la connessione e riprova.
        </p>
        <button type="button" onClick={() => { void rileggiCategorie(); }} className="mr-4 text-sm font-semibold text-rose-700 hover:underline">
          Riprova
        </button>
        <Link href="/admin/products" className="text-sm font-semibold text-rose-700 hover:underline">← Torna ai prodotti</Link>
      </div>
    );
  }
  // 31/10/2026 — SENZA LE VARIANTI IL MODULO NON SI APRE. Se la lettura delle
  // taglie cade, `variants` resta [] e il modulo partiva senza taglie: al «Salva»
  // la PATCH le riceveva vuote. Come nella pagina del negozio, si ferma e lo dice.
  if ((!giaAperto && (error || erroreVarianti || prodottoInPausa || taglieInPausa)) || !product) {
    return (
      <div className="bg-rose-50 border border-rose-200 rounded-xl p-6 text-rose-900 max-w-2xl">
        <p className="font-bold mb-1 flex items-center gap-1.5"><AlertTriangle size={16} aria-hidden /> Errore</p>
        <p className="text-sm mb-3">
          {error
            ? 'Non riesco a leggere questo prodotto. Non vuol dire che non esista: vuol dire che non l’ho potuto guardare. Riprova fra un momento.'
            : erroreVarianti
              ? 'Non riesco a leggere le taglie e le varianti di questo prodotto. Ricarica la pagina prima di modificarlo: salvando adesso le varianti andrebbero perse.'
              : prodottoInPausa
                ? 'Senza rete non riesco a leggere questo prodotto: controlla la connessione e riprova.'
                : taglieInPausa
                  ? 'Senza rete non riesco a leggere le taglie e le varianti di questo prodotto: il modulo non si apre senza, perché salvando andrebbero perse. Controlla la connessione e riprova.'
                  : 'Prodotto non trovato'}
        </p>
        {/* R03-007 — Riprova anche quando a cadere sono le varianti: rilegge quelle (e il prodotto, se è caduto lui). */}
        {(error || erroreVarianti || prodottoInPausa || taglieInPausa) && (
          <button type="button" onClick={() => { if (error || prodottoInPausa) void rileggiProdotto(); if (erroreVarianti || taglieInPausa) void rileggiVarianti(); }} className="mr-4 text-sm font-semibold text-rose-700 hover:underline">
            Riprova
          </button>
        )}
        <Link href="/admin/products" className="text-sm font-semibold text-rose-700 hover:underline">← Torna ai prodotti</Link>
      </div>
    );
  }

  if (!giaAperto) setApertoPer(id);

  const attrs = (product.attributes as Record<string, unknown>) ?? {};
  const legacyStato = typeof attrs.stato === 'string' ? attrs.stato : '';
  const initialValues: ProductInitialValues = {
    name: (product.name as string) ?? '',
    description: (product.description as string) ?? '',
    price: (product.price as number) ?? undefined,
    compareAtPrice: (product.compare_at_price as number) ?? undefined,
    unit: ((product.unit as ProductUnit) ?? 'pezzo'),
    condition: ((product.condition as ProductCondition) ?? (normalizeCondition(legacyStato) || null)),
    stock: (product.stock as number | null) ?? null,
    category_id: (product.category_id as string) ?? '',
    images: Array.isArray(product.images) ? (product.images as string[]) : [],
    attributes: attrs,
    tags: Array.isArray(product.tags) ? (product.tags as string[]) : [],
    expressEnabled: (product.express_enabled as boolean | null) ?? null,
    status: (product.status as string) ?? 'available',
    variants,
  };

  const externalSourceUrl = (product.external_source_url as string | null) ?? null;

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <Link href="/admin/products" className="text-sm text-primary-700 hover:underline">← Prodotti</Link>
        <h1 className="text-2xl font-bold mt-1">Modifica prodotto</h1>
      </div>

      {/* R10-013 — Una rilettura caduta col modulo aperto si dice qui sopra: il modulo resta, con quello che si è scritto. */}
      {(conflittoDaRileggere || error || erroreVarianti) && (
        <div role="alert" className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-rose-900">
          <p className="font-bold mb-1 flex items-center gap-1.5"><AlertTriangle size={16} aria-hidden /> Non riesco a rileggere il prodotto</p>
          <p className="text-sm mb-2">
            {conflittoDaRileggere
              ? 'Qualcosa è cambiato mentre la scheda era aperta (scorta o varianti), ma la rilettura non è riuscita: il modulo ha ancora i numeri di prima. Le tue modifiche restano qui: riprova a rileggere prima di salvare.'
              : erroreVarianti && !error
                ? 'Non riesco a rileggere le taglie e le varianti. Il modulo resta com’è, con le tue modifiche: riprova fra un momento.'
                : 'Il modulo resta com’è, con le tue modifiche: riprova fra un momento.'}
          </p>
          <button
            type="button"
            onClick={() => { if (error || conflittoDaRileggere) void rileggiProdotto(); if (erroreVarianti || conflittoDaRileggere) void rileggiVarianti(); }}
            className="text-sm font-semibold text-rose-700 hover:underline"
          >
            Riprova
          </button>
        </div>
      )}

      {externalSourceUrl && (
        <ExternalDataPanel
          productId={id}
          marketplace={(product.external_marketplace as string | null) ?? null}
          sourceUrl={externalSourceUrl}
          syncedAt={(product.external_synced_at as string | null) ?? null}
          external={(product.external_data as ExternalData | null) ?? null}
          onRefreshed={() => qc.invalidateQueries({ queryKey: queryKeys.admin.product(id) })}
        />
      )}

      <ProductForm
        key={versioneModulo}
        mode="edit"
        categories={categories}
        initialValues={initialValues}
        submitting={update.isPending}
        deleting={removeProduct.isPending}
        productId={id}
        onSubmit={(payload, ctx) => update.mutate({ payload, variants: ctx.variants, scorteViste: ctx.scorteViste })}
        onDelete={async () => {
          const ok = await confirmDialog({
            title: 'Eliminare il prodotto?',
            message: `"${product.name as string}" verrà rimosso definitivamente.`,
            confirmLabel: 'Sì, elimina',
            danger: true,
            icon: Trash2,
          });
          if (ok) removeProduct.mutate();
        }}
      />
    </div>
  );
}
