'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import SellerPageTitle from '@/components/seller/SellerPageTitle';
import ProductImagesField from '@/components/seller/ProductImagesField';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Field';
import { LoadingState } from '@/components/ui/LoadingState';
import { ErrorState } from '@/components/ui/ErrorState';
import { comeStaLaScheda, FOTO_MASSIME, FotoDelNegozio, NOME_BREVE_MAX, type StatoScheda } from '@/lib/products/schede-dalle-foto';
import { UNIT_OPTIONS, type ProductUnit } from '@/lib/products/schema';

/**
 * MANDA LE FOTO — 9/12/2026 (lib/products/schede-dalle-foto.ts).
 *
 * Il negozio carica le foto di un prodotto, scrive come si chiama, quanto costa e quanti pezzi ha, e preme «Manda le
 * foto». Il prodotto nasce in bozza (i clienti non lo vedono); la scheda (nome curato, descrizione, categoria) la
 * scriviamo noi e la controlla Nicola. Al suo «sì», se il prodotto è completo e il controllo della scheda non trova
 * niente, va in vendita da solo; se no resta bozza, e l'avviso dice al negozio cosa completare (allergeni e
 * ingredienti li scrive sempre lui).
 */

type Scheda = {
  id: string;
  productId: string;
  stato: StatoScheda;
  creataIl: string;
  nome: string;
  copertina: string | null;
  /** Lo stato del prodotto (products.status): null se il prodotto non si legge più. */
  statoProdotto: string | null;
};

const CHIAVE = ['seller', 'schede-dalle-foto'] as const;

const ID_NOME = 'dalle-foto-nome';
const ID_PREZZO = 'dalle-foto-prezzo';
const ID_PEZZI = 'dalle-foto-pezzi';

/** Porta la pagina e il cursore sul primo campo sbagliato, nell'ordine in cui si vedono. */
function vaiAlPrimoErrore(errori: { foto?: string; nome?: string; prezzo?: string; pezzi?: string }) {
  if (typeof document === 'undefined') return;
  const bersaglio = errori.foto
    ? (document.querySelector('#image-dropzone button, #image-dropzone input') as HTMLElement | null)
    : errori.nome
      ? document.getElementById(ID_NOME)
      : errori.prezzo
        ? document.getElementById(ID_PREZZO)
        : errori.pezzi
          ? document.getElementById(ID_PEZZI)
          : null;
  const contenitore = errori.foto ? document.getElementById('image-dropzone') : bersaglio;
  contenitore?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  bersaglio?.focus({ preventScroll: true });
}

async function leggi(): Promise<{ attiva: boolean; schede: Scheda[] }> {
  const r = await fetch('/api/seller/schede-dalle-foto', { cache: 'no-store' });
  const corpo = (await r.json().catch(() => null)) as
    | { ok?: boolean; data?: { attiva: boolean; schede: Scheda[] }; error?: { message?: string } }
    | null;
  if (!r.ok || !corpo?.ok || !corpo.data) throw new Error(corpo?.error?.message ?? 'Lettura non riuscita');
  return corpo.data;
}

export default function MandaLeFotoPage() {
  const client = useQueryClient();
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: CHIAVE, queryFn: leggi });
  const [foto, setFoto] = useState<string[]>([]);
  const [nome, setNome] = useState('');
  const [prezzo, setPrezzo] = useState('');
  const [unita, setUnita] = useState<ProductUnit>('pezzo');
  // Parte da 1 come il modulo normale: senza pezzi il prodotto andrebbe in vetrina «Esaurito» (collaudo del 9/12 sera).
  const [pezzi, setPezzi] = useState('1');
  const [carico, setCarico] = useState(false);
  const [mando, setMando] = useState(false);
  const [errori, setErrori] = useState<{ foto?: string; nome?: string; prezzo?: string; pezzi?: string }>({});

  async function manda(e: React.FormEvent) {
    e.preventDefault();
    const letto = FotoDelNegozio.safeParse({ nome, prezzo, unita, foto, pezzi });
    if (!letto.success) {
      const nuovi: typeof errori = {};
      for (const problema of letto.error.issues) {
        const campo = problema.path[0] as keyof typeof errori;
        if (!nuovi[campo]) nuovi[campo] = problema.message;
      }
      setErrori(nuovi);
      vaiAlPrimoErrore(nuovi);
      return;
    }
    setErrori({});
    setMando(true);
    try {
      const r = await fetch('/api/seller/schede-dalle-foto', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(letto.data),
      });
      const corpo = (await r.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } } | null;
      if (!r.ok || !corpo?.ok) throw new Error(corpo?.error?.message ?? 'Invio non riuscito. Riprova.');
      toast.success('Foto mandate. Quando la scheda è pronta, o se non riusciamo a scriverla, ti arriva un avviso nella campanella.');
      setFoto([]);
      setNome('');
      setPrezzo('');
      setUnita('pezzo');
      setPezzi('1');
      await client.invalidateQueries({ queryKey: CHIAVE });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Invio non riuscito. Riprova.');
    } finally {
      setMando(false);
    }
  }

  return (
    <div className="max-w-2xl space-y-6">
      <SellerPageTitle
        eyebrow="Catalogo"
        title="Manda le foto"
        sub="Fai le foto al prodotto, scrivi come si chiama, quanto costa e quanti pezzi hai. La scheda la scriviamo noi e la controlla MyCity: se è completa, va in vendita da sola."
        className="mb-0"
      />

      {isLoading ? (
        <LoadingState />
      ) : isError ? (
        <ErrorState
          variant="compact"
          title="Non riesco a leggere le tue schede"
          description="Riprova fra un momento. Intanto puoi aggiungere il prodotto dal modulo completo."
          retry={() => refetch()}
          backHref="/seller/products/new"
          backLabel="Aggiungi dal modulo"
          supportHref={null}
        />
      ) : !data?.attiva ? (
        <div className="rounded-xl border border-cream-200 bg-cream-50 p-5 text-sm text-ink-700">
          <p className="font-semibold text-ink-900">Questa funzione si accende a breve.</p>
          <p className="mt-1">
            Per ora puoi aggiungere il prodotto dal{' '}
            <Link href="/seller/products/new" className="font-semibold text-primary-700 underline">modulo completo</Link>.
          </p>
        </div>
      ) : (
        <>
          <form onSubmit={manda} noValidate className="space-y-5 rounded-2xl border border-cream-200 bg-white p-5">
            <ProductImagesField
              value={foto}
              onChange={(nuove) => {
                setFoto(nuove);
                if (errori.foto && nuove.length > 0) setErrori((v) => ({ ...v, foto: undefined }));
              }}
              error={errori.foto ?? null}
              onUploadingChange={setCarico}
              onUploadSuccess={() => setErrori((e) => ({ ...e, foto: undefined }))}
              label={<>Foto del prodotto <span className="font-normal text-ink-400">— almeno 1, meglio 3 (al massimo {FOTO_MASSIME})</span></>}
              dropzoneHint="Trascina qui le foto o clicca per sceglierle"
              hint="Fotografa anche l'etichetta, se c'è: ci aiuta a scrivere la scheda giusta."
              maxFiles={FOTO_MASSIME}
              showCoverBadge
              sfondoBiancoAcceso={false}
            />
            <Input
              id={ID_NOME}
              label="Come si chiama"
              value={nome}
              onChange={(e) => {
                setNome(e.target.value);
                if (errori.nome) setErrori((v) => ({ ...v, nome: undefined }));
              }}
              placeholder="Es. Torta di mele"
              maxLength={NOME_BREVE_MAX}
              hint="Basta una parola o due: il nome completo lo scriviamo noi."
              error={errori.nome}
            />
            <Input
              id={ID_PREZZO}
              label="Prezzo (€)"
              type="text"
              inputMode="decimal"
              value={prezzo}
              onChange={(e) => {
                setPrezzo(e.target.value);
                if (errori.prezzo) setErrori((v) => ({ ...v, prezzo: undefined }));
              }}
              placeholder="Es. 3,50"
              hint="Il prezzo lo decidi tu: noi non lo cambiamo."
              error={errori.prezzo}
            />
            <Select
              label="Il prezzo è per"
              value={unita}
              onChange={(e) => setUnita(e.target.value as ProductUnit)}
              hint="Un pezzo, un chilo, una confezione: lo scegli tu insieme al prezzo."
            >
              {UNIT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </Select>
            <Input
              id={ID_PEZZI}
              label="Quanti pezzi hai"
              type="number"
              inputMode="numeric"
              min={0}
              value={pezzi}
              onChange={(e) => {
                setPezzi(e.target.value);
                if (errori.pezzi) setErrori((v) => ({ ...v, pezzi: undefined }));
              }}
              hint="Quanti ne puoi vendere adesso. Lo cambi quando vuoi dal tuo pannello."
              error={errori.pezzi}
            />
            <Button type="submit" loading={mando} disabled={mando || carico} fullWidth size="lg">
              Manda le foto
            </Button>
            <p className="text-xs text-ink-500">
              Quando la scheda è approvata, se è completa il prodotto va in vendita da solo e ti arriva un avviso. Puoi
              cambiarla o toglierla dalla vendita quando vuoi. Allergeni e ingredienti li scrivi tu, perché sono una tua
              dichiarazione: finché mancano, un alimento resta in bozza.
            </p>
          </form>

          <section aria-labelledby="le-tue-schede" className="space-y-3">
            <h2 id="le-tue-schede" className="text-base font-semibold text-ink-900">Le tue schede</h2>
            {data.schede.length === 0 ? (
              <p className="text-sm text-ink-600">Non hai ancora mandato foto.</p>
            ) : (
              <ul className="divide-y divide-cream-200 rounded-xl border border-cream-200 bg-white">
                {data.schede.map((s) => {
                  const come = comeStaLaScheda(s.stato, s.statoProdotto);
                  const fuoriDallaBozza = !!s.statoProdotto && s.statoProdotto !== 'draft';
                  const daAprire = s.stato === 'approvata' || s.stato === 'scartata' || fuoriDallaBozza;
                  return (
                    <li key={s.id} className="flex items-center gap-3 p-3">
                      {s.copertina ? (
                        <img src={s.copertina} alt="" className="h-12 w-12 flex-none rounded-lg object-cover" />
                      ) : (
                        <div className="h-12 w-12 flex-none rounded-lg bg-cream-100" aria-hidden />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-ink-900">{s.nome || 'Prodotto senza nome'}</p>
                        <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${come.classe}`}>{come.testo}</span>
                      </div>
                      {daAprire && (
                        <Link
                          href={`/seller/products/${s.productId}/edit`}
                          className="inline-flex min-h-11 flex-none items-center px-3 text-sm font-semibold text-primary-700 underline"
                          aria-label={`Apri ${s.nome || 'il prodotto'}`}
                        >
                          Apri
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
