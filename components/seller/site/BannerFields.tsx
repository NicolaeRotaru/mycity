'use client';

import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase/client';
import { Input, Textarea, Select } from '@/components/ui/Field';
import type { SiteSection } from '@/lib/store-site';
import { SingleImageUpload } from './ImageUpload';

/**
 * R16-004 — Niente `maxLength` sui campi del banner: il browser tagliava in silenzio titolo,
 * sottotitolo, testo alternativo e testo del pulsante incollati oltre il tetto. Il testo resta intero
 * e, oltre il tetto che lo schema rifiuta al salvataggio (`lib/store-site.ts`, bannerConfig), l'errore
 * lo dice sotto il campo. Si conta come lo schema (`z.string().trim().max(n)`); stessa funzione di
 * `SectionConfigForm.tsx`, che non la esporta.
 */
function sopraIlTetto(valore: string | undefined, max: number): string | undefined {
  const n = (valore ?? '').trim().length;
  return n > max
    ? `Troppo lungo: ${n.toLocaleString('it-IT')} caratteri su ${max.toLocaleString('it-IT')}. Accorcialo, così si salva.`
    : undefined;
}

type BannerSec = Extract<SiteSection, { type: 'banner' }>;
type Cfg = BannerSec['config'];
type Target = NonNullable<Cfg['cta']>['target'];

/** Config del blocco "banner": immagine, testi, overlay e pulsante CTA. */
export default function BannerFields({ section, onChange }: { section: BannerSec; onChange: (s: SiteSection) => void }) {
  const c = section.config;
  const set = (patch: Partial<Cfg>) => onChange({ ...section, config: { ...c, ...patch } });

  const targetKind = c.cta?.target.kind ?? 'none';
  const setTargetKind = (kind: string) => {
    if (kind === 'none') return set({ cta: undefined });
    const target: Target =
      kind === 'external' ? { kind: 'external', url: '' }
      : kind === 'category' ? { kind: 'category', categorySlug: '' }
      : { kind: 'product', productId: '' };
    set({ cta: { label: c.cta?.label || 'Scopri', target } });
  };
  const setTarget = (target: Target) => set({ cta: { label: c.cta?.label || 'Scopri', target } });

  const { data: products = [], isError: prodottiNonLetti, refetch: rileggiProdotti } = useQuery({
    queryKey: ['seller', 'products', 'min'],
    enabled: targetKind === 'product',
    queryFn: async (): Promise<{ id: string; name: string; status: string | null }[]> => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return [];
      const { data, error } = await supabase
        .from('products')
        .select('id, name, status')
        .eq('seller_id', user.id)
        .order('created_at', { ascending: false });
      // Senza questa riga la lettura non FALLISCE mai: torna «riuscita» con la lista vuota, e chi
      // sceglie il prodotto da mettere in banner vede «nessun prodotto» pur avendone quaranta.
      if (error) throw error;
      return (data ?? []) as { id: string; name: string; status: string | null }[];
    },
  });

  const idScelto = c.cta?.target.kind === 'product' ? c.cta.target.productId : '';
  const prodottoSceltoFuori = idScelto ? products.find((p) => p.id === idScelto && p.status !== 'available') : undefined;

  return (
    <div className="space-y-4">
      <div>
        <label className="block text-sm font-medium text-ink-700 mb-1">Immagine</label>
        <SingleImageUpload value={c.imageUrl} onChange={(url) => set({ imageUrl: url })} />
        <p className="mt-1 text-xs text-ink-500">Facoltativa: senza foto il banner esce su fondo pieno, col colore del negozio.</p>
      </div>
      <Input
        label="Titolo"
        value={c.heading ?? ''}
        error={sopraIlTetto(c.heading, 120)}
        onChange={(e) => set({ heading: e.target.value })}
        placeholder="Es. Saldi di stagione"
      />
      <Textarea
        label="Sottotitolo"
        value={c.subheading ?? ''}
        error={sopraIlTetto(c.subheading, 200)}
        rows={2}
        onChange={(e) => set({ subheading: e.target.value })}
        placeholder="Una frase breve di accompagnamento"
      />
      <Input
        label="Testo alternativo della foto"
        value={c.alt ?? ''}
        error={sopraIlTetto(c.alt, 160)}
        onChange={(e) => set({ alt: e.target.value })}
        placeholder="Descrivi la foto per chi non la vede (vuoto = foto solo di sfondo)"
      />
      <Select label="Sfondo del testo" value={c.overlay} onChange={(e) => set({ overlay: e.target.value as Cfg['overlay'] })}>
        <option value="dark">Scuro (testo bianco)</option>
        <option value="light">Chiaro (testo scuro)</option>
        <option value="none">Nessuno</option>
      </Select>

      <div className="border-t border-cream-200 pt-4 space-y-3">
        <Select label="Pulsante (CTA)" value={targetKind} onChange={(e) => setTargetKind(e.target.value)}>
          <option value="none">Nessun pulsante</option>
          <option value="external">Link esterno</option>
          {/* «Categoria» non si sceglie più: apriva la categoria di tutta la città, con i prodotti
              degli altri negozi. Resta solo per un banner già salvato così, finché non si cambia. */}
          {targetKind === 'category' && <option value="category">Categoria</option>}
          <option value="product">Un mio prodotto</option>
        </Select>

        {c.cta && (
          <>
            <Input
              label="Testo del pulsante"
              value={c.cta.label}
              error={sopraIlTetto(c.cta.label, 40)}
              onChange={(e) => set({ cta: { ...c.cta!, label: e.target.value } })}
              placeholder="Es. Scopri"
            />
            {c.cta.target.kind === 'external' && (
              <Input
                label="URL (https://…)"
                value={c.cta.target.url}
                onChange={(e) => setTarget({ kind: 'external', url: e.target.value })}
                placeholder="https://…"
              />
            )}
            {c.cta.target.kind === 'category' && (
              <p role="status" className="text-sm text-ink-600">
                Il pulsante porta alla tua vetrina, con tutti i tuoi prodotti: la scelta per categoria non c&apos;è più. Per un pulsante più preciso scegli «Un mio prodotto».
              </p>
            )}
            {c.cta.target.kind === 'product' && prodottiNonLetti && products.length === 0 && (
              <p role="alert" className="text-sm text-ink-600">
                Non riesco a leggere i tuoi prodotti.{' '}
                <button type="button" onClick={() => { void rileggiProdotti(); }} className="font-semibold text-primary-700 underline">Riprova</button>
              </p>
            )}
            {c.cta.target.kind === 'product' && !(prodottiNonLetti && products.length === 0) && (
              <Select
                label="Prodotto"
                value={c.cta.target.productId}
                onChange={(e) => setTarget({ kind: 'product', productId: e.target.value })}
              >
                <option value="">Seleziona…</option>
                {/* Il cliente apre solo i prodotti in vendita: gli altri non si scelgono. */}
                {products.map((p) => {
                  const inVendita = p.status === 'available';
                  return (
                    <option key={p.id} value={p.id} disabled={!inVendita && !(c.cta?.target.kind === 'product' && p.id === c.cta.target.productId)}>
                      {p.name}{inVendita ? '' : ' (non visibile ai clienti)'}
                    </option>
                  );
                })}
              </Select>
            )}
            {/* 12/11/2026 (R07-023) — un prodotto scelto quando era in vendita e poi messo in bozza:
                prima restava la destinazione senza dire niente, ora il negozio lo sa. */}
            {prodottoSceltoFuori && (
              <p role="status" className="text-sm text-ink-600">
                «{prodottoSceltoFuori.name}» non è in vendita: i clienti non vedono il pulsante finché non lo rimetti in vendita o scegli un altro prodotto.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
