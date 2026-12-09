'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import SellerPageTitle from '@/components/seller/SellerPageTitle';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Field';
import { apiErrorMessage } from '@/lib/errors';
import { APERTE_MAX, comeSta, TESTO_MAX, TESTO_MIN, type StatoRichiesta } from '@/lib/ad/richieste-dei-negozi';

/**
 * SCRIVI ALL'AD — 9/12/2026 (lib/ad/richieste-dei-negozi.ts).
 *
 * Nicola: «l'ai deve essere quella di AD», poi: «una volta che approvo il lavoro, il lavoro viene applicato
 * direttamente nella vetrina del venditore». Al posto del Copilot, che chiedeva un'API a pagamento ed è spento, il
 * negozio scrive all'AD cosa gli serve. L'AD prepara il lavoro al suo giro, Nicola lo approva, e le modifiche entrano
 * nella vetrina: il negozio lo vede qui sotto e nella campanella. Per questo la pagina promette il lavoro fatto, non
 * una risposta in un minuto.
 * Armonia: spazi di Fibonacci (gap-f2, mt-f2, p-f2) e la larghezza aurea del pannello.
 */

const ESEMPI = [
  { etichetta: 'Cambiare prezzi o prodotti', testo: 'Vorrei mettere a 4 euro il prezzo di ' },
  { etichetta: 'Testi dei prodotti', testo: 'Mi scrivi una descrizione più bella per ' },
  { etichetta: 'I miei numeri', testo: 'Come sono andate le vendite nell\'ultimo mese?' },
  { etichetta: 'Prodotti nascosti o esauriti', testo: 'Questi prodotti non li faccio più per un po\', toglili dalla vetrina: ' },
];

type Richiesta = {
  id: string;
  testo: string;
  stato: StatoRichiesta;
  creataIl: string;
  decisaIl: string | null;
  messaggio: string | null;
  cambiati: string[];
  nonEntrati: string[];
  nota: string | null;
};

type Stato = { attiva: boolean; aperteMax: number; richieste: Richiesta[] };

const CHIAVE = ['seller', 'scrivi-all-ad'] as const;

async function leggi(): Promise<Stato> {
  const r = await fetch('/api/seller/scrivi-all-ad', { cache: 'no-store' });
  const corpo = (await r.json().catch(() => null)) as { ok?: boolean; data?: Stato; error?: { message?: string } } | null;
  if (!r.ok || !corpo?.ok || !corpo.data) throw new Error(corpo?.error?.message ?? 'Lettura non riuscita');
  return corpo.data;
}

const quando = (iso: string) =>
  new Date(iso).toLocaleString('it-IT', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });

function UnaRichiesta({ r }: { r: Richiesta }) {
  const s = comeSta(r.stato);
  return (
    <li className="rounded-xl border border-ink-200 bg-white p-f2" data-testid="richiesta-del-negozio">
      <div className="flex flex-wrap items-center justify-between gap-f1">
        <p className="text-xs text-ink-500">{quando(r.creataIl)}</p>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${s.classe}`}>{s.testo}</span>
      </div>
      <p className="mt-f1 whitespace-pre-line text-sm text-ink-800">{r.testo}</p>
      {r.messaggio && (
        <div className="mt-f1 rounded-lg bg-emerald-50 p-f1 text-sm text-emerald-950">
          <p className="font-semibold">L&apos;AD:</p>
          <p className="whitespace-pre-line">{r.messaggio}</p>
        </div>
      )}
      {r.cambiati.length > 0 && (
        <ul className="mt-f1 list-disc pl-5 text-sm text-ink-700">
          {r.cambiati.map((c) => <li key={c}>{c}</li>)}
        </ul>
      )}
      {r.nonEntrati.length > 0 && (
        <p className="mt-f1 text-sm text-amber-900">Non è entrato: {r.nonEntrati.join('; ')}.</p>
      )}
      {r.stato === 'scartata' && (
        <p className="mt-f1 text-sm text-ink-700">
          {r.nota ? r.nota : 'Questa volta non l\'abbiamo fatta, e la tua vetrina è rimasta com\'era. Se vuoi, riscrivila spiegando meglio.'}
        </p>
      )}
    </li>
  );
}

export default function ScriviAllAd() {
  const client = useQueryClient();
  const stato = useQuery({ queryKey: CHIAVE, queryFn: leggi });
  const [testo, setTesto] = useState('');
  const [inInvio, setInInvio] = useState(false);
  const [errore, setErrore] = useState<string | null>(null);
  const [appenaMandata, setAppenaMandata] = useState(false);

  const attiva = stato.data?.attiva ?? true;
  const aperte = (stato.data?.richieste ?? []).filter((r) => r.stato === 'da_fare' || r.stato === 'in_attesa').length;
  const piene = aperte >= (stato.data?.aperteMax ?? APERTE_MAX);
  const troppoCorto = testo.trim().length < TESTO_MIN;

  async function manda() {
    if (inInvio || troppoCorto) return; // un doppio clic non manda due richieste
    setInInvio(true);
    setErrore(null);
    try {
      const r = await fetch('/api/seller/scrivi-all-ad', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ testo: testo.trim() }),
      });
      const corpo = await r.json().catch(() => null);
      if (!r.ok) throw new Error(apiErrorMessage(corpo, 'Non sono riuscito a mandare la richiesta. Riprova fra poco.'));
      setTesto('');
      setAppenaMandata(true);
      void client.invalidateQueries({ queryKey: CHIAVE });
    } catch (e) {
      setErrore(e instanceof Error ? e.message : 'Non sono riuscito a mandare la richiesta. Riprova fra poco.');
    } finally {
      setInInvio(false);
    }
  }

  return (
    <div className="max-w-aurea">
      <SellerPageTitle
        eyebrow="Assistente"
        title="Scrivi all'AD"
        sub="L'AD è il direttore digitale di MyCity. Chiedigli quello che ti serve: prepara lui il lavoro, Nicola lo controlla e lo trovi fatto nella tua vetrina."
      />

      <form
        className="mt-f2 flex flex-col gap-f2 rounded-xl border border-ink-200 bg-white p-f2"
        onSubmit={(ev) => {
          ev.preventDefault();
          void manda();
        }}
      >
        {!attiva && (
          <p role="status" className="rounded-lg bg-amber-50 p-f1 text-sm text-amber-900">
            Questa funzione si accende a breve. Per ora scrivici dall&apos;assistenza.
          </p>
        )}
        {appenaMandata && (
          <p role="status" aria-live="polite" className="rounded-lg bg-emerald-50 p-f1 text-sm text-emerald-900" data-testid="richiesta-mandata">
            Richiesta arrivata. L&apos;AD la prepara al suo prossimo giro; quando Nicola l&apos;approva ti arriva un avviso nella campanella.
          </p>
        )}
        <div>
          <p className="text-sm font-semibold text-ink-800">Per esempio</p>
          <ul className="mt-f1 flex flex-wrap gap-f1">
            {ESEMPI.map((e) => (
              <li key={e.etichetta}>
                <button
                  type="button"
                  onClick={() => {
                    setTesto(e.testo);
                    setAppenaMandata(false);
                  }}
                  className="rounded-full border border-ink-300 bg-white px-f2 py-1 text-sm text-ink-800 hover:border-primary-400"
                >
                  {e.etichetta}
                </button>
              </li>
            ))}
          </ul>
        </div>
        <Textarea
          label="Cosa ti serve"
          value={testo}
          onChange={(ev) => {
            setTesto(ev.target.value);
            setAppenaMandata(false);
          }}
          maxLength={TESTO_MAX}
          rows={5}
          required
          hint={`Scrivi come lo diresti a voce, col nome dei prodotti. Fino a ${APERTE_MAX} richieste aperte insieme.`}
          error={errore ?? undefined}
        />
        <p className="text-xs text-ink-500">
          L&apos;AD non cambia niente da solo: il lavoro entra nella vetrina solo dopo il controllo di Nicola. Allergeni, ingredienti e le
          altre dichiarazioni restano sempre tuoi, e i prodotti nuovi si aggiungono da «Manda le foto». Fra la richiesta e la vetrina
          passano alcune ore: una cosa da fare subito, come un prodotto finito adesso, fai prima dai tuoi prodotti.
        </p>
        {piene && attiva && (
          <p role="status" className="text-sm text-amber-900">
            Hai già {aperte} richieste aperte: aspetta che l&apos;AD le finisca, poi scrivi la prossima.
          </p>
        )}
        <div>
          <Button type="submit" icon={Send} loading={inInvio} disabled={troppoCorto || !attiva || piene || inInvio}>
            Manda all&apos;AD
          </Button>
        </div>
      </form>

      <section className="mt-f3" aria-labelledby="le-tue-richieste">
        <h2 id="le-tue-richieste" className="font-serif text-aurea-1 font-bold text-ink-900">Le tue richieste</h2>
        {stato.isError ? (
          <p className="mt-f1 text-sm text-rose-800">Non riesco a leggere le tue richieste adesso. Riprova fra poco.</p>
        ) : stato.isLoading ? (
          <p className="mt-f1 text-sm text-ink-500">Carico…</p>
        ) : (stato.data?.richieste ?? []).length === 0 ? (
          <p className="mt-f1 text-sm text-ink-600">Non hai ancora scritto all&apos;AD.</p>
        ) : (
          <ul className="mt-f1 flex flex-col gap-f1">
            {stato.data!.richieste.map((r) => <UnaRichiesta key={r.id} r={r} />)}
          </ul>
        )}
      </section>
    </div>
  );
}
