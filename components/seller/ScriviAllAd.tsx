'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import SellerPageTitle from '@/components/seller/SellerPageTitle';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Field';
import { apiErrorMessage } from '@/lib/errors';
import { MAX_MESSAGGIO, MIN_MESSAGGIO } from '@/lib/ad/scrivi-all-ad';

/**
 * SCRIVI ALL'AD — 9/12/2026 (lib/ad/scrivi-all-ad.ts).
 *
 * Nicola: «collega l'ai del pannello del venditore all'AD, l'ai deve essere quella di AD». Al posto del Copilot, che
 * chiedeva un'API a pagamento ed è spento, il negozio scrive all'AD: il messaggio arriva nell'Ufficio del Pannello,
 * l'AD prepara la risposta e Nicola la manda su WhatsApp. Per questo la pagina promette una risposta in giornata e
 * su WhatsApp, non qui e non in un minuto.
 * Armonia: spazi di Fibonacci (gap-f2, mt-f2, p-f2) e la larghezza aurea del pannello.
 */

const ESEMPI = [
  { etichetta: 'Cambiare prezzi o prodotti', testo: 'Vorrei abbassare del 10% il prezzo di ' },
  { etichetta: 'Testi dei prodotti', testo: 'Mi scrivi una descrizione più bella per ' },
  { etichetta: 'I miei numeri', testo: 'Come sono andate le vendite questa settimana?' },
  { etichetta: 'Un lavoro per il mio ufficio', testo: 'Mi serve un post per i social su ' },
];

type Stato = { telefono: string; collegato: boolean };

async function leggi(): Promise<Stato> {
  const r = await fetch('/api/seller/scrivi-all-ad', { cache: 'no-store' });
  const corpo = (await r.json().catch(() => null)) as { ok?: boolean; data?: Stato } | null;
  if (!r.ok || !corpo?.ok || !corpo.data) throw new Error(apiErrorMessage(corpo, 'Non riesco a leggere i tuoi dati.'));
  return corpo.data;
}

export default function ScriviAllAd() {
  const stato = useQuery({ queryKey: ['seller', 'scrivi-all-ad'], queryFn: leggi, staleTime: 60_000 });
  const [testo, setTesto] = useState('');
  // null = l'utente non l'ha toccato: vale il numero del profilo.
  const [telefono, setTelefono] = useState<string | null>(null);
  const [invio, setInvio] = useState<'fermo' | 'invio' | 'arrivato' | 'incerto'>('fermo');
  const [errore, setErrore] = useState<string | null>(null);
  const [avviso, setAvviso] = useState<string | null>(null);

  const numero = telefono ?? stato.data?.telefono ?? '';
  const spento = stato.data?.collegato === false;
  const corto = testo.trim().length < MIN_MESSAGGIO;

  async function manda() {
    if (corto || invio === 'invio') return;
    setInvio('invio');
    setErrore(null);
    try {
      const r = await fetch('/api/seller/scrivi-all-ad', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ testo, telefono: numero }),
      });
      const corpo = (await r.json().catch(() => null)) as { ok?: boolean; data?: { inviato?: boolean; incerto?: boolean; messaggio?: string } } | null;
      if (!r.ok || !corpo?.ok) {
        setInvio('fermo');
        setErrore(apiErrorMessage(corpo, 'Il messaggio non è partito. Riprova fra qualche minuto.'));
        return;
      }
      if (corpo.data?.incerto) {
        setInvio('incerto');
        setAvviso(corpo.data.messaggio ?? null);
        return;
      }
      setInvio('arrivato');
    } catch {
      // La rete è caduta mentre il messaggio viaggiava: può essere arrivato. Non si invita a rimandarlo subito.
      setInvio('incerto');
      setAvviso('Non sono sicuro che il messaggio sia arrivato. Non rimandarlo subito: se entro domani non ti abbiamo scritto, scrivici su WhatsApp.');
    }
  }

  function nuovo() {
    setTesto('');
    setInvio('fermo');
    setAvviso(null);
  }

  return (
    <div className="max-w-aurea">
      <SellerPageTitle
        eyebrow="Assistente"
        title="Scrivi all'AD"
        sub="L'AD è il direttore digitale di MyCity. Chiedigli quello che ti serve: lo prepara lui, lo controlla Nicola e ti rispondiamo su WhatsApp in giornata."
      />

      {invio === 'arrivato' || invio === 'incerto' ? (
        <section data-testid="scrivi-all-ad-fatto" aria-live="polite" className="mt-f2 rounded-xl border border-ink-200 bg-white p-f2">
          <h2 className="font-serif text-aurea-1 font-bold text-ink-900">{invio === 'arrivato' ? 'Messaggio arrivato' : 'Messaggio forse arrivato'}</h2>
          <p className="mt-f1 text-sm text-ink-700">
            {invio === 'arrivato'
              ? `L'AD sta preparando la risposta. Te la mandiamo su WhatsApp${numero ? ` al numero ${numero}` : ''}, di solito entro la giornata.`
              : avviso}
          </p>
          <Button className="mt-f2" variant="secondary" onClick={nuovo}>
            Scrivi un altro messaggio
          </Button>
        </section>
      ) : (
        <form
          className="mt-f2 flex flex-col gap-f2 rounded-xl border border-ink-200 bg-white p-f2"
          onSubmit={(ev) => {
            ev.preventDefault();
            void manda();
          }}
        >
          {spento && (
            <p role="status" className="rounded-lg bg-amber-50 p-f1 text-sm text-amber-900">
              Il collegamento con l&apos;AD non è ancora acceso. Per ora scrivici su WhatsApp.
            </p>
          )}
          <div>
            <p className="text-sm font-semibold text-ink-800">Per esempio</p>
            <ul className="mt-f1 flex flex-wrap gap-f1">
              {ESEMPI.map((e) => (
                <li key={e.etichetta}>
                  <button
                    type="button"
                    onClick={() => setTesto(e.testo)}
                    className="rounded-full border border-ink-300 bg-white px-f2 py-1 text-sm text-ink-800 hover:border-primary-400"
                  >
                    {e.etichetta}
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <Textarea
            label="Il tuo messaggio all'AD"
            value={testo}
            onChange={(ev) => setTesto(ev.target.value)}
            maxLength={MAX_MESSAGGIO}
            rows={6}
            required
            hint={`Scrivi come lo diresti a voce. Al massimo ${MAX_MESSAGGIO} caratteri, fino a 5 messaggi al giorno.`}
            error={errore ?? undefined}
          />
          <Input
            label="Il numero su cui ti rispondiamo (WhatsApp)"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={numero}
            onChange={(ev) => setTelefono(ev.target.value)}
            maxLength={30}
            hint="Lo prendiamo dal tuo profilo: cambialo qui se vuoi la risposta su un altro numero."
          />
          <p className="text-xs text-ink-500">
            Il messaggio lo leggono l&apos;AD e Nicola. L&apos;AD non cambia niente da solo: le modifiche al negozio te le proponiamo prima.
          </p>
          <div>
            <Button type="submit" icon={Send} loading={invio === 'invio'} disabled={corto || spento || invio === 'invio'}>
              Manda all&apos;AD
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
