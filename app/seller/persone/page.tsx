'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CHIAVE_PERSONE, aggiungiPersona, cambiaStatoPersona, leggiPersone } from '@/components/seller/persone-client';
import { CHIAVE_DODICI_VOCI, leggiFondamentaDelNegozio } from '@/components/seller/dodici-voci-client';
import { PERCORSO_DODICI_VOCI, PERCORSO_NUMERI } from '@/lib/digitalizzazione/dove-si-lavora';
import { ETICHETTA_STATO, TETTO_INVITI, emailPulita, emailValida, messaggioErroreInvito } from '@/lib/digitalizzazione/persone-del-negozio';

/**
 * LA PAGINA «PERSONE DEL NEGOZIO» — 4/12/2026, notte.
 *
 * Nicola: «crea anche tutte le pagine dentro la pagina del venditore», e alla domanda sugli inviti:
 * «solo l'elenco per ora». La voce europea «più di metà di chi lavora usa internet per il lavoro»
 * conta le persone che entrano nel pannello; qui il titolare scrive chi lavora con lui. Oggi è un
 * elenco e basta: nessuno riceve un'email, nessuno entra. La pagina lo dice in cima, perché un
 * negoziante che scrive l'email della commessa si aspetta che le arrivi qualcosa.
 *
 * Non si cancella niente: si archivia. Il tetto è 20 righe, archiviate comprese (lo tiene il database).
 *
 * Armonia (skill `armonia`): spazi di Fibonacci (`py-f3`, `mt-f2`, `gap-f2`, `p-f2`). Niente trama dietro al testo.
 */
export default function PaginaPersone() {
  const qc = useQueryClient();
  const lettura = useQuery({ queryKey: CHIAVE_PERSONE, queryFn: leggiPersone, retry: false });
  const fondamenta = useQuery({ queryKey: CHIAVE_DODICI_VOCI, queryFn: leggiFondamentaDelNegozio, retry: false });
  const [email, setEmail] = useState('');
  const [erroreCampo, setErroreCampo] = useState<string | null>(null);

  const [annuncio, setAnnuncio] = useState('');
  const aggiungi = useMutation({
    mutationFn: async () => {
      const pulita = emailPulita(email);
      if (!emailValida(pulita)) {
        setErroreCampo('Scrivi un’email intera, per esempio marta@gmail.com.');
        throw new Error('email');
      }
      setErroreCampo(null);
      await aggiungiPersona(pulita);
    },
    onMutate: () => setAnnuncio(''),
    onSuccess: () => {
      setAnnuncio(`Aggiunta all’elenco: ${emailPulita(email)}.`);
      setEmail('');
      void qc.invalidateQueries({ queryKey: CHIAVE_PERSONE });
    },
  });
  const cambia = useMutation({
    mutationFn: (v: { id: string; stato: 'invitato' | 'archiviato' }) => cambiaStatoPersona(v.id, v.stato),
    onSuccess: () => void qc.invalidateQueries({ queryKey: CHIAVE_PERSONE }),
  });

  const persone = lettura.data?.persone ?? [];
  const pieno = persone.length >= TETTO_INVITI;
  const dichiarate = fondamenta.data?.dichiarati?.personeCheLavorano ?? null;
  // «Non ci hai ancora detto…» solo quando i numeri si sono letti davvero (secondo collaudo, 4/12 notte).
  const numeriLetti = fondamenta.isSuccess && fondamenta.data?.numeriDisponibili === true;
  const erroreAggiungi = aggiungi.isError && !erroreCampo ? messaggioErroreInvito(aggiungi.error as { code?: string; message?: string }) : null;

  return (
    <div className="container mx-auto max-w-2xl px-4 py-f3">
      <h1 className="font-serif text-2xl font-bold text-ink-900">Persone del negozio</h1>
      <p className="mt-f1 text-sm text-ink-600">
        Scrivi qui chi lavora con te. Servirà alla voce «più di metà di chi lavora usa internet per il lavoro», una delle{' '}
        <Link href={PERCORSO_DODICI_VOCI + '#collaboratori'} className="font-semibold underline underline-offset-2">12 voci</Link>.
        Oggi l’elenco non cambia ancora il conto: conteranno le persone che entrano nel pannello, quando sarà possibile.
      </p>
      <p className="mt-f2 rounded-xl border border-amber-200 bg-amber-50 p-f2 text-sm text-ink-800" data-testid="persone-avviso">
        Per ora è solo un elenco: <strong>nessuno riceve un’email</strong> e nessuno entra ancora nel tuo pannello. Quando sarà possibile farli entrare, te lo diremo noi.
      </p>
      {numeriLetti && (
        <p className="mt-f2 text-sm text-ink-700" data-testid="persone-dichiarate">
          {dichiarate === null ? (
            <>Non ci hai ancora detto quante persone lavorano nella tua attività: <Link href={PERCORSO_NUMERI} className="font-semibold underline underline-offset-2">scrivilo nei tuoi numeri</Link>.</>
          ) : (
            <>Nei tuoi numeri hai scritto che lavorate in {dichiarate}. <Link href={PERCORSO_NUMERI} className="font-semibold underline underline-offset-2">Cambialo</Link>.</>
          )}
        </p>
      )}

      {lettura.isLoading ? (
        <p className="mt-f3 text-sm text-ink-600" role="status">Leggo l’elenco…</p>
      ) : lettura.isError ? (
        <p className="mt-f3 text-sm text-red-700" role="alert">Non sono riuscito a leggere l’elenco. Riprova fra poco.</p>
      ) : lettura.data?.disponibili !== true ? (
        <p className="mt-f3 text-sm text-ink-600" data-testid="persone-non-attivo">Questa parte non è ancora attiva: la accendiamo noi, e qui comparirà l’elenco.</p>
      ) : (
        <>
          <form
            data-testid="persone-modulo"
            aria-labelledby="persone-titolo-modulo"
            // Il controllo dell'email lo fa la pagina, con la sua frase: quello del browser parla la lingua del browser.
            noValidate
            className="mt-f3 grid gap-f2 rounded-xl border border-secondary-200 bg-white p-f2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!pieno) aggiungi.mutate();
            }}
          >
            <p id="persone-titolo-modulo" className="text-sm font-bold text-ink-900">Aggiungi una persona</p>
            <div>
              <label htmlFor="persone-email" className="block text-sm font-semibold text-ink-800">La sua email</label>
              <input
                id="persone-email"
                type="email"
                autoComplete="off"
                value={email}
                disabled={pieno}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={erroreCampo || erroreAggiungi ? true : undefined}
                aria-describedby="persone-email-aiuto"
                className="mt-1 w-full max-w-80 rounded-lg border border-cream-300 px-2 py-1 text-sm min-h-11 md:min-h-0"
              />
              <p id="persone-email-aiuto" className="text-xs text-ink-500">
                {erroreCampo ?? erroreAggiungi ?? (pieno
                  ? `Hai ${TETTO_INVITI} persone nell’elenco, archiviate comprese: è il massimo.`
                  : `La vedi solo tu. Puoi scriverne fino a ${TETTO_INVITI}, archiviate comprese.`)}
              </p>
            </div>
            <div>
              <button type="submit" disabled={pieno || aggiungi.isPending} className="rounded-lg bg-primary-700 px-4 py-1.5 text-sm font-bold text-white min-h-11 md:min-h-0 disabled:opacity-60">
                {aggiungi.isPending ? 'Salvo…' : 'Aggiungi all’elenco'}
              </button>
            </div>
          </form>

          {/* Sempre a pagina, anche vuoto: un lettore di schermo annuncia quello che ci cambia dentro. */}
          <p role="status" className="mt-f1 text-xs font-semibold text-olive-700" data-testid="persone-annuncio">{annuncio}</p>
          <h2 className="mt-f3 text-base font-bold text-ink-900">L’elenco ({persone.length} su {TETTO_INVITI})</h2>
          {persone.length === 0 ? (
            <p className="mt-f1 text-sm text-ink-600" data-testid="persone-vuoto">Nessuno, per ora. Se lavori da solo, non serve scrivere niente: basta il tuo numero nei tuoi numeri.</p>
          ) : (
            <ul className="mt-f2 grid gap-f1" data-testid="persone-elenco">
              {persone.map((p) => (
                <li key={p.id} data-stato={p.stato} className="flex flex-wrap items-center justify-between gap-f1 rounded-lg border border-cream-200 bg-white px-f2 py-f1">
                  <span className="min-w-0 break-all text-sm text-ink-900">
                    {p.email} <span className="text-xs font-semibold text-ink-500">· {ETICHETTA_STATO[p.stato]}</span>
                  </span>
                  {p.stato === 'archiviato' && p.collaboratore_id ? (
                    // Era entrata nel pannello: il database non la rimette fra gli inviti (secondo collaudo, 4/12 notte).
                    <span className="text-xs text-ink-500">Era entrata nel pannello: non torna fra gli inviti</span>
                  ) : p.stato !== 'archiviato' ? (
                    <button
                      type="button"
                      disabled={cambia.isPending}
                      onClick={() => cambia.mutate({ id: p.id, stato: 'archiviato' })}
                      className="rounded-lg px-3 py-1 text-xs font-bold text-ink-700 hover:bg-cream-100 min-h-11 md:min-h-0 disabled:opacity-60"
                    >
                      Archivia<span className="sr-only"> {p.email}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={cambia.isPending}
                      onClick={() => cambia.mutate({ id: p.id, stato: 'invitato' })}
                      className="rounded-lg px-3 py-1 text-xs font-bold text-primary-700 hover:bg-cream-100 min-h-11 md:min-h-0 disabled:opacity-60"
                    >
                      Rimetti nell’elenco<span className="sr-only"> {p.email}</span>
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {cambia.isError && <p role="alert" className="mt-f1 text-xs text-red-700">Non sono riuscito a cambiarla. Riprova fra poco.</p>}
        </>
      )}
    </div>
  );
}
