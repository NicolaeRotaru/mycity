'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { MapPin, Send, Wand2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { apiErrorMessage } from '@/lib/errors';
import { DatiCompilaInAutomatico, GOOGLE_MAX, LINK_MAX, NOME_MAX, testoDellaRichiesta } from '@/lib/seller/compila-in-automatico';

/**
 * «COMPILA IN AUTOMATICO» — la finestra dentro «Completa il tuo negozio» (lib/seller/compila-in-automatico.ts).
 *
 * Il negozio dà nome e posizione Google (obbligatori), sito e social (facoltativi); la richiesta parte all'AD dalla
 * porta di «Scrivi all'AD». Niente cambia nel negozio finché Nicola non approva il lavoro.
 * Armonia: spazi di Fibonacci (gap-f2, mt-f1, p-f2), nessuna trama dentro un modulo.
 */

type Campi = { nome: string; google: string; sito: string; instagram: string; facebook: string };
type Errori = Partial<Record<keyof Campi, string>>;

const ERRORE_INVIO = 'Non sono riuscito a mandare la richiesta. Riprova fra poco.';

export default function CompilaInAutomatico({ nomeAttuale }: { nomeAttuale?: string | null }) {
  const client = useQueryClient();
  const [aperta, setAperta] = useState(false);
  const [campi, setCampi] = useState<Campi>({ nome: nomeAttuale ?? '', google: '', sito: '', instagram: '', facebook: '' });
  const [errori, setErrori] = useState<Errori>({});
  const [erroreInvio, setErroreInvio] = useState<string | null>(null);
  const [inInvio, setInInvio] = useState(false);
  const [mandata, setMandata] = useState(false);
  const conferma = useRef<HTMLDivElement>(null);

  // Il pulsante che aveva il fuoco sparisce col modulo: senza questo il fuoco cade sul fondo della pagina, fuori
  // dalla finestra, e il lettore di schermo non legge la conferma (collaudo dell'11/12).
  useEffect(() => {
    if (mandata) conferma.current?.focus();
  }, [mandata]);

  const apri = () => {
    // Il nome si riprende dal negozio a ogni apertura, se il negoziante non l'ha ancora scritto lui.
    setCampi((c) => (c.nome ? c : { ...c, nome: nomeAttuale ?? '' }));
    setMandata(false);
    setErroreInvio(null);
    setAperta(true);
  };

  const cambia = (chiave: keyof Campi) => (ev: React.ChangeEvent<HTMLInputElement>) => {
    const valore = ev.target.value;
    setCampi((c) => ({ ...c, [chiave]: valore }));
    setErrori((e) => ({ ...e, [chiave]: undefined }));
  };

  async function manda() {
    if (inInvio) return; // un doppio clic non manda due richieste
    const letto = DatiCompilaInAutomatico.safeParse(campi);
    if (!letto.success) {
      const nuovi: Errori = {};
      for (const i of letto.error.issues) {
        const chiave = i.path[0] as keyof Campi;
        if (!nuovi[chiave]) nuovi[chiave] = i.message;
      }
      setErrori(nuovi);
      return;
    }
    setInInvio(true);
    setErroreInvio(null);
    try {
      const r = await fetch('/api/seller/scrivi-all-ad', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ testo: testoDellaRichiesta(letto.data) }),
      });
      const corpo = await r.json().catch(() => null);
      if (!r.ok) throw new Error(apiErrorMessage(corpo, ERRORE_INVIO));
      setMandata(true);
      // Riaprendo la finestra un clic solo rimanderebbe la stessa richiesta: occuperebbe uno dei 5 posti aperti e
      // uno degli 8 invii del giorno. I link si svuotano, il nome resta.
      setCampi((c) => ({ ...c, google: '', sito: '', instagram: '', facebook: '' }));
      void client.invalidateQueries({ queryKey: ['seller', 'scrivi-all-ad'] });
    } catch (e) {
      setErroreInvio(e instanceof Error ? e.message : ERRORE_INVIO);
    } finally {
      setInInvio(false);
    }
  }

  return (
    <>
      <Button type="button" variant="secondary" size="sm" shape="pill" icon={Wand2} onClick={apri} data-testid="apri-compila-in-automatico">
        Compila in automatico
      </Button>

      <Modal
        open={aperta}
        onClose={() => setAperta(false)}
        title="Compila in automatico"
        description="Dacci il nome e la posizione su Google: l'AD legge la tua scheda, il sito e i social e scrive la descrizione del tuo negozio."
        size="lg"
        footer={
          mandata ? (
            <div className="flex justify-end">
              <Button type="button" size="sm" onClick={() => setAperta(false)}>
                Chiudi
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap justify-end gap-f1">
              <Button type="button" variant="ghost" size="sm" onClick={() => setAperta(false)}>
                Annulla
              </Button>
              <Button type="submit" form="compila-in-automatico" size="sm" icon={Send} loading={inInvio} disabled={inInvio}>
                Manda all&apos;AD
              </Button>
            </div>
          )
        }
      >
        {mandata ? (
          <div
            ref={conferma}
            tabIndex={-1}
            role="status"
            aria-live="polite"
            className="rounded-lg bg-emerald-50 p-f2 text-sm text-emerald-950 focus:outline-none"
            data-testid="compila-mandata"
          >
            <p className="font-semibold">Richiesta arrivata.</p>
            <p className="mt-f1">
              L&apos;AD la prepara al suo prossimo giro. Quando Nicola l&apos;approva, la trovi nella tua vetrina e ti arriva un avviso
              nella campanella.
            </p>
            <p className="mt-f1">
              La segui da{' '}
              <Link href="/seller/scrivi-all-ad" className="font-semibold underline">
                Scrivi all&apos;AD
              </Link>
              .
            </p>
          </div>
        ) : (
          <form
            id="compila-in-automatico"
            noValidate
            className="flex flex-col gap-f2"
            onSubmit={(ev) => {
              ev.preventDefault();
              void manda();
            }}
          >
            <Input
              label="Nome del negozio"
              required
              value={campi.nome}
              onChange={cambia('nome')}
              maxLength={NOME_MAX}
              autoComplete="organization"
              error={errori.nome}
              data-autofocus
            />
            <Input
              label="Posizione su Google Maps"
              required
              type="url"
              inputMode="url"
              value={campi.google}
              onChange={cambia('google')}
              maxLength={GOOGLE_MAX}
              placeholder="https://maps.app.goo.gl/…"
              leading={<MapPin size={16} aria-hidden />}
              hint="Apri Google Maps, cerca il tuo negozio, premi «Condividi» e incolla qui il link."
              error={errori.google}
            />
            <Input
              label="Sito web"
              type="url"
              inputMode="url"
              value={campi.sito}
              onChange={cambia('sito')}
              maxLength={LINK_MAX}
              placeholder="www.iltuonegozio.it"
              hint="Facoltativo."
              error={errori.sito}
            />
            <div className="grid gap-f2 sm:grid-cols-2">
              <Input
                label="Instagram"
                value={campi.instagram}
                onChange={cambia('instagram')}
                maxLength={LINK_MAX}
                placeholder="@iltuonegozio"
                hint="Facoltativo."
                error={errori.instagram}
              />
              <Input
                label="Facebook"
                type="url"
                inputMode="url"
                value={campi.facebook}
                onChange={cambia('facebook')}
                maxLength={LINK_MAX}
                placeholder="facebook.com/iltuonegozio"
                hint="Facoltativo."
                error={errori.facebook}
              />
            </div>
            <p className="text-xs text-ink-500">
              Niente cambia nel tuo negozio finché Nicola non controlla il lavoro. L&apos;AD scrive la descrizione del negozio; il nome,
              gli orari, l&apos;indirizzo, il logo e i dati per i pagamenti li cambi tu dal profilo, e l&apos;AD ti dice cosa manca.
            </p>
            {erroreInvio && (
              <p role="alert" className="text-sm text-rose-800">
                {erroreInvio}
              </p>
            )}
          </form>
        )}
      </Modal>
    </>
  );
}
