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
import { FOTO_MASSIME, FotoDelNegozio, NOME_BREVE_MAX, type StatoScheda } from '@/lib/products/schede-dalle-foto';
import { UNIT_OPTIONS, type ProductUnit } from '@/lib/products/schema';

/**
 * MANDA LE FOTO — 9/12/2026 (lib/products/schede-dalle-foto.ts).
 *
 * Il negozio carica le foto di un prodotto, scrive come si chiama e quanto costa, e preme «Manda le foto». Il
 * prodotto nasce in bozza (i clienti non lo vedono); la scheda (nome curato, descrizione, categoria) la scriviamo
 * noi e la controlla Nicola. Quando è pronta arriva un avviso: il negozio la guarda, aggiunge allergeni e
 * ingredienti se servono, e pubblica lui.
 */

type Scheda = {
  id: string;
  productId: string;
  stato: StatoScheda;
  creataIl: string;
  nome: string;
  copertina: string | null;
};

const CHIAVE = ['seller', 'schede-dalle-foto'] as const;

const COME_STA: Record<StatoScheda, { testo: string; classe: string }> = {
  da_scrivere: { testo: 'Arrivata: la stiamo scrivendo', classe: 'bg-cream-100 text-ink-700' },
  in_attesa: { testo: 'Scritta: la stiamo controllando', classe: 'bg-amber-50 text-amber-900' },
  approvata: { testo: 'Pronta: controllala e pubblicala', classe: 'bg-emerald-50 text-emerald-900' },
  scartata: { testo: 'Non siamo riusciti a scriverla: completala tu', classe: 'bg-rose-50 text-rose-900' },
};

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
  const { data, isLoading, isError } = useQuery({ queryKey: CHIAVE, queryFn: leggi });
  const [foto, setFoto] = useState<string[]>([]);
  const [nome, setNome] = useState('');
  const [prezzo, setPrezzo] = useState('');
  const [unita, setUnita] = useState<ProductUnit>('pezzo');
  const [carico, setCarico] = useState(false);
  const [mando, setMando] = useState(false);
  const [errori, setErrori] = useState<{ foto?: string; nome?: string; prezzo?: string }>({});

  async function manda(e: React.FormEvent) {
    e.preventDefault();
    const letto = FotoDelNegozio.safeParse({ nome, prezzo, unita, foto });
    if (!letto.success) {
      const nuovi: typeof errori = {};
      for (const problema of letto.error.issues) {
        const campo = problema.path[0] as keyof typeof errori;
        if (!nuovi[campo]) nuovi[campo] = problema.message;
      }
      setErrori(nuovi);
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
      toast.success('Foto mandate. Ti avvisiamo quando la scheda è pronta, o se non riusciamo a scriverla.');
      setFoto([]);
      setNome('');
      setPrezzo('');
      setUnita('pezzo');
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
        sub="Fai le foto al prodotto, scrivi come si chiama e quanto costa. La scheda la scriviamo noi: tu la controlli e la pubblichi."
        className="mb-0"
      />

      {isLoading ? (
        <LoadingState />
      ) : isError ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-900">
          Non riesco a leggere le tue schede adesso. Ricarica la pagina fra un momento.
        </div>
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
              onChange={setFoto}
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
              label="Come si chiama"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              placeholder="Es. Torta di mele"
              maxLength={NOME_BREVE_MAX}
              hint="Basta una parola o due: il nome completo lo scriviamo noi."
              error={errori.nome}
            />
            <Input
              label="Prezzo (€)"
              type="text"
              inputMode="decimal"
              value={prezzo}
              onChange={(e) => setPrezzo(e.target.value)}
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
            <Button type="submit" loading={mando} disabled={mando || carico} fullWidth size="lg">
              Manda le foto
            </Button>
            <p className="text-xs text-ink-500">
              Il prodotto resta in bozza: i clienti non lo vedono finché non lo pubblichi tu. Allergeni e ingredienti
              li scrivi tu, perché sono una tua dichiarazione.
            </p>
          </form>

          <section aria-labelledby="le-tue-schede" className="space-y-3">
            <h2 id="le-tue-schede" className="text-base font-semibold text-ink-900">Le tue schede</h2>
            {data.schede.length === 0 ? (
              <p className="text-sm text-ink-600">Non hai ancora mandato foto.</p>
            ) : (
              <ul className="divide-y divide-cream-200 rounded-xl border border-cream-200 bg-white">
                {data.schede.map((s) => {
                  const come = COME_STA[s.stato];
                  const daAprire = s.stato === 'approvata' || s.stato === 'scartata';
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
                        <Link href={`/seller/products/${s.productId}/edit`} className="flex-none text-sm font-semibold text-primary-700 underline">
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
