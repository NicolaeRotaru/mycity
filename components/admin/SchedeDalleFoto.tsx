'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LoadingState } from '@/components/ui/LoadingState';
import { ErrorState } from '@/components/ui/ErrorState';
import { formatPrice } from '@/lib/format';
import { findLabelForKey } from '@/lib/category-attributes';
import { prezzoPer, type SchedaProposta } from '@/lib/products/schede-dalle-foto';

/**
 * SCHEDE DALLE FOTO — 9/12/2026 (lib/products/schede-dalle-foto.ts).
 *
 * Nicola: «con la mia approvazione su ogni scheda, e l'approvazione è una pagina di una voce del menu dentro admin».
 * Qui arrivano le schede che l'AD ha scritto guardando le foto dei negozi. Per ognuna: le foto, il nome e il prezzo
 * scritti dal negozio, quello che «Approva» metterebbe davvero nella bozza e il dubbio dell'AD. L'anteprima la calcola
 * il server con lo stesso conto dell'approvazione (cosaEntraDallaScheda): quello che il negozio ha già scritto lui
 * resta suo, allergeni e dichiarazioni non entrano, le caratteristiche che la categoria non ha cadono. «Approva»
 * scrive esattamente quello e, se la scheda è completa per la vendita, mette il prodotto in vetrina (Nicola, 9/12/2026
 * sera: «io approvo tutto e tu glielo metti da solo»); se manca qualcosa resta bozza e la card lo dice prima del clic.
 * «Scarta» lascia la bozza com'è. In tutti e due i casi il negozio riceve un avviso.
 */

type Anteprima = {
  nome: string | null;
  descrizione: string | null;
  categoria: string | null;
  paroleChiave: string[] | null;
  caratteristiche: Record<string, string>;
  tenuti: string[];
  nonEntrano: string[];
  nienteDaCambiare: boolean;
  /** Cosa manca perché al «sì» il prodotto vada in vetrina da solo: vuoto = ci va. */
  perVendere: string[];
  /** Cosa ha trovato il controllo della scheda (lib/products/controllo-della-scheda.ts): vuoto = niente. */
  controllo: string[];
  /** Vero se il problema è nel testo dell'AD: l'«Approva» non passa, si scarta. */
  controlloFerma: boolean;
};

type Scheda = {
  id: string;
  productId: string;
  negozio: string;
  /** Se il negozio è visibile ai clienti; `null` = non lo so. Un negozio in prova vende, ma nessuno lo vede. */
  negozioInVetrina: boolean | null;
  nomeScritto: string;
  prezzo: number | null;
  unita: string | null;
  statoProdotto: string | null;
  foto: string[];
  descrizioneAttuale: string | null;
  giaScrittoDalNegozio: string[];
  proposta: SchedaProposta | null;
  anteprima: Anteprima | null;
  categoria: string | null;
  nota: string | null;
  creataIl: string;
  propostaIl: string | null;
};

type Risposta = { attiva: boolean; daScrivere: number; daApprovare: number; schede: Scheda[] };

const CHIAVE = ['admin', 'schede-dalle-foto'] as const;

/** Una riga dell'anteprima: quello che entra, oppure in grigio quello che resta com'è. */
function Riga({ titolo, entra, resta, ancheResta }: { titolo: string; entra: string | null; resta: string; ancheResta?: string | null }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-ink-500">{titolo}</dt>
      {entra ? <dd className="whitespace-pre-line">{entra}</dd> : <dd className="whitespace-pre-line text-ink-500">{resta}</dd>}
      {entra && ancheResta && <dd className="text-xs text-ink-500">{ancheResta}</dd>}
    </div>
  );
}

async function leggi(): Promise<Risposta> {
  const r = await fetch('/api/admin/schede-dalle-foto', { cache: 'no-store' });
  const corpo = (await r.json().catch(() => null)) as { ok?: boolean; data?: Risposta; error?: { message?: string } } | null;
  if (!r.ok || !corpo?.ok || !corpo.data) throw new Error(corpo?.error?.message ?? 'Lettura non riuscita');
  return corpo.data;
}


function SchedaDaDecidere({ s }: { s: Scheda }) {
  const client = useQueryClient();
  const [inCorso, setInCorso] = useState<'approva' | 'scarta' | null>(null);

  async function decidi(azione: 'approva' | 'scarta') {
    // «Scarta» chiude la scheda per sempre e avvisa il negozio: una conferma evita il clic sbagliato accanto ad «Approva».
    // Il server avvisa il negozio solo se il prodotto è ancora una sua bozza: la domanda promette lo stesso.
    const seguito = s.statoProdotto === 'draft'
      ? 'Il negozio riceve un avviso e completa la bozza lui.'
      : 'Il prodotto non è più una bozza del negozio: nessun avviso.';
    if (azione === 'scarta' && !window.confirm(`Scarti la scheda di «${s.nomeScritto || 'senza nome'}»? ${seguito}`)) return;
    setInCorso(azione);
    try {
      const r = await fetch('/api/admin/schede-dalle-foto', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: s.id, azione }),
      });
      const corpo = (await r.json().catch(() => null)) as {
        ok?: boolean;
        data?: { negozioAvvisato?: boolean | null; rifiutati?: { motivo: string }[]; tenuti?: string[]; pubblicato?: boolean; visibileAiClienti?: boolean | null; perVendere?: string[] };
        error?: { message?: string };
      } | null;
      if (!r.ok || !corpo?.ok) throw new Error(corpo?.error?.message ?? 'Non sono riuscito a salvare la decisione');
      const avvisato = corpo.data?.negozioAvvisato;
      const avviso =
        avvisato === false
          ? ' L\'avviso al negozio non è partito: diglielo tu.'
          : avvisato === null
            ? ' Il prodotto non era più in bozza: nessun avviso al negozio.'
            : ' Il negozio ha ricevuto l\'avviso.';
      if (azione === 'scarta') {
        // Prodotto non più in bozza: niente «la bozza resta com'è», che contraddirebbe la frase dopo.
        toast.success(avvisato === null ? `Scheda scartata.${avviso}` : `Scheda scartata: la bozza del negozio resta com'è.${avviso}`);
      } else {
        const tenuti = corpo.data?.tenuti ?? [];
        const rifiutati = corpo.data?.rifiutati ?? [];
        const dettagli = [
          ...(tenuti.length > 0 ? [`Tenuto quello che il negozio aveva già scritto: ${tenuti.join(', ')}.`] : []),
          ...rifiutati.map((x) => `Non è entrato: ${x.motivo}`),
        ];
        const vetrina = corpo.data?.pubblicato
          ? corpo.data?.visibileAiClienti === true
            ? ' Il prodotto è in vetrina.'
            : corpo.data?.visibileAiClienti === false
              ? ' Il prodotto è in vendita, ma il negozio non è ancora online: i clienti non lo vedono.'
              : ' Il prodotto è in vendita.'
          : ` Resta bozza${(corpo.data?.perVendere ?? []).length > 0 ? ` (${(corpo.data?.perVendere ?? []).join(', ')})` : ''}.`;
        if (dettagli.length > 0 || !corpo.data?.pubblicato) {
          toast.warning(`Scheda approvata.${vetrina}${avviso} ${dettagli.join(' ')}`.trim(), { duration: 12_000 });
        } else {
          toast.success(`Scheda approvata.${vetrina}${avviso}`);
        }
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Non sono riuscito a salvare la decisione');
    } finally {
      // Anche dopo un errore: se la scheda l'ha già decisa qualcun altro, o il negozio ha pubblicato, la pagina si
      // riallinea invece di lasciare i pulsanti su una scheda che non c'è più.
      void client.invalidateQueries({ queryKey: CHIAVE });
      void client.invalidateQueries({ queryKey: ['admin', 'sidebar-badges'] });
      setInCorso(null);
    }
  }

  const p = s.proposta;
  const fuoriDallaBozza = !!s.statoProdotto && s.statoProdotto !== 'draft';
  // Fuori dalla bozza l'approvazione è rifiutata dal server: niente anteprima che prometta quello che non succede.
  const a = fuoriDallaBozza ? null : s.anteprima;
  const tiene = (campo: string) => Boolean(a?.tenuti.includes(campo));
  const caratteristicheTenute = a?.tenuti.find((t) => t.startsWith('caratteristiche')) ?? null;
  return (
    <li className="rounded-xl border border-cream-200 bg-surface-0 p-4" data-testid="scheda-da-decidere">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-ink-900">{s.negozio}</p>
          <p className="text-xs text-ink-600">
            Scritto dal negozio: «{s.nomeScritto || 'senza nome'}» · {s.prezzo === null ? 'prezzo non letto' : formatPrice(s.prezzo)}
            {s.unita ? ` ${prezzoPer(s.unita)}` : ''}
          </p>
        </div>
        {fuoriDallaBozza && (
          <p className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900" data-testid="fuori-dalla-bozza">
            Non è più in bozza: il negozio l&apos;ha già pubblicato. Scartala
          </p>
        )}
      </div>

      {s.foto.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {s.foto.map((url, i) => (
            <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="block" aria-label={`Apri la foto ${i + 1} di ${s.foto.length}`}>
              <img src={url} alt="" className="h-24 w-24 rounded-lg object-cover" />
            </a>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-sm text-ink-600">Il prodotto non ha più foto.</p>
      )}

      {!fuoriDallaBozza && s.giaScrittoDalNegozio.length > 0 && (
        <p className="mt-3 rounded-lg bg-cream-100 p-3 text-sm text-ink-800" data-testid="gia-scritto-dal-negozio">
          Il negozio ha già scritto lui: {s.giaScrittoDalNegozio.join(', ')}. «Approva» lascia questi campi come li ha
          scritti, e mette il resto della scheda.
        </p>
      )}

      {fuoriDallaBozza ? null : !p ? (
        <p className="mt-3 text-sm text-rose-800">La proposta salvata non si legge. Scartala: il negozio riceve l&apos;avviso e completa la bozza lui.</p>
      ) : !a ? (
        <p className="mt-3 text-sm text-rose-800">Il prodotto non c&apos;è più, o non è di questo negozio: scartala.</p>
      ) : (
        <div className="mt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Cosa entra nella bozza con «Approva»</p>
          {a.nienteDaCambiare ? (
            <p className="mt-1 rounded-lg bg-amber-50 p-3 text-sm text-amber-900" data-testid="niente-da-cambiare">
              Non cambia niente: il negozio ha già scritto lui quello che l&apos;AD proponeva. Scartala.
            </p>
          ) : (
            <dl className="mt-1 space-y-2 text-sm text-ink-800">
              <Riga titolo="Nome" entra={a.nome} resta={tiene('nome') ? `resta quello del negozio: «${s.nomeScritto}»` : `resta «${s.nomeScritto || 'senza nome'}»`} />
              <Riga
                titolo="Descrizione"
                entra={a.descrizione}
                resta={tiene('descrizione') ? `resta quella del negozio: ${s.descrizioneAttuale ?? ''}` : 'non cambia'}
              />
              <Riga titolo="Categoria" entra={a.categoria} resta={tiene('categoria') ? 'resta quella scelta dal negozio' : 'non cambia'} />
              <Riga
                titolo="Caratteristiche"
                entra={Object.keys(a.caratteristiche).length > 0 ? Object.entries(a.caratteristiche).map(([k, v]) => `${findLabelForKey(k)}: ${v}`).join(' · ') : null}
                resta={caratteristicheTenute ? `${caratteristicheTenute} restano del negozio` : 'non cambiano'}
                ancheResta={caratteristicheTenute ? `${caratteristicheTenute} restano del negozio` : null}
              />
              <Riga titolo="Parole chiave" entra={a.paroleChiave ? a.paroleChiave.join(', ') : null} resta={tiene('parole chiave') ? 'restano quelle del negozio' : 'non cambiano'} />
            </dl>
          )}
          {a.nonEntrano.length > 0 && (
            <p className="mt-2 text-xs text-ink-600" data-testid="non-entrano">Non entra: {a.nonEntrano.join(' · ')}</p>
          )}
          {a.controllo.length > 0 && (
            <div className="mt-2 rounded-lg bg-rose-50 p-3 text-sm text-rose-900" data-testid="controllo-scheda">
              <p className="font-semibold">Il controllo della scheda ha trovato:</p>
              <ul className="mt-1 list-disc pl-5">
                {a.controllo.map((frase) => (
                  <li key={frase}>{frase}</li>
                ))}
              </ul>
              <p className="mt-1">
                {a.controlloFerma
                  ? 'Il problema è nel testo dell\'AD: non si può approvare. Scartala, e il negozio completa la bozza lui.'
                  : // Domande per il negozio o parole sue: non diciamo «l'ha scritto il negozio» quando il nome è dell'AD (collaudo del 10/12).
                    'Non ferma la scheda: al tuo «Approva» entra, ma il prodotto resta bozza, e l\'avviso dice al negozio cosa guardare.'}
              </p>
            </div>
          )}
          {/* Il riquadro di cosa manca si vede anche quando il controllo ha trovato qualcosa: le due cose arrivano insieme al negozio (collaudo del 10/12). */}
          {!a.nienteDaCambiare &&
            (a.perVendere.length === 0 ? (
              a.controllo.length === 0 && (
              <p className="mt-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900" data-testid="va-in-vetrina">
                {s.negozioInVetrina === false
                  ? 'Al tuo «Approva» il prodotto va in vendita da solo, ma il negozio non è ancora online: i clienti lo vedranno quando lo sarà. Il negozio riceve l\'avviso.'
                  : s.negozioInVetrina === true
                    ? 'Al tuo «Approva» il prodotto va in vetrina da solo, e il negozio riceve l\'avviso.'
                    : // Non sappiamo se il negozio è online (la domanda al database non è riuscita): niente promesse sui clienti.
                      'Al tuo «Approva» il prodotto va in vendita da solo, e il negozio riceve l\'avviso.'}
              </p>
              )
            ) : (
              <p className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900" data-testid="resta-bozza">
                Al tuo «Approva» la scheda entra, ma il prodotto resta bozza: manca {a.perVendere.join(', ')}. L&apos;avviso al negozio gli
                dice cosa completare.
              </p>
            ))}
        </div>
      )}

      {s.nota && (
        <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <span className="font-semibold">Il dubbio dell&apos;AD: </span>
          {s.nota}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={inCorso !== null || fuoriDallaBozza || !p || !a || a.nienteDaCambiare || a.controlloFerma}
          onClick={() => decidi('approva')}
          className="rounded-lg bg-primary-700 px-4 py-2 text-sm font-bold text-white hover:bg-primary-800 disabled:opacity-60"
        >
          {inCorso === 'approva' ? 'Approvo…' : 'Approva'}
        </button>
        <button
          type="button"
          disabled={inCorso !== null}
          onClick={() => decidi('scarta')}
          className="rounded-lg border border-cream-300 px-4 py-2 text-sm font-bold text-ink-700 hover:bg-cream-100 disabled:opacity-60"
        >
          {inCorso === 'scarta' ? 'Scarto…' : 'Scarta'}
        </button>
      </div>
    </li>
  );
}

/**
 * La lista, da sola nella sua pagina (/admin/schede-dalle-foto) o come sezione della pagina unica «Da approvare»
 * (/admin/da-approvare, Nicola 9/12/2026 sera: «una pagina sola»).
 */
export function SchedeDalleFoto({ sezione = false }: { sezione?: boolean }) {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: CHIAVE, queryFn: leggi });

  // In sezione (pagina «Da approvare») anche mentre carica restano l'ancora del link e il titolo: senza,
  // il link della pagina non punta a niente e il titolo compare solo a lettura finita.
  if (isLoading && !sezione) return <LoadingState />;
  const Titolo = sezione ? 'h2' : 'h1';
  return (
    <section id="schede-dalle-foto" className={sezione ? 'scroll-mt-4' : 'max-w-4xl p-4'}>
      <Titolo className={`font-serif font-extrabold text-ink-900 ${sezione ? 'text-xl' : 'text-2xl'}`}>Schede dalle foto</Titolo>
      <p className="mt-1 text-sm text-ink-600">
        I negozi mandano le foto di un prodotto con nome e prezzo; l&apos;AD scrive la scheda. Qui la leggi: «Approva» la mette nella bozza
        del negozio e, se è completa per la vendita, mette il prodotto in vetrina da solo. Allergeni e ingredienti di un alimento li
        dichiara solo il negozio: senza quelli il prodotto resta bozza, e la scheda te lo dice prima del clic. Quello che il negozio ha
        già scritto lui nella bozza resta suo. «Scarta» lascia la bozza com&apos;è. In tutti e due i casi il negozio riceve un avviso, se il
        prodotto è ancora una sua bozza.
      </p>
      {isLoading && <LoadingState />}
      {error && (
        <div className="mt-4">
          <ErrorState variant="compact" title="Non riesco a leggere le schede" description={error instanceof Error ? error.message : 'Lettura non riuscita'} retry={() => refetch()} supportHref={null} />
        </div>
      )}
      {data && !data.attiva && (
        <p className="mt-4 rounded-lg bg-cream-100 p-3 text-sm text-ink-800">
          La tabella delle schede non c&apos;è ancora: si accende quando applichi la migrazione 999zr.
        </p>
      )}
      {data?.attiva && (
        <p className="mt-4 text-sm text-ink-700">
          {data.daApprovare === 0
            ? 'Nessuna scheda da approvare.'
            : data.daApprovare > data.schede.length
              ? `Da approvare: ${data.daApprovare} (qui le prime ${data.schede.length}).`
              : `Da approvare: ${data.daApprovare}.`}
          {data.daScrivere > 0 ? ` Ancora da scrivere per l'AD: ${data.daScrivere}.` : ''}
        </p>
      )}
      <ul className="mt-4 space-y-3">
        {data?.schede.map((s) => <SchedaDaDecidere key={s.id} s={s} />)}
      </ul>
    </section>
  );
}
