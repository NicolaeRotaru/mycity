'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Loader2, RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { OGGI_FINITO, fraseDelConto, ogniQuantoRicontrollare, testoDelPulsante, type StatoPerIlNegozio } from '@/lib/agenzia/sito-dal-pulsante-pagina';

/**
 * IL PULSANTE «GENERA IL MIO SITO» — 09/12/2026 (migrazione 999zt, rotta /api/seller/sito-generato).
 *
 * Nicola, 9/12 verso le 23:10: il negozio preme, l'AD scrive il sito e il sito va online in questa pagina, subito,
 * senza anteprima da approvare. Il riquadro dice in parole semplici a che punto è:
 *  · nessun sito → «Genera il mio sito»; un sito online → il link e «Rifai il sito»;
 *  · mentre l'AD scrive → «ci vogliono 5-15 minuti», e la pagina ricontrolla da sola ogni 21 secondi;
 *  · se va storto → il motivo e «Riprova» (il sito di prima, se c'è, resta online);
 *  · il conto del mese («Puoi rifarlo ancora 9 volte questo mese») e, a tetto pieno, «Oggi i siti sono finiti».
 * Prima della migrazione la rotta dice che il pulsante non è acceso: il riquadro non si mostra.
 *
 * Armonia (skill `armonia`): spazi di Fibonacci (`p-f3`, `gap-f2`, `mt-f2`) e il controllo ogni 21 secondi, un
 * numero di Fibonacci fra i 20 e i 30 chiesti. Niente trama dietro al testo, niente sigle.
 */

export const CHIAVE_SITO_GENERATO = ['seller', 'sito-generato'] as const;

type Lettura = { stato: StatoPerIlNegozio | null; errore: string | null };

const NON_LETTO = 'Non riesco a leggere il tuo sito adesso. Riprova fra poco.';

/**
 * Il riquadro nascosto: chi non è (o non è più) un negozio collegato non vede il pulsante, né un errore tecnico.
 * Ricollaudo del 10/12: un 401 (sessione scaduta) o un 403 (non è un negozio) del middleware finivano nel riquadro
 * «non letto» col testo tecnico del middleware. Adesso il riquadro non si mostra.
 */
const NASCOSTO: StatoPerIlNegozio = {
  acceso: false, puoGenerare: false, perche: null, stato: 'nessuno', online: false, indirizzo: null, onlineDal: null,
  motivo: null, abbonato: false, pagine: 0, conto: null,
};

/**
 * Non lancia mai (collaudo del 10/12): con la rete caduta o il tempo massimo scaduto la domanda andava in errore,
 * `data` restava vuoto e il riquadro spariva. Adesso ogni guasto diventa lo stato «non letto», con «Riprova».
 */
export async function leggiStato(): Promise<Lettura> {
  try {
    const r = await fetch('/api/seller/sito-generato', { cache: 'no-store', signal: AbortSignal.timeout(13_000) });
    if (r.status === 401 || r.status === 403) return { stato: NASCOSTO, errore: null };
    const corpo = (await r.json().catch(() => null)) as { ok?: boolean; data?: StatoPerIlNegozio; error?: { message?: string } } | null;
    if (r.ok && corpo?.ok && corpo.data) return { stato: corpo.data, errore: null };
    return { stato: null, errore: corpo?.error?.message ?? NON_LETTO };
  } catch {
    return { stato: null, errore: NON_LETTO };
  }
}

async function premi(): Promise<{ ok: boolean; messaggio: string | null }> {
  const r = await fetch('/api/seller/sito-generato', { method: 'POST', cache: 'no-store' });
  const corpo = (await r.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } } | null;
  if (r.ok && corpo?.ok) return { ok: true, messaggio: null };
  return { ok: false, messaggio: corpo?.error?.message ?? 'Non riesco a generare il sito adesso. Riprova fra poco.' };
}

/**
 * `giaAPosto`: la vetrina ha già un sito suo («Questo ce l'hai già»). Ricollaudo del 10/12: la pagina non montava
 * il riquadro, e chi aveva una corsa in corso o un sito del pulsante online perdeva il suo stato appena il sito
 * finiva nella vetrina. Adesso il riquadro si nasconde solo se non ha niente da dire: nessun sito del pulsante
 * online e nessuna richiesta mai fatta.
 */
export default function GeneraIlSito({ giaAPosto = false }: { giaAPosto?: boolean }) {
  const qc = useQueryClient();
  const [avviso, setAvviso] = useState<string | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: CHIAVE_SITO_GENERATO,
    queryFn: leggiStato,
    retry: false,
    refetchInterval: (q) => ogniQuantoRicontrollare(q.state.data?.stato),
  });
  const azione = useMutation({
    mutationFn: premi,
    onSuccess: (r) => setAvviso(r.ok ? null : r.messaggio),
    onError: () => setAvviso('Non riesco a generare il sito adesso. Riprova fra poco.'),
    onSettled: () => qc.invalidateQueries({ queryKey: CHIAVE_SITO_GENERATO }),
  });

  if (isLoading || !data) return null;
  const s = data.stato;
  // Lo stato non si legge: si dice e si lascia riprovare, invece di un riquadro fermo fino a quando si ricarica la pagina.
  if (!s) {
    return (
      <section className="mb-f2 rounded-2xl border border-cream-300 bg-white p-f3 shadow-warm" aria-live="polite" data-testid="genera-il-sito-non-letto">
        <p className="text-sm text-ink-700">{data.errore}</p>
        <div className="mt-f2">
          <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => qc.invalidateQueries({ queryKey: CHIAVE_SITO_GENERATO })}>
            Riprova
          </Button>
        </div>
      </section>
    );
  }
  // Pulsante non ancora acceso, o negozio che il sito lo riceve dall'ordine: questa pagina mostra il resto.
  if (!s.acceso || !s.puoGenerare) return null;
  if (giaAPosto && !s.online && s.stato === 'nessuno') return null;

  const inCorso = s.stato === 'in_corso';
  const oggiFinito = s.conto ? !s.conto.oggiCePosto : false;
  const meseFinito = s.conto ? s.conto.rimasti <= 0 : false;
  const conto = fraseDelConto(s);
  const oggiSiDice = oggiFinito && !meseFinito && !inCorso;
  // Ricollaudo del 10/12: l'avviso del pulsante non ripete una frase che il riquadro mostra già (il motivo, il tetto
  // del giorno, il conto del mese). Con la pagina aperta da prima e il tetto scattato intanto, la frase usciva due volte.
  const giaDetto = [!inCorso ? s.motivo : null, oggiSiDice ? OGGI_FINITO : null, conto];

  return (
    <section className="mb-f2 rounded-2xl border border-cream-300 bg-white p-f3 shadow-warm" aria-labelledby="genera-il-sito" data-testid="genera-il-sito">
      {/* Come il riquadro di chi il sito l'ha già ricevuto (SitoConsegnato): il titolo del riquadro principale è text-xl. */}
      <h2 id="genera-il-sito" className="inline-flex items-center gap-f1 text-xl font-bold text-ink-900">
        <Sparkles size={20} className="shrink-0 text-primary-700" aria-hidden /> Il tuo sito, scritto per te
      </h2>
      <p className="mt-f1 text-sm text-ink-700">
        Scriviamo un sito fino a {s.pagine} pagine con i dati della tua vetrina, e lo mettiamo online appena è pronto.
      </p>

      <div className="mt-f2 grid gap-f2" aria-live="polite">
        {inCorso && (
          <p className="inline-flex items-start gap-f1 rounded-xl border border-primary-200 bg-primary-50 p-f2 text-sm text-ink-900">
            <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin text-primary-700" aria-hidden />
            <span>
              Il tuo sito è in preparazione: ci vogliono 5-15 minuti. Puoi chiudere la pagina, quando torni lo trovi qui.
              {s.online && ' Intanto resta online il sito di prima.'}
            </span>
          </p>
        )}

        {!inCorso && s.motivo && (
          <div role="alert" className="rounded-xl border border-cream-300 bg-cream-50 p-f2 text-sm text-ink-900">
            <p>{s.motivo}</p>
            {s.online && <p className="mt-f1 text-ink-700">Il sito di prima resta online.</p>}
          </div>
        )}

        {s.online && s.indirizzo && (
          <div className="rounded-xl border border-olive-200 bg-olive-50 p-f2 text-sm text-olive-900">
            <p className="font-semibold">Il tuo sito è online</p>
            <a href={s.indirizzo} target="_blank" rel="noopener noreferrer" className="mt-f1 inline-flex items-center gap-f1 break-all font-semibold text-primary-700 underline underline-offset-2">
              Apri il tuo sito <ExternalLink size={14} aria-hidden />
            </a>
          </div>
        )}

        {/* Con n8n giù o col tetto pieno, la risposta del pulsante e lo stato riletto dicono la stessa frase: una volta. */}
        {avviso && !giaDetto.includes(avviso) && <p role="alert" className="text-sm font-semibold text-ink-900">{avviso}</p>}

        {!inCorso && (
          <div className="flex flex-wrap items-center gap-f2">
            <Button
              onClick={() => { setAvviso(null); azione.mutate(); }}
              loading={azione.isPending}
              disabled={azione.isPending || oggiFinito || meseFinito}
              icon={s.online || s.motivo ? RefreshCw : Sparkles}
            >
              {testoDelPulsante(s)}
            </Button>
          </div>
        )}

        {oggiSiDice && <p className="text-sm text-ink-700">{OGGI_FINITO}</p>}
        {conto && <p className="text-xs text-ink-600">{conto}</p>}
      </div>
    </section>
  );
}
